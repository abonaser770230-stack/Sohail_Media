import crypto from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminAlerts,
  auditLogs,
  merchantAccounts,
  storeApplications,
  stores,
  systemSettings,
  twoFactorCodes,
} from '../db/schema.ts';
import { decryptToken, encryptToken } from './crypto.ts';
import {
  buildWhatsAppUrl,
  INVALID_YEMEN_PHONE_MSG,
  isSuperAdminIdentifier,
  normalizeYemenPhone,
  SERVER_SMS_SENDER,
  SUPER_ADMIN_EMAILS,
} from '../shared/whatsappConfig.ts';
import { STORE_TYPES } from '../shared/catalogData.ts';
import { syncMerchantAccountToSupabase } from './supabaseClient.ts';
import {
  ensureCoreTablesExist,
  ensureMerchantAccountsTableStandalone,
} from './dbBootstrap.ts';

function isPgUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code === '23505' || e.cause?.code === '23505';
}

function sanitizeErrorText(raw: string): string {
  return raw
    .replace(/(password|token|secret|key|authorization)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .slice(0, 400);
}

export function formatRealAuthError(err: unknown, stage: string): string {
  const e = (err && typeof err === 'object' ? err : {}) as {
    message?: string;
    code?: string;
    detail?: string;
    cause?: { message?: string; code?: string; detail?: string };
  };
  const pgCode = String(e.code || e.cause?.code || '').trim();
  const rawMsg = sanitizeErrorText(String(e.cause?.message || e.message || err || 'خطأ غير معروف'));
  const detail = e.detail || e.cause?.detail ? ` — ${sanitizeErrorText(String(e.detail || e.cause?.detail))}` : '';

  // Log full technical detail server-side ONLY — NEVER expose table names, 42P01, or DB errors to users
  console.error(`[AUTH:${stage}]${pgCode ? ` [${pgCode}]` : ''} ${rawMsg}${detail}`);

  if (/تم رفض طلبك/.test(rawMsg)) {
    return 'تم رفض طلبك، تواصل مع الدعم';
  }
  if (/تم إيقاف حسابك|تم إيقاف هذا الحساب/.test(rawMsg)) {
    return 'تم إيقاف حسابك، تواصل مع الدعم';
  }
  if (/طلبك قيد المراجعة/.test(rawMsg)) {
    return 'طلبك قيد المراجعة';
  }
  if (/انتظر \d+ ثانية|رقمك مو صحيح|يرجى كتابة|يرجى إدخال|الكود غلط|الكود غير صحيح|الكود منتهي|اسم المتجر/.test(rawMsg)) {
    return rawMsg;
  }

  return rawMsg || 'خطأ في عملية المصادقة';
}

function toFriendlyAuthError(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : '';
  if (!msg) return fallback;
  return formatRealAuthError(err, 'AUTH');
}

function normalizeDigitsOnly(raw: string): string {
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  let out = raw;
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(arabic[i], String(i)).replaceAll(persian[i], String(i));
  }
  return out.replace(/\D/g, '');
}

export function getSessionSecret(): string {
  let secret = String(process.env['SESSION_SECRET'] || '').trim();
  if (secret.length < 32) {
    secret = crypto.randomBytes(32).toString('hex');
    process.env['SESSION_SECRET'] = secret;
  }
  return secret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateTemporaryPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'SH-';
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

export interface MerchantSessionPayload {
  accountId: number;
  storeId: number | null;
  role: 'super_admin' | 'owner';
  approvalStatus: string;
  username: string;
  name: string;
  exp: number;
}

export function createSessionToken(payload: Omit<MerchantSessionPayload, 'exp'>): string {
  const fullPayload: MerchantSessionPayload = {
    ...payload,
    exp: Date.now() + 365 * 24 * 60 * 60 * 1000, // Persistent login until explicit logout (live DB status checked on every request)
  };
  const data = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');
  return `ws.${data}.${sig}`;
}

export function verifySessionToken(token: string): MerchantSessionPayload | null {
  if (!token.startsWith('ws.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, data, sig] = parts;
  if (!data || !sig) return null;
  const verificationSecrets: string[] = [];
  try {
    verificationSecrets.push(getSessionSecret());
  } catch {
    // Fail closed if no supported signing secret is configured.
  }
  // Verify previously issued sessions during key rotation, but never sign new sessions with these legacy keys.
  const legacyTokenKey = String(process.env['TOKEN_ENCRYPTION_KEY'] || '').trim();
  const legacySqlPassword = String(process.env['SQL_PASSWORD'] || '').trim();
  if (legacyTokenKey.length >= 8) verificationSecrets.push(legacyTokenKey);
  if (legacySqlPassword) verificationSecrets.push(legacySqlPassword);
  const sigBuf = Buffer.from(sig);
  const validSignature = verificationSecrets.some((secret) => {
    const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
    const expectedBuffer = Buffer.from(expected);
    return sigBuf.length === expectedBuffer.length && crypto.timingSafeEqual(sigBuf, expectedBuffer);
  });
  if (!validSignature) return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as MerchantSessionPayload;
    if (
      !parsed ||
      !Number.isSafeInteger(parsed.accountId) ||
      parsed.accountId <= 0 ||
      !['super_admin', 'owner'].includes(parsed.role) ||
      typeof parsed.username !== 'string' ||
      typeof parsed.name !== 'string' ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hashOtpCode(code: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(code.trim())
    .digest('hex');
}

export async function logAudit(params: {
  storeId?: number | null;
  actorIdentifier: string;
  actorRole: string;
  action: string;
  targetType?: string;
  targetId?: string | number;
  details?: string;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      storeId: params.storeId ?? null,
      actorIdentifier: params.actorIdentifier,
      actorRole: params.actorRole,
      action: params.action,
      targetType: params.targetType || '',
      targetId: params.targetId !== undefined ? String(params.targetId) : '',
      details: params.details || '',
    });
  } catch (err) {
    console.error('Failed to write audit log:', err);
  }
}

export const SETTINGS_KEY_WHATSAPP_CLOUD = 'whatsapp_cloud_api';
export const SETTINGS_KEY_ADMIN_TEST_OTP = 'super_admin_test_otp';
export const ADMIN_TEST_OTP_PHONE = '967771303316';

export interface PlatformWhatsAppCloudConfig {
  accessToken: string;
  phoneNumberId: string;
  verifyToken: string;
  updatedAt?: string;
  source: 'database' | 'env' | 'none';
}

export async function getPlatformWhatsAppCloudConfig(): Promise<PlatformWhatsAppCloudConfig> {
  try {
    const [row] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, SETTINGS_KEY_WHATSAPP_CLOUD))
      .limit(1);
    if (row && row.valueEncrypted) {
      const plain = decryptToken(row.valueEncrypted);
      if (plain) {
        const parsed = JSON.parse(plain) as {
          accessToken?: string;
          phoneNumberId?: string;
          verifyToken?: string;
        };
        const accessToken = String(parsed.accessToken || '').trim();
        const phoneNumberId = String(parsed.phoneNumberId || '').trim();
        const verifyToken = String(parsed.verifyToken || '').trim();
        if (accessToken || phoneNumberId || verifyToken) {
          return {
            accessToken,
            phoneNumberId,
            verifyToken,
            updatedAt: row.updatedAt.toISOString(),
            source: 'database',
          };
        }
      }
    }
  } catch (err) {
    console.error('Failed to read WhatsApp Cloud config:', err);
  }

  const envToken = String(process.env['WHATSAPP_ACCESS_TOKEN'] || '').trim();
  const envPhoneId = String(process.env['WHATSAPP_PHONE_NUMBER_ID'] || '').trim();
  const envVerify = String(process.env['WHATSAPP_VERIFY_TOKEN'] || '').trim();
  if (envToken || envPhoneId || envVerify) {
    return {
      accessToken: envToken,
      phoneNumberId: envPhoneId,
      verifyToken: envVerify,
      source: 'env',
    };
  }

  return { accessToken: '', phoneNumberId: '', verifyToken: '', source: 'none' };
}

function maskPlainSecret(val: string): string {
  if (!val) return '';
  if (val.length <= 8) return '••••••';
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
}

export async function getMaskedPlatformWhatsAppCloudConfig() {
  const cfg = await getPlatformWhatsAppCloudConfig();
  return {
    configured: Boolean(cfg.accessToken && cfg.phoneNumberId),
    hasAccessToken: Boolean(cfg.accessToken),
    maskedAccessToken: maskPlainSecret(cfg.accessToken),
    phoneNumberId: cfg.phoneNumberId,
    verifyToken: cfg.verifyToken,
    source: cfg.source,
    updatedAt: cfg.updatedAt || null,
  };
}

export async function savePlatformWhatsAppCloudConfig(params: {
  accessToken?: string;
  phoneNumberId?: string;
  verifyToken?: string;
}) {
  const current = await getPlatformWhatsAppCloudConfig();
  const nextAccessToken =
    params.accessToken !== undefined && params.accessToken.trim() !== ''
      ? params.accessToken.trim()
      : current.accessToken;
  const nextPhoneNumberId =
    params.phoneNumberId !== undefined ? params.phoneNumberId.trim() : current.phoneNumberId;
  const nextVerifyToken =
    params.verifyToken !== undefined ? params.verifyToken.trim() : current.verifyToken;

  const encrypted = encryptToken(
    JSON.stringify({
      accessToken: nextAccessToken,
      phoneNumberId: nextPhoneNumberId,
      verifyToken: nextVerifyToken,
    }),
  );

  const [existing] = await db
    .select({ id: systemSettings.id })
    .from(systemSettings)
    .where(eq(systemSettings.key, SETTINGS_KEY_WHATSAPP_CLOUD))
    .limit(1);

  if (existing) {
    await db
      .update(systemSettings)
      .set({ valueEncrypted: encrypted, updatedAt: new Date() })
      .where(eq(systemSettings.id, existing.id));
  } else {
    await db.insert(systemSettings).values({
      key: SETTINGS_KEY_WHATSAPP_CLOUD,
      valueEncrypted: encrypted,
      updatedAt: new Date(),
    });
  }

  return getMaskedPlatformWhatsAppCloudConfig();
}

export async function saveSuperAdminTestOtp(payload: {
  code: string;
  challengeId: number;
  phone: string;
  expiresAt: string;
  whatsappStatus: string;
  smsStatus: string;
  failureReason: string;
}) {
  if (normalizeYemenPhone(payload.phone) !== ADMIN_TEST_OTP_PHONE) return;
  const encrypted = encryptToken(
    JSON.stringify({
      code: payload.code,
      challengeId: payload.challengeId,
      phone: ADMIN_TEST_OTP_PHONE,
      expiresAt: payload.expiresAt,
      createdAt: new Date().toISOString(),
      whatsappStatus: payload.whatsappStatus,
      smsStatus: payload.smsStatus,
      failureReason: payload.failureReason,
    }),
  );
  const [existing] = await db
    .select({ id: systemSettings.id })
    .from(systemSettings)
    .where(eq(systemSettings.key, SETTINGS_KEY_ADMIN_TEST_OTP))
    .limit(1);
  if (existing) {
    await db
      .update(systemSettings)
      .set({ valueEncrypted: encrypted, updatedAt: new Date() })
      .where(eq(systemSettings.id, existing.id));
  } else {
    await db.insert(systemSettings).values({
      key: SETTINGS_KEY_ADMIN_TEST_OTP,
      valueEncrypted: encrypted,
      updatedAt: new Date(),
    });
  }
}

export async function getSuperAdminLatestTestOtp(): Promise<{
  code: string;
  phone: string;
  challengeId: number;
  expiresAt: string;
  createdAt: string;
  isExpired: boolean;
  isConsumed: boolean;
  whatsappStatus: string;
  smsStatus: string;
  failureReason: string;
} | null> {
  if (process.env['NODE_ENV'] === 'production') return null;
  try {
    const [row] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, SETTINGS_KEY_ADMIN_TEST_OTP))
      .limit(1);
    if (!row?.valueEncrypted) return null;
    const plain = decryptToken(row.valueEncrypted);
    if (!plain) return null;
    const parsed = JSON.parse(plain) as {
      code: string;
      challengeId: number;
      phone: string;
      expiresAt: string;
      createdAt: string;
      whatsappStatus: string;
      smsStatus: string;
      failureReason: string;
    };
    if (normalizeYemenPhone(parsed.phone) !== ADMIN_TEST_OTP_PHONE) return null;

    let isConsumed = false;
    let isExpired = new Date(parsed.expiresAt).getTime() <= Date.now();
    let waStatus = parsed.whatsappStatus || 'pending';
    let smsStatus = parsed.smsStatus || 'not_needed';
    let failureReason = parsed.failureReason || '';

    if (parsed.challengeId) {
      const [ch] = await db
        .select()
        .from(twoFactorCodes)
        .where(eq(twoFactorCodes.id, parsed.challengeId))
        .limit(1);
      if (ch) {
        isConsumed = ch.consumed;
        isExpired = ch.expiresAt.getTime() <= Date.now();
        waStatus = ch.whatsappStatus || waStatus;
        smsStatus = ch.smsStatus || smsStatus;
        failureReason = ch.failureReason || failureReason;
      } else {
        isConsumed = true;
      }
    }

    return {
      code: parsed.code,
      phone: ADMIN_TEST_OTP_PHONE,
      challengeId: parsed.challengeId,
      expiresAt: parsed.expiresAt,
      createdAt: parsed.createdAt,
      isExpired,
      isConsumed,
      whatsappStatus: waStatus,
      smsStatus,
      failureReason,
    };
  } catch (err) {
    console.error('Failed to read Super Admin test OTP:', err);
    return null;
  }
}

function getSmsSenderLabel(): string {
  const twilioFrom = String(process.env['TWILIO_FROM_NUMBER'] || '').trim();
  if (twilioFrom) return twilioFrom;
  if (String(process.env['TEXTBEE_API_KEY'] || '').trim()) return 'TextBee device SIM';
  return 'غير مضبوط';
}

export async function dispatchSmsFromServer(
  recipientPhone: string,
  message: string,
  idempotencyKey?: string,
): Promise<{ status: 'sent' | 'preview_only' | 'failed'; hasGateway: boolean; errorReason: string; provider?: 'textbee' | 'twilio' | 'none' }> {
  const normalizedPhone = normalizeYemenPhone(recipientPhone) || normalizeDigitsOnly(recipientPhone);
  if (!normalizedPhone) return { status: 'failed', hasGateway: false, errorReason: 'Invalid recipient phone', provider: 'none' };

  const textbeeKey = String(process.env['TEXTBEE_API_KEY'] || '').trim();
  if (textbeeKey) {
    const baseUrl = String(process.env['TEXTBEE_BASE_URL'] || 'https://api.textbee.dev/api/v1').trim().replace(/\/+$/, '');
    const deviceId = String(process.env['TEXTBEE_DEVICE_ID'] || '').trim();
    try {
      const response = await fetch(`${baseUrl}/gateway/send-sms`, {
        method: 'POST',
        headers: {
          'x-api-key': textbeeKey,
          'Content-Type': 'application/json',
          'Idempotency-Key': String(idempotencyKey || crypto.randomUUID()).replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 255),
        },
        body: JSON.stringify({
          recipients: [`+${normalizedPhone}`],
          message: String(message || '').slice(0, 4000),
          ...(deviceId ? { deviceId } : {}),
        }),
        signal: AbortSignal.timeout(12000),
      });
      const raw = await response.text().catch(() => '');
      let result: { data?: { success?: boolean; smsBatchId?: string }; success?: boolean; message?: string } = {};
      try { result = JSON.parse(raw) as typeof result; } catch { /* do not expose provider response */ }
      if (response.ok && (result.data?.success === true || result.success === true)) {
        return { status: 'sent', hasGateway: true, errorReason: '', provider: 'textbee' };
      }
      return {
        status: 'failed',
        hasGateway: true,
        errorReason: `TextBee rejected message (HTTP ${response.status})`,
        provider: 'textbee',
      };
    } catch (err) {
      return {
        status: 'failed',
        hasGateway: true,
        errorReason: err instanceof Error ? err.name : 'TextBee request failed',
        provider: 'textbee',
      };
    }
  }

  const accountSid = String(process.env['TWILIO_ACCOUNT_SID'] || '').trim();
  const authToken = String(process.env['TWILIO_AUTH_TOKEN'] || '').trim();
  const fromNumber = String(process.env['TWILIO_FROM_NUMBER'] || '').trim();
  if (accountSid && authToken && fromNumber) {
    try {
      const body = new URLSearchParams({
        To: `+${normalizedPhone}`,
        From: fromNumber,
        Body: String(message || '').slice(0, 1500),
      });
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(12000),
      });
      const raw = await response.text().catch(() => '');
      let result: { sid?: string } = {};
      try { result = JSON.parse(raw) as { sid?: string }; } catch { /* do not expose provider response */ }
      if (response.ok && result.sid) {
        return { status: 'sent', hasGateway: true, errorReason: '', provider: 'twilio' };
      }
      return { status: 'failed', hasGateway: true, errorReason: `Twilio rejected message (HTTP ${response.status})`, provider: 'twilio' };
    } catch (err) {
      return {
        status: 'failed',
        hasGateway: true,
        errorReason: err instanceof Error ? err.name : 'Twilio request failed',
        provider: 'twilio',
      };
    }
  }

  return { status: 'preview_only', hasGateway: false, errorReason: 'No SMS gateway is configured', provider: 'none' };
}

function getUltraMsgConfig(): { instancePath: string; token: string } | null {
  const rawInstance = String(process.env['ULTRAMSG_INSTANCE_ID'] || '').trim();
  const token = String(process.env['ULTRAMSG_TOKEN'] || '').trim();
  if (!rawInstance || !token) return null;
  const cleanDigits = rawInstance.replace(/^instance/i, '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanDigits) return null;
  return { instancePath: `instance${cleanDigits}`, token };
}

export function buildAdminWhatsAppRegistrationText(params: {
  accountId: number;
  merchantContact: string;
  merchantName?: string;
  storeName?: string;
  storeTypeLabel?: string;
}): string {
  const label = params.merchantName
    ? `${params.merchantContact} (${params.merchantName})`
    : params.merchantContact;
  const appUrl = String(process.env['APP_URL'] || '').replace(/\/+$/, '');
  const lines = [
    'طلب تسجيل جديد',
    `التاجر: ${label}`,
    ...(params.storeName ? [`المتجر: ${params.storeName}${params.storeTypeLabel ? ` (${params.storeTypeLabel})` : ''}`] : []),
    `رقم الطلب: #${params.accountId}`,
    '',
    'اختر القرار بالرد مباشرة:',
    `✅ قبول ${params.accountId}  (أو اكتب: 1)`,
    `⛔ رفض ${params.accountId}  (أو اكتب: 2)`,
  ];
  if (appUrl && /^https?:\/\//i.test(appUrl)) {
    lines.push('', `لوحة الأدمن (قبول / رفض): ${appUrl}/admin/stores`);
  }
  return lines.join('\n');
}

export async function sendWhatsAppViaCloudApi(
  _recipientPhone: string,
  _text: string,
): Promise<{ status: 'sent' | 'preview_only' | 'failed'; hasGateway: boolean; errorReason: string }> {
  return { status: 'preview_only', hasGateway: false, errorReason: '' };
}

export async function sendWhatsAppViaUltraMsg(
  recipientPhone: string,
  text: string,
): Promise<{ status: 'sent' | 'preview_only' | 'failed'; hasGateway: boolean; errorReason: string }> {
  const config = getUltraMsgConfig();
  const phone = normalizeYemenPhone(recipientPhone);
  if (!config || !phone) {
    return {
      status: 'preview_only',
      hasGateway: false,
      errorReason: !config ? 'UltraMsg credentials are not configured' : 'Invalid recipient phone',
    };
  }

  try {
    const body = new URLSearchParams({
      token: config.token,
      to: `+${phone}`,
      body: String(text || '').slice(0, 4096),
    });
    const response = await fetch(`https://api.ultramsg.com/${config.instancePath}/messages/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(10000),
    });
    const raw = await response.text().catch(() => '');
    let result: { sent?: boolean | string; message?: string } = {};
    try {
      result = JSON.parse(raw) as { sent?: boolean | string; message?: string };
    } catch {
      // Treat non-JSON responses as failed; never log provider credentials or raw bodies.
    }
    if (response.ok && (result.sent === true || result.sent === 'true')) {
      return { status: 'sent', hasGateway: true, errorReason: '' };
    }
    return {
      status: 'failed',
      hasGateway: true,
      errorReason: `UltraMsg rejected message (HTTP ${response.status})`,
    };
  } catch (err) {
    return {
      status: 'failed',
      hasGateway: true,
      errorReason: err instanceof Error ? err.name : 'UltraMsg request failed',
    };
  }
}

export async function sendWhatsAppMessage(
  recipientPhone: string,
  text: string,
): Promise<{
  status: 'sent' | 'preview_only' | 'failed';
  provider: 'cloud_api' | 'ultramsg' | 'none';
  hasGateway: boolean;
  errorReason: string;
}> {
  const result = await sendWhatsAppViaUltraMsg(recipientPhone, text);
  return {
    status: result.status,
    provider: result.hasGateway ? 'ultramsg' : 'none',
    hasGateway: result.hasGateway,
    errorReason: result.errorReason,
  };
}

export async function sendAdminWhatsAppText(text: string): Promise<boolean> {
  const res = await sendWhatsAppMessage(SERVER_SMS_SENDER, text);
  return res.status === 'sent';
}

export async function dispatchWhatsAppAlertToSuperAdmin(params: {
  accountId: number;
  merchantContact: string;
  merchantName?: string;
  storeName?: string;
  storeTypeLabel?: string;
}): Promise<{
  status: 'sent' | 'preview_only' | 'failed';
  hasGateway: boolean;
  provider: 'ultramsg';
  recipient: string;
  bodyText: string;
  directUrl: string;
}> {
  const recipient = normalizeYemenPhone(SERVER_SMS_SENDER) || '967771303316';
  const bodyText = buildAdminWhatsAppRegistrationText(params);
  const directUrl = buildWhatsAppUrl(SERVER_SMS_SENDER, bodyText);

  const delivery = await sendWhatsAppViaUltraMsg(recipient, bodyText);
  return {
    status: delivery.status,
    hasGateway: delivery.hasGateway,
    provider: 'ultramsg',
    recipient,
    bodyText,
    directUrl,
  };
}

export async function getLatestPendingMerchantAccountId(): Promise<number | null> {
  const [latest] = await db
    .select({ id: merchantAccounts.id })
    .from(merchantAccounts)
    .where(and(eq(merchantAccounts.role, 'owner'), eq(merchantAccounts.approvalStatus, 'pending')))
    .orderBy(desc(merchantAccounts.createdAt))
    .limit(1);
  return latest?.id ?? null;
}

export async function processSuperAdminMerchantDecision(params: {
  accountId: number;
  action: 'approve' | 'reject' | 'suspend' | 'activate';
  actorIdentifier: string;
}) {
  const [target] = await db
    .select()
    .from(merchantAccounts)
    .where(and(eq(merchantAccounts.id, params.accountId), eq(merchantAccounts.role, 'owner')))
    .limit(1);

  if (!target) {
    return null;
  }

  let nextApprovalStatus = target.approvalStatus;
  let nextIsActive = target.isActive;
  let auditAction = 'MERCHANT_UPDATED';
  let smsBody = '';

  if (params.action === 'approve' || params.action === 'activate') {
    nextApprovalStatus = 'approved';
    nextIsActive = true;
    auditAction = params.action === 'approve' ? 'MERCHANT_APPROVED' : 'MERCHANT_ACTIVATED';
    smsBody = `تمت الموافقة على حسابك كتاجر في Snookita Media. يمكنك الآن الدخول برقم جوالك فقط وكود من 6 أرقام.`;
  } else if (params.action === 'reject') {
    nextApprovalStatus = 'rejected';
    nextIsActive = false;
    auditAction = 'MERCHANT_REJECTED';
    smsBody = `نعتذر، لم تتم الموافقة على طلب تسجيل التاجر الخاص بك في Snookita Media.`;
  } else if (params.action === 'suspend') {
    nextApprovalStatus = 'suspended';
    nextIsActive = false;
    auditAction = 'MERCHANT_SUSPENDED';
    smsBody = `تم إيقاف حساب التاجر الخاص بك مؤقتاً من قبل الإدارة الرئيسية.`;
  }

  const normalizedTargetPhone =
    normalizeYemenPhone(target.phone || '') || normalizeYemenPhone(target.username || '');

  const [updated] = await db
    .update(merchantAccounts)
    .set({
      approvalStatus: nextApprovalStatus,
      isActive: nextIsActive,
      ...(normalizedTargetPhone ? { phone: normalizedTargetPhone } : {}),
    })
    .where(eq(merchantAccounts.id, params.accountId))
    .returning();

  // Bind approval strictly to the normalized phone number across any duplicate owner records
  if (normalizedTargetPhone) {
    const variants = buildPhoneVariants(normalizedTargetPhone);
    const matchingOwners = await db
      .select({ id: merchantAccounts.id, storeId: merchantAccounts.storeId })
      .from(merchantAccounts)
      .where(
        and(
          eq(merchantAccounts.role, 'owner'),
          or(
            inArray(merchantAccounts.phone, variants),
            inArray(merchantAccounts.username, variants),
          ),
        ),
      );
    for (const row of matchingOwners) {
      if (row.id !== params.accountId) {
        await db
          .update(merchantAccounts)
          .set({
            approvalStatus: nextApprovalStatus,
            isActive: nextIsActive,
            phone: normalizedTargetPhone,
          })
          .where(eq(merchantAccounts.id, row.id));
      }
      if (row.storeId && row.storeId !== target.storeId) {
        if (params.action === 'approve' || params.action === 'activate') {
          await db
            .update(stores)
            .set({ status: 'active' })
            .where(eq(stores.id, row.storeId));
        } else if (params.action === 'reject' || params.action === 'suspend') {
          await db
            .update(stores)
            .set({ status: 'suspended' })
            .where(eq(stores.id, row.storeId));
        }
      }
    }
  }

  // Keep the merchant's linked store status synchronized with Super Admin decision
  if (target.storeId) {
    if (params.action === 'approve' || params.action === 'activate') {
      await db
        .update(stores)
        .set({ status: 'active' })
        .where(eq(stores.id, target.storeId));
    } else if (params.action === 'reject' || params.action === 'suspend') {
      await db
        .update(stores)
        .set({ status: 'suspended' })
        .where(eq(stores.id, target.storeId));
    }
  }

  // Resolve persistent registration alerts ONLY on accept/reject/suspend
  if (params.action === 'approve' || params.action === 'reject' || params.action === 'suspend') {
    await db
      .update(adminAlerts)
      .set({
        isResolved: true,
        resolvedAction:
          params.action === 'approve'
            ? 'approved'
            : params.action === 'reject'
              ? 'rejected'
              : 'suspended',
        resolvedAt: new Date(),
      })
      .where(and(eq(adminAlerts.accountId, params.accountId), eq(adminAlerts.isResolved, false)));
  }

  if (target.phone && smsBody) {
    const waRes = await sendWhatsAppViaUltraMsg(target.phone, smsBody);
    if (waRes.status !== 'sent') {
      await dispatchSmsFromServer(target.phone, smsBody, `merchant-status-${params.accountId}-${params.action}`);
    }
  }

  await logAudit({
    storeId: target.storeId,
    actorIdentifier: params.actorIdentifier,
    actorRole: 'super_admin',
    action: auditAction,
    targetType: 'merchant_account',
    targetId: target.id,
    details: `${auditAction} للتاجر ${target.name} (${target.phone || target.email || target.username})`,
  });

  return updated;
}

/**
 * Ensures the fixed Super Admin account row exists in DB WITHOUT any hardcoded password.
 * The fixed Super Admin (771303316 / alsbry779@gmail.com / abonaser770230@gmail.com)
 * sets their password on first use when passwordHash is empty.
 */
export async function ensureFixedSuperAdminRecord(): Promise<typeof merchantAccounts.$inferSelect> {
  await ensureCoreTablesExist().catch(() => ensureCoreTablesExist(true));

  const queryExisting = () =>
    db
      .select()
      .from(merchantAccounts)
      .where(
        or(
          eq(merchantAccounts.role, 'super_admin'),
          eq(merchantAccounts.username, 'superadmin'),
          eq(merchantAccounts.phone, '967771303316'),
          eq(merchantAccounts.phone, '771303316'),
        ),
      )
      .limit(1);

  let existingList: Array<typeof merchantAccounts.$inferSelect> = [];
  try {
    existingList = await queryExisting();
  } catch {
    await ensureCoreTablesExist(true);
    existingList = await queryExisting();
  }

  const existing = existingList[0];
  if (existing) {
    if (existing.role !== 'super_admin') {
      throw new Error('سجل المدير الرئيسي موجود لكن دوره غير صحيح؛ يلزم تدقيق يدوي آمن');
    }
    // Never silently reactivate or re-approve the fixed administrator account.
    return existing;
  }

  try {
    const [created] = await db
      .insert(merchantAccounts)
      .values({
        storeId: null,
        role: 'super_admin',
        name: 'Snookita Media',
        phone: normalizeYemenPhone(SERVER_SMS_SENDER) || '967771303316',
        email: SUPER_ADMIN_EMAILS[0],
        username: 'superadmin',
        passwordHash: '',
        approvalStatus: 'approved',
        mustChangePassword: false,
        twoFactorEnabled: true,
        failedAttempts: 0,
        lockedUntil: null,
        isActive: true,
      })
      .returning();
    return created;
  } catch (err) {
    if (isPgUniqueViolation(err)) {
      const [raced] = await queryExisting();
      if (raced) return raced;
    }
    throw err;
  }
}

export async function getSuperAdminPasswordStatus(): Promise<{ hasPassword: boolean }> {
  try {
    const [account] = await db
      .select({ passwordHash: merchantAccounts.passwordHash })
      .from(merchantAccounts)
      .where(
        or(
          eq(merchantAccounts.role, 'super_admin'),
          eq(merchantAccounts.username, 'superadmin'),
          eq(merchantAccounts.phone, '967771303316'),
          eq(merchantAccounts.phone, '771303316'),
        ),
      )
      .limit(1);
    return { hasPassword: Boolean(account?.passwordHash && account.passwordHash.trim()) };
  } catch (error) {
    if (/merchant_accounts|42P01|does not exist/i.test(String(error))) return { hasPassword: false };
    throw error;
  }
}

export async function setSuperAdminPatternFirstTime(params: {
  identifier: string;
  patternPassword: string;
  bootstrapSecret: string;
}): Promise<void> {
  const configuredBootstrapSecret = String(process.env['SUPER_ADMIN_BOOTSTRAP_SECRET'] || '').trim();
  const providedBootstrapSecret = String(params.bootstrapSecret || '').trim();
  if (configuredBootstrapSecret.length < 32 || providedBootstrapSecret.length !== configuredBootstrapSecret.length) {
    throw new Error('تهيئة المدير الأولية غير مفعلة أو مفتاح التهيئة غير صحيح');
  }
  const supplied = Buffer.from(providedBootstrapSecret);
  const expected = Buffer.from(configuredBootstrapSecret);
  if (!crypto.timingSafeEqual(supplied, expected)) {
    throw new Error('مفتاح تهيئة المدير غير صحيح');
  }

  const raw = params.identifier.trim();
  if (!isSuperAdminIdentifier(raw)) {
    throw new Error('هذا المعرف غير مصرح له كأدمن رئيسي');
  }
  const pass = params.patternPassword.trim();
  const isPattern = pass.startsWith('pattern:');
  const nodeCount = isPattern ? pass.slice('pattern:'.length).split('-').filter(Boolean).length : 0;
  if (isPattern ? nodeCount < 4 : pass.length < 6) {
    throw new Error(isPattern ? 'يرجى رسم نمط من 4 نقاط على الأقل' : 'كلمة المرور يجب أن تكون 6 أحرف على الأقل');
  }

  const acc = await ensureFixedSuperAdminRecord();
  if (acc.passwordHash && acc.passwordHash.trim()) {
    throw new Error('تم تعيين كلمة سر الأدمن الرئيسي مسبقاً — يرجى تسجيل الدخول لتغييرها');
  }

  const updated = await db
    .update(merchantAccounts)
    .set({ passwordHash: hashPassword(pass) })
    .where(and(eq(merchantAccounts.id, acc.id), eq(merchantAccounts.passwordHash, '')))
    .returning();

  if (updated.length === 0) {
    throw new Error('تم تعيين كلمة سر الأدمن الرئيسي مسبقاً');
  }

  await logAudit({
    actorIdentifier: raw,
    actorRole: 'super_admin',
    action: 'SUPER_ADMIN_PATTERN_SET',
    targetType: 'merchant_account',
    targetId: acc.id,
    details: `تم تعيين كلمة سر النمط المشفرة للأدمن الرئيسي عبر (${raw})`,
  });
}

export async function registerSelfMerchant(params: {
  name: string;
  contact: string; // phone or email
  password: string;
}) {
  await ensureMerchantAccountsTableStandalone();

  const name = params.name.trim();
  const contactRaw = params.contact.trim();
  const password = params.password;

  if (!name || !contactRaw || password.length < 6) {
    throw new Error('يرجى إدخال الاسم، رقم الجوال أو الإيميل، وكلمة سر (6 أحرف على الأقل)');
  }

  if (isSuperAdminIdentifier(contactRaw)) {
    throw new Error('هذا المعرف محجوز للأدمن الرئيسي — استخدم تسجيل الدخول مباشرة');
  }

  const isEmail = contactRaw.includes('@');
  const email = isEmail ? contactRaw.toLowerCase() : '';
  const phone = isEmail ? '' : normalizeYemenPhone(contactRaw) || '';
  if (!isEmail && !phone) {
    throw new Error(INVALID_YEMEN_PHONE_MSG);
  }
  const username = email || phone;

  const existing = await db
    .select()
    .from(merchantAccounts)
    .where(
      or(
        eq(merchantAccounts.username, username),
        ...(email ? [eq(merchantAccounts.email, email)] : []),
        ...(phone ? [eq(merchantAccounts.phone, phone)] : []),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    throw new Error('هذا الرقم أو الإيميل مسجل مسبقاً — يمكنك تسجيل الدخول');
  }

  const [created] = await db
    .insert(merchantAccounts)
    .values({
      storeId: null,
      role: 'owner',
      name,
      phone,
      email,
      username,
      passwordHash: hashPassword(password),
      approvalStatus: 'pending',
      mustChangePassword: false,
      twoFactorEnabled: true,
      isActive: true,
    })
    .returning();

  await logAudit({
    actorIdentifier: username,
    actorRole: 'owner',
    action: 'MERCHANT_REGISTERED_PENDING',
    targetType: 'merchant_account',
    targetId: created.id,
    details: `تسجيل تاجر جديد "${name}" (${username}) — بانتظار موافقة الأدمن الرئيسي`,
  });

  const contactDisplay = phone || email || username;
  const alertText = `طلب تسجيل جديد من ${contactDisplay} - بانتظار موافقتك`;

  // 1) FIRST: Instant WhatsApp alert to Super Admin (771303316) via UltraMsg with قبول / رفض options
  const waRes = await dispatchWhatsAppAlertToSuperAdmin({
    accountId: created.id,
    merchantContact: contactDisplay,
    merchantName: name,
  });

  // 2) SECOND: Persistent in-app alert for Super Admin (stays until Accept or Reject)
  const [insertedAlert] = await db
    .insert(adminAlerts)
    .values({
      accountId: created.id,
      alertType: 'merchant_registration',
      title: alertText,
      body: JSON.stringify({
        order: ['whatsapp', 'in_app', 'sms_backup'],
        provider: 'ultramsg',
        merchantName: name,
        merchantContact: contactDisplay,
        whatsappRecipient: waRes.recipient,
        whatsappStatus: waRes.status,
        whatsappDirectUrl: waRes.directUrl,
        whatsappButtons: ['قبول', 'رفض'],
      }),
      smsSender: getSmsSenderLabel(),
      smsRecipient: SERVER_SMS_SENDER,
      smsStatus: waRes.status === 'sent' ? 'not_needed_whatsapp_sent' : 'pending_backup',
      resolvedAction: 'pending',
      isResolved: false,
    })
    .returning();

  // 3) THIRD (BACKUP ONLY): Send SMS only if UltraMsg WhatsApp did not confirm delivery
  let smsStatus = 'not_needed_whatsapp_sent';
  if (waRes.status !== 'sent') {
    const smsRes = await dispatchSmsFromServer(SERVER_SMS_SENDER, alertText, `admin-alert-${insertedAlert?.id || 'primary'}`);
    smsStatus = smsRes.status === 'sent' ? 'sent' : smsRes.status === 'failed' ? 'failed' : 'backup_ready';
    if (insertedAlert) {
      await db
        .update(adminAlerts)
        .set({ smsStatus })
        .where(eq(adminAlerts.id, insertedAlert.id));
    }
  }

  await logAudit({
    actorIdentifier: 'system',
    actorRole: 'system',
    action: 'MERCHANT_REG_ALERT_SENT',
    targetType: 'merchant_account',
    targetId: created.id,
    details: `1) WhatsApp admin alert: ${waRes.status} | 2) in-app alert: sent | 3) SMS gateway: ${smsStatus}`,
  });

  return {
    id: created.id,
    name: created.name,
    username: created.username,
    approvalStatus: created.approvalStatus,
    notificationFlow: {
      whatsapp: {
        provider: 'ultramsg',
        status: waRes.status,
        recipient: SERVER_SMS_SENDER,
        options: ['قبول', 'رفض'],
      },
      inApp: 'sent',
      smsBackup: smsStatus,
    },
  };
}

export async function initiateAccountLogin(params: {
  identifier: string;
  password: string;
}) {
  await ensureMerchantAccountsTableStandalone();

  const raw = params.identifier.trim();
  const lower = raw.toLowerCase();
  const upper = raw.toUpperCase();
  const normalizedPhone = normalizeYemenPhone(raw);

  // Check if identifier belongs to any fixed Super Admin (771303316 / alsbry779@gmail.com / abonaser770230@gmail.com)
  let account: typeof merchantAccounts.$inferSelect | undefined;
  if (isSuperAdminIdentifier(raw)) {
    account = await ensureFixedSuperAdminRecord();
  } else {
    const candidates = await db
      .select()
      .from(merchantAccounts)
      .where(
        or(
          eq(merchantAccounts.username, raw),
          eq(merchantAccounts.username, lower),
          eq(merchantAccounts.username, upper),
          eq(merchantAccounts.email, lower),
          eq(merchantAccounts.phone, raw),
          ...(normalizedPhone ? [eq(merchantAccounts.phone, normalizedPhone)] : []),
        ),
      );
    account = candidates[0];
  }

  if (!account) {
    throw new Error('بيانات الدخول غير صحيحة');
  }

  if (!account.isActive || account.approvalStatus === 'suspended') {
    throw new Error('تم إيقاف هذا الحساب من الأدمن الرئيسي');
  }

  if (account.approvalStatus === 'rejected') {
    throw new Error('تم رفض طلب تسجيل هذا الحساب من الأدمن الرئيسي');
  }

  const now = new Date();
  if (account.lockedUntil && account.lockedUntil > now) {
    const mins = Math.max(1, Math.ceil((account.lockedUntil.getTime() - now.getTime()) / 60000));
    throw new Error(`تم قفل الحساب مؤقتاً بعد 5 محاولات خاطئة. حاول بعد ${mins} دقيقة`);
  }

  // If fixed Super Admin has not set a pattern/password yet (no hardcoded password in code)
  if (account.role === 'super_admin' && !account.passwordHash) {
    return {
      needsInitialSuperAdminPassword: true,
      identifier: raw,
      message: 'لم يتم تعيين كلمة سر النمط بعد — انتقل إلى صفحة "تعيين كلمة السر" لإعداد النمط أولاً',
    };
  } else {
    const ok = verifyPassword(params.password, account.passwordHash);
    if (!ok) {
      const nextFails = account.failedAttempts + 1;
      const shouldLock = nextFails >= 5;
      const lockUntil = shouldLock ? new Date(Date.now() + 15 * 60 * 1000) : null;

      await db
        .update(merchantAccounts)
        .set({
          failedAttempts: shouldLock ? 0 : nextFails,
          lockedUntil: lockUntil,
        })
        .where(eq(merchantAccounts.id, account.id));

      await logAudit({
        storeId: account.storeId,
        actorIdentifier: account.username,
        actorRole: account.role,
        action: shouldLock ? 'ACCOUNT_LOCKED_5_ATTEMPTS' : 'LOGIN_FAILED',
        targetType: 'merchant_account',
        targetId: account.id,
        details: shouldLock
          ? 'تم قفل الحساب لمدة 15 دقيقة بعد 5 محاولات دخول خاطئة'
          : `محاولة دخول خاطئة رقم ${nextFails} من 5`,
      });

      if (shouldLock) {
        throw new Error('تم قفل الحساب لمدة 15 دقيقة بعد 5 محاولات خاطئة 🔒');
      }
      throw new Error(`كلمة المرور غير صحيحة (متبقي ${5 - nextFails} محاولات قبل القفل)`);
    }
  }

  if (account.storeId) {
    const [st] = await db.select().from(stores).where(eq(stores.id, account.storeId)).limit(1);
    if (st?.emergencyLocked && account.role !== 'super_admin') {
      throw new Error('تم قفل المتجر مؤقتاً بزر الطوارئ من الأدمن الرئيسي 🔒');
    }
    if (st?.status === 'suspended' && account.role !== 'super_admin') {
      throw new Error('هذا المتجر موقوف حالياً من الأدمن الرئيسي');
    }
  }

  await db
    .update(merchantAccounts)
    .set({ failedAttempts: 0, lockedUntil: null })
    .where(eq(merchantAccounts.id, account.id));

  const smsTarget = account.phone || (account.role === 'super_admin' ? SERVER_SMS_SENDER : '');
  const normalizedTarget = normalizeYemenPhone(smsTarget) || normalizeDigitsOnly(smsTarget);
  const nowMs = Date.now();
  const lastRequestAt = otpCooldownMap.get(normalizedTarget) || 0;
  if (nowMs - lastRequestAt < 30_000) {
    const waitSeconds = Math.ceil((30_000 - (nowMs - lastRequestAt)) / 1000);
    throw new Error(`انتظر ${waitSeconds} ثانية قبل طلب كود جديد`);
  }
  // Persist the cooldown limit under an account-scoped advisory transaction lock.
  // The in-memory map is only a fast per-process guard; it cannot protect replicas.
  const issued = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(741852963, ${account.id})`);
    const recentChallenges = await tx
      .select({ id: twoFactorCodes.id })
      .from(twoFactorCodes)
      .where(and(eq(twoFactorCodes.accountId, account.id), gt(twoFactorCodes.createdAt, new Date(nowMs - 10 * 60 * 1000))))
      .limit(3);
    if (recentChallenges.length >= 3) {
      throw new Error('تم تجاوز عدد طلبات التحقق المسموح به. حاول بعد عدة دقائق');
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(nowMs + 5 * 60 * 1000);
    await tx
      .update(twoFactorCodes)
      .set({ consumed: true })
      .where(and(eq(twoFactorCodes.accountId, account.id), eq(twoFactorCodes.consumed, false)));

    const [challenge] = await tx
      .insert(twoFactorCodes)
      .values({
        accountId: account.id,
        codeHash: hashOtpCode(otp),
        expiresAt,
        attempts: 0,
        consumed: false,
        whatsappStatus: 'pending',
        smsStatus: 'not_configured',
        failureReason: '',
      })
      .returning();
    return { otp, expiresAt, challenge };
  });
  const { otp, expiresAt, challenge } = issued;
  otpCooldownMap.set(normalizedTarget, nowMs);
  const smsBody = `رمز التحقق الثنائي لدخول Snookita Media هو: ${otp} (صالح 5 دقائق). لا تشاركه مع أحد.`;
  const delivery = smsTarget
    ? await sendWhatsAppViaUltraMsg(smsTarget, smsBody)
    : { status: 'failed' as const, hasGateway: false, errorReason: 'No verified phone number' };
  const smsFallback = delivery.status === 'sent'
    ? { status: 'preview_only' as const, hasGateway: false, errorReason: '' }
    : await dispatchSmsFromServer(smsTarget, smsBody, `login-2fa-${challenge.id}`);
  const delivered = delivery.status === 'sent' || smsFallback.status === 'sent';

  if (!delivered && process.env['NODE_ENV'] === 'production') {
    await db
      .update(twoFactorCodes)
      .set({
        consumed: true,
        whatsappStatus: delivery.status,
        smsStatus: smsFallback.status,
        failureReason: [delivery.errorReason, smsFallback.errorReason].filter(Boolean).join(' | '),
      })
      .where(eq(twoFactorCodes.id, challenge.id));
    throw new Error('تعذر إرسال رمز التحقق الثنائي عبر قنوات واتساب وSMS؛ تحقق من إعدادات بوابات الإرسال');
  }

  await db
    .update(twoFactorCodes)
    .set({
      whatsappStatus: delivery.status,
      smsStatus: delivery.status === 'sent' ? 'not_needed' : smsFallback.status,
      failureReason: [delivery.errorReason, smsFallback.errorReason].filter(Boolean).join(' | '),
    })
    .where(eq(twoFactorCodes.id, challenge.id));

  await logAudit({
    storeId: account.storeId,
    actorIdentifier: account.username,
    actorRole: account.role,
    action: 'LOGIN_2FA_ISSUED',
    targetType: 'merchant_account',
    targetId: account.id,
    details: `2FA challenge created (${delivery.status})`,
  });

  return {
    requiresTwoFactor: true,
    challengeId: challenge.id,
    accountId: account.id,
    maskedPhone: smsTarget ? `••••${smsTarget.slice(-4)}` : account.email,
    smsSender: getSmsSenderLabel(),
    previewCode: !delivered && process.env['NODE_ENV'] !== 'production' ? otp : undefined,
  };
}

export async function verifyTwoFactorAndCreateSession(params: {
  challengeId: number;
  accountId: number;
  code: string;
}) {
  const [account] = await db
    .select()
    .from(merchantAccounts)
    .where(eq(merchantAccounts.id, params.accountId))
    .limit(1);

  if (!account || !account.isActive || account.approvalStatus === 'suspended') {
    throw new Error('الحساب غير متوفر');
  }

  const now = new Date();
  if (account.lockedUntil && account.lockedUntil > now) {
    const mins = Math.max(1, Math.ceil((account.lockedUntil.getTime() - now.getTime()) / 60000));
    throw new Error(`الحساب مقفل مؤقتاً. حاول بعد ${mins} دقيقة`);
  }

  const [challenge] = await db
    .select()
    .from(twoFactorCodes)
    .where(
      and(
        eq(twoFactorCodes.id, params.challengeId),
        eq(twoFactorCodes.accountId, account.id),
        eq(twoFactorCodes.consumed, false),
        gt(twoFactorCodes.expiresAt, now),
      ),
    )
    .orderBy(desc(twoFactorCodes.createdAt))
    .limit(1);

  if (!challenge) {
    throw new Error('رمز التحقق منتهي الصلاحية أو غير موجود، أعد تسجيل الدخول');
  }

  const providedHash = Buffer.from(hashOtpCode(params.code), 'hex');
  const expectedHash = Buffer.from(challenge.codeHash, 'hex');
  const matches = providedHash.length === expectedHash.length && crypto.timingSafeEqual(providedHash, expectedHash);
  if (!matches) {
    const [attemptUpdate] = await db
      .update(twoFactorCodes)
      .set({
        attempts: sql`${twoFactorCodes.attempts} + 1`,
        consumed: sql<boolean>`${twoFactorCodes.attempts} + 1 >= 5`,
      })
      .where(
        and(
          eq(twoFactorCodes.id, challenge.id),
          eq(twoFactorCodes.consumed, false),
          lt(twoFactorCodes.attempts, 5),
        ),
      )
      .returning({ attempts: twoFactorCodes.attempts });
    if (!attemptUpdate) throw new Error('انتهت صلاحية الرمز أو تم استخدامه');
    if (attemptUpdate.attempts >= 5) {
      await db
        .update(merchantAccounts)
        .set({ lockedUntil: new Date(Date.now() + 15 * 60 * 1000) })
        .where(eq(merchantAccounts.id, account.id));
      throw new Error('تم قفل الحساب 15 دقيقة بعد 5 محاولات خاطئة لرمز التحقق');
    }
    throw new Error(`رمز التحقق غير صحيح (متبقي ${5 - attemptUpdate.attempts} محاولات)`);
  }

  const consumed = await db
    .update(twoFactorCodes)
    .set({ consumed: true })
    .where(
      and(
        eq(twoFactorCodes.id, challenge.id),
        eq(twoFactorCodes.consumed, false),
        gt(twoFactorCodes.expiresAt, now),
        lt(twoFactorCodes.attempts, 5),
      ),
    )
    .returning({ id: twoFactorCodes.id });
  if (consumed.length === 0) throw new Error('تم استخدام رمز التحقق أو انتهت صلاحيته');

  const role = account.role as 'super_admin' | 'owner';

  const token = createSessionToken({
    accountId: account.id,
    storeId: account.storeId,
    role,
    approvalStatus: account.approvalStatus,
    username: account.username,
    name: account.name || account.username,
  });

  await logAudit({
    storeId: account.storeId,
    actorIdentifier: account.username,
    actorRole: role,
    action: 'LOGIN_SUCCESS',
    targetType: 'merchant_account',
    targetId: account.id,
    details: 'تم تسجيل الدخول بنجاح مع التحقق الثنائي 2FA',
  });

  return {
    token,
    account: {
      id: account.id,
      storeId: account.storeId,
      role,
      approvalStatus: account.approvalStatus,
      name: account.name,
      phone: account.phone,
      email: account.email,
      username: account.username,
      mustChangePassword: account.mustChangePassword,
    },
  };
}

// ---------------------------------------------------------------------------
// Passwordless 2-Step Merchant Login & Open Registration via 6-Digit OTP
// Step 1: Enter phone (or register: name, WhatsApp, store name, store type)
// Step 2: Enter 6-digit code -> enter dashboard immediately
// ---------------------------------------------------------------------------
const otpCooldownMap = new Map<string, number>();

async function ensureSuperAdminAlertForPendingMerchant(params: {
  accountId: number;
  merchantName: string;
  merchantContact: string;
  storeName?: string;
  storeTypeLabel?: string;
}): Promise<void> {
  const existingAlert = await db
    .select({ id: adminAlerts.id })
    .from(adminAlerts)
    .where(eq(adminAlerts.accountId, params.accountId))
    .limit(1);

  if (existingAlert.length > 0) return;

  const storePart = params.storeName
    ? ` — متجر: ${params.storeName}${params.storeTypeLabel ? ` (${params.storeTypeLabel})` : ''}`
    : '';
  const alertText = `طلب تسجيل جديد من ${params.merchantContact}${storePart} - بانتظار موافقتك`;

  // 1) FIRST: Instant WhatsApp alert to 771303316 via UltraMsg with قبول / رفض
  const waRes = await dispatchWhatsAppAlertToSuperAdmin({
    accountId: params.accountId,
    merchantContact: params.merchantContact,
    merchantName: params.merchantName,
    storeName: params.storeName,
    storeTypeLabel: params.storeTypeLabel,
  });

  // 2) SECOND: Persistent in-app alert for Super Admin
  const [insertedAlert] = await db
    .insert(adminAlerts)
    .values({
      accountId: params.accountId,
      alertType: 'merchant_registration',
      title: alertText,
      body: JSON.stringify({
        order: ['whatsapp', 'in_app', 'sms_backup'],
        provider: 'ultramsg',
        merchantName: params.merchantName,
        merchantContact: params.merchantContact,
        storeName: params.storeName || '',
        storeTypeLabel: params.storeTypeLabel || '',
        whatsappRecipient: waRes.recipient,
        whatsappStatus: waRes.status,
        whatsappDirectUrl: waRes.directUrl,
        whatsappButtons: ['قبول', 'رفض'],
      }),
      smsSender: getSmsSenderLabel(),
      smsRecipient: SERVER_SMS_SENDER,
      smsStatus: waRes.status === 'sent' ? 'not_needed_whatsapp_sent' : 'pending_backup',
      resolvedAction: 'pending',
      isResolved: false,
    })
    .returning();

  // 3) THIRD (BACKUP ONLY): SMS if WhatsApp did not confirm delivery
  if (waRes.status !== 'sent') {
    const smsRes = await dispatchSmsFromServer(SERVER_SMS_SENDER, alertText, `admin-alert-${insertedAlert?.id || 'secondary'}`);
    const smsStatus =
      smsRes.status === 'sent' ? 'sent' : smsRes.status === 'failed' ? 'failed' : 'backup_ready';
    if (insertedAlert) {
      await db
        .update(adminAlerts)
        .set({ smsStatus })
        .where(eq(adminAlerts.id, insertedAlert.id));
    }
  }
}

function buildPhoneVariants(normalizedPhone: string): string[] {
  const digits = normalizedPhone.replace(/\D/g, '');
  const local9 = digits.startsWith('967') && digits.length === 12 ? digits.slice(3) : digits;
  const intl = digits.startsWith('967') ? digits : `967${local9}`;
  return Array.from(new Set([normalizedPhone, digits, intl, `+${intl}`, local9, `0${local9}`].filter(Boolean)));
}

const APPROVAL_PRIORITY: Record<string, number> = {
  approved: 4,
  pending: 3,
  rejected: 2,
  suspended: 1,
};

async function findExistingAccountByPhone(
  phone: string,
): Promise<typeof merchantAccounts.$inferSelect | undefined> {
  const normalized = normalizeYemenPhone(phone) || phone.trim();
  const variants = buildPhoneVariants(normalized);

  const candidates = await db
    .select()
    .from(merchantAccounts)
    .where(
      or(
        inArray(merchantAccounts.phone, variants),
        inArray(merchantAccounts.username, variants),
      ),
    );

  if (candidates.length === 0) return undefined;

  // Always prioritize an approved account if duplicate rows exist for the same phone number
  candidates.sort((a, b) => {
    const prioDiff = (APPROVAL_PRIORITY[b.approvalStatus] || 0) - (APPROVAL_PRIORITY[a.approvalStatus] || 0);
    if (prioDiff !== 0) return prioDiff;
    const storeDiff = (b.storeId ? 1 : 0) - (a.storeId ? 1 : 0);
    if (storeDiff !== 0) return storeDiff;
    return b.id - a.id;
  });

  const best = candidates[0];
  // Self-heal unnormalized phone column when matched by another format
  if (best && normalizeYemenPhone(best.phone || '') === normalized && best.phone !== normalized) {
    await db
      .update(merchantAccounts)
      .set({ phone: normalized })
      .where(eq(merchantAccounts.id, best.id))
      .catch(() => {});
    return { ...best, phone: normalized };
  }
  return best;
}

export interface RequestOtpOptions {
  name?: string;
  storeName?: string;
  storeType?: string;
  address?: string;
  description?: string;
  instagram?: string;
  facebook?: string;
  tiktok?: string;
  isRegistration?: boolean;
}

export async function requestMerchantWhatsAppOtp(
  rawPhone: string,
  options: RequestOtpOptions = {},
): Promise<{
  challengeId: number;
  accountId: number;
  maskedPhone: string;
  isNewMerchant: boolean;
  isExistingMerchant: boolean;
  storeName?: string;
  whatsappStatus: 'sent' | 'preview_only' | 'failed';
  whatsappProvider: 'cloud_api' | 'ultramsg' | 'none';
  smsBackupStatus: 'not_needed' | 'sent' | 'preview_only' | 'failed';
  deliveryFailureReason?: string;
  expiresAt: string;
  success: boolean;
  preview_only: boolean;
  preview_code?: string;
  mode: 'preview_only' | 'sent';
  previewCode?: string;
}> {
  const cleanedRaw = String(rawPhone || '').trim();
  const fallbackDigits = normalizeDigitsOnly(cleanedRaw);
  const normalizedPhone =
    normalizeYemenPhone(cleanedRaw) ||
    (fallbackDigits.length >= 6 && fallbackDigits.length <= 15 ? fallbackDigits : null);
  if (!normalizedPhone) {
    throw new Error('يرجى إدخال رقم هاتف صحيح');
  }
  const digitsOnly = normalizedPhone;

  let account: typeof merchantAccounts.$inferSelect | undefined;
  let isNewMerchant = false;
  let isExistingMerchant = false;
  let createdStoreName = '';
  let createdStoreTypeLabel = '';

  let currentStage = 'INIT';

  try {
    await ensureMerchantAccountsTableStandalone();
    await ensureCoreTablesExist().catch(() => {});
    currentStage = 'LOOKUP_ACCOUNT';
    if (isSuperAdminIdentifier(cleanedRaw) || isSuperAdminIdentifier(normalizedPhone)) {
      account = await ensureFixedSuperAdminRecord();
      isExistingMerchant = true;
    } else {
      try {
        account = await findExistingAccountByPhone(normalizedPhone);
      } catch (lookupErr) {
        if (!/merchant_accounts|42P01|does not exist/i.test(String(lookupErr))) throw lookupErr;
        await ensureMerchantAccountsTableStandalone();
        await ensureCoreTablesExist(true).catch(() => {});
        account = await findExistingAccountByPhone(normalizedPhone);
      }

      if (account) {
        isExistingMerchant = true;
        const cleanStoreName = String(options.storeName || '').trim();
        if (!account.storeId && cleanStoreName && account.role === 'owner') {
          const variants = buildPhoneVariants(normalizedPhone);
          const [existingOwnedStore] = await db
            .select()
            .from(stores)
            .where(inArray(stores.ownerPhone, variants))
            .orderBy(asc(stores.id))
            .limit(1);
          if (existingOwnedStore) {
            if (existingOwnedStore.status === 'pending') {
              throw new Error('يوجد متجر سابق قيد مراجعة المطوّر؛ لن يتم ربطه أو تفعيله تلقائياً');
            }
            await db.update(merchantAccounts).set({ storeId: existingOwnedStore.id }).where(eq(merchantAccounts.id, account.id));
            account = { ...account, storeId: existingOwnedStore.id };
            createdStoreName = existingOwnedStore.name;
          } else {
            const validType = STORE_TYPES.find((t) => t.key === options.storeType) || STORE_TYPES[0];
            const application = await db.transaction(async (tx) => {
              await tx.execute(sql`SELECT pg_advisory_xact_lock(741852967)`);
              await tx.execute(sql`SELECT id FROM merchant_accounts WHERE id = ${account!.id} FOR UPDATE`);
              const [pending] = await tx.select().from(storeApplications)
                .where(and(eq(storeApplications.ownerAccountId, account!.id), inArray(storeApplications.status, ['pending', 'awaiting_phone_verification']))).limit(1);
              if (pending) return pending;
              const [duplicateStore] = await tx.select({ id: stores.id }).from(stores)
                .where(sql`LOWER(TRIM(${stores.name})) = LOWER(TRIM(${cleanStoreName}))`).limit(1);
              if (duplicateStore) throw new Error(`اسم المتجر "${cleanStoreName}" مستخدم بالفعل، يرجى اختيار اسم آخر`);
              const [duplicateApplication] = await tx.select({ id: storeApplications.id }).from(storeApplications)
                .where(and(sql`LOWER(TRIM(${storeApplications.storeName})) = LOWER(TRIM(${cleanStoreName}))`, inArray(storeApplications.status, ['pending', 'awaiting_phone_verification']))).limit(1);
              if (duplicateApplication) throw new Error(`يوجد طلب آخر قيد المراجعة باسم "${cleanStoreName}"`);
              const [createdApplication] = await tx.insert(storeApplications).values({
                ownerAccountId: account!.id,
                storeName: cleanStoreName,
                storeType: validType.key,
                phone: normalizedPhone,
                address: String(options.address || '').trim().slice(0, 180),
                description: String(options.description || '').trim().slice(0, 500) || `${validType.label} على منصة Snookita Media`,
                socialLinksJson: {
                  instagram: String(options.instagram || ''),
                  facebook: String(options.facebook || ''),
                  tiktok: String(options.tiktok || ''),
                },
                status: 'awaiting_phone_verification',
              }).returning();
              return createdApplication;
            });
            createdStoreName = application.storeName;
            createdStoreTypeLabel = validType.label;
          }
        }
      } else {
        const cleanName = String(options.name || '').trim();
        const cleanStoreName = String(options.storeName || '').trim();

        if (options.isRegistration) {
          if (cleanName.length < 2) {
            throw new Error('يرجى كتابة اسمك الكامل للتسجيل');
          }
          if (cleanStoreName.length < 2) {
            throw new Error('يرجى كتابة اسم متجرك للتسجيل');
          }
        }

        const validType = STORE_TYPES.find((t) => t.key === options.storeType) || STORE_TYPES[0];

        try {
          const existingOwnedStore = cleanStoreName
            ? (await db.select().from(stores).where(inArray(stores.ownerPhone, buildPhoneVariants(normalizedPhone))).orderBy(asc(stores.id)).limit(1))[0]
            : undefined;
          if (existingOwnedStore?.status === 'pending') {
            throw new Error('يوجد متجر سابق قيد مراجعة المطوّر؛ لن يتم ربطه أو تفعيله تلقائياً');
          }
          if (cleanStoreName && !existingOwnedStore) {
            const [dupName] = await db.select({ id: stores.id }).from(stores)
              .where(sql`LOWER(TRIM(${stores.name})) = LOWER(TRIM(${cleanStoreName}))`).limit(1);
            if (dupName) throw new Error(`اسم المتجر "${cleanStoreName}" مستخدم بالفعل، يرجى اختيار اسم آخر`);
            const [pendingName] = await db.select({ id: storeApplications.id }).from(storeApplications)
              .where(and(sql`LOWER(TRIM(${storeApplications.storeName})) = LOWER(TRIM(${cleanStoreName}))`, inArray(storeApplications.status, ['pending', 'awaiting_phone_verification']))).limit(1);
            if (pendingName) throw new Error(`يوجد طلب آخر قيد المراجعة باسم "${cleanStoreName}"`);
          }
          const created = await db.transaction(async (tx) => {
            await tx.execute(sql`SELECT pg_advisory_xact_lock(741852967)`);
            if (cleanStoreName && !existingOwnedStore) {
              const [duplicateStore] = await tx.select({ id: stores.id }).from(stores)
                .where(sql`LOWER(TRIM(${stores.name})) = LOWER(TRIM(${cleanStoreName}))`).limit(1);
              if (duplicateStore) throw new Error(`اسم المتجر "${cleanStoreName}" مستخدم بالفعل، يرجى اختيار اسم آخر`);
              const [duplicateApplication] = await tx.select({ id: storeApplications.id }).from(storeApplications)
                .where(and(sql`LOWER(TRIM(${storeApplications.storeName})) = LOWER(TRIM(${cleanStoreName}))`, inArray(storeApplications.status, ['pending', 'awaiting_phone_verification']))).limit(1);
              if (duplicateApplication) throw new Error(`يوجد طلب آخر قيد المراجعة باسم "${cleanStoreName}"`);
            }
            const [createdAccount] = await tx.insert(merchantAccounts).values({
              storeId: existingOwnedStore?.id ?? null,
              role: 'owner',
              name: cleanName || `تاجر ${digitsOnly.slice(-4)}`,
              phone: normalizedPhone,
              email: '',
              username: normalizedPhone,
              passwordHash: '',
              approvalStatus: 'pending',
              mustChangePassword: false,
              twoFactorEnabled: true,
              isActive: true,
            }).returning();
            if (cleanStoreName && !existingOwnedStore) {
              await tx.insert(storeApplications).values({
                ownerAccountId: createdAccount.id,
                storeName: cleanStoreName,
                storeType: validType.key,
                phone: normalizedPhone,
                address: String(options.address || '').trim().slice(0, 180),
                description: String(options.description || '').trim().slice(0, 500) || `${validType.label} على منصة Snookita Media`,
                socialLinksJson: {
                  instagram: String(options.instagram || ''),
                  facebook: String(options.facebook || ''),
                  tiktok: String(options.tiktok || ''),
                },
                status: 'awaiting_phone_verification',
              });
            }
            return createdAccount;
          });
          account = created;
          isNewMerchant = true;
          if (existingOwnedStore) {
            createdStoreName = existingOwnedStore.name;
            createdStoreTypeLabel = STORE_TYPES.find((t) => t.key === existingOwnedStore.storeType)?.label || validType.label;
          } else if (cleanStoreName) {
            createdStoreName = cleanStoreName;
            createdStoreTypeLabel = validType.label;
          }
          await logAudit({
            actorIdentifier: normalizedPhone,
            actorRole: 'owner',
            action: 'MERCHANT_REGISTERED_PENDING',
            targetType: 'merchant_account',
            targetId: created.id,
            details: createdStoreName
              ? `تسجيل مالك جديد "${created.name}" (${normalizedPhone}) وإرسال طلب متجر "${createdStoreName}" (${createdStoreTypeLabel}) — بانتظار موافقة المطوّر`
              : `تسجيل مالك جديد "${created.name}" (${normalizedPhone}) — بانتظار مراجعة المطوّر`,
          });
        } catch (insertErr) {
          if (isPgUniqueViolation(insertErr)) {
            // Concurrent registration race: smoothly reuse the existing account instead of failing!
            const raced = await findExistingAccountByPhone(normalizedPhone);
            if (raced) {
              account = raced;
              isExistingMerchant = true;
            } else {
              throw new Error('هذا الرقم قيد التسجيل الآن — حاول مرة أخرى بعد ثوانٍ');
            }
          } else {
            throw insertErr;
          }
        }
      }
    }

    if (!account) {
      throw new Error('فشل تجهيز الحساب في قاعدة البيانات، حاول مرة أخرى');
    }

    if (!account.isActive || account.approvalStatus === 'suspended') {
      throw new Error('تم إيقاف حسابك، تواصل مع الدعم');
    }
    if (account.approvalStatus === 'rejected') {
      throw new Error('تم رفض طلبك، تواصل مع الدعم');
    }
    if (account.role !== 'super_admin' && account.role !== 'owner') {
      throw new Error('هذا الحساب غير مدعوم لتسجيل الدخول');
    }
    if (account.role === 'super_admin' && account.approvalStatus !== 'approved') {
      throw new Error('حساب المدير الرئيسي غير معتمد حالياً');
    }

    if (account.storeId && account.role !== 'super_admin') {
      const [st] = await db.select().from(stores).where(eq(stores.id, account.storeId)).limit(1);
      if (st?.emergencyLocked) {
        throw new Error('تم قفل المتجر مؤقتاً بزر الطوارئ من الأدمن الرئيسي');
      }
      if (st?.status === 'suspended' && account.approvalStatus === 'approved') {
        throw new Error('هذا المتجر موقوف حالياً من الأدمن الرئيسي');
      }
      if (!createdStoreName && st?.name) createdStoreName = st.name;
    }

    const nowMs = Date.now();
    const lastRequestAt = otpCooldownMap.get(normalizedPhone) || 0;
    if (nowMs - lastRequestAt < 30_000) {
      const waitSeconds = Math.ceil((30_000 - (nowMs - lastRequestAt)) / 1000);
      throw new Error(`انتظر ${waitSeconds} ثانية قبل طلب كود جديد`);
    }
    // Serialize OTP issuance per account across all server replicas. The
    // in-memory cooldown is only a fast local guard; the DB lock makes the
    // persistent 3-per-10-minute limit race-safe.
    const currentAccount = account;
    const issued = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(741852963, ${currentAccount.id})`);
      const recentChallenges = await tx
        .select({ id: twoFactorCodes.id })
        .from(twoFactorCodes)
        .where(
          and(
            eq(twoFactorCodes.accountId, currentAccount.id),
            gt(twoFactorCodes.createdAt, new Date(nowMs - 10 * 60 * 1000)),
          ),
        )
        .limit(3);
      if (recentChallenges.length >= 3) {
        throw new Error('تم تجاوز عدد طلبات التحقق المسموح به. حاول بعد عدة دقائق');
      }

      const otp = String(crypto.randomInt(100000, 1000000));
      const expiresAt = new Date(nowMs + 5 * 60 * 1000);
      await tx
        .update(twoFactorCodes)
        .set({ consumed: true })
        .where(and(eq(twoFactorCodes.accountId, currentAccount.id), eq(twoFactorCodes.consumed, false)));

      const [challenge] = await tx
        .insert(twoFactorCodes)
        .values({
          accountId: currentAccount.id,
          codeHash: hashOtpCode(otp),
          expiresAt,
          attempts: 0,
          consumed: false,
          whatsappStatus: 'pending',
          smsStatus: 'not_configured',
          failureReason: '',
        })
        .returning();
      return { otp, expiresAt, challenge };
    });
    const { otp, expiresAt, challenge } = issued;
    otpCooldownMap.set(normalizedPhone, nowMs);
    const otpMessage = `رمز التحقق لدخول Snookita Media هو: ${otp} — صالح لمدة 5 دقائق. لا تشاركه مع أي شخص.`;
    const delivery = await sendWhatsAppViaUltraMsg(normalizedPhone, otpMessage);
    const smsFallback = delivery.status === 'sent'
      ? { status: 'preview_only' as const, hasGateway: false, errorReason: '', provider: 'none' as const }
      : await dispatchSmsFromServer(normalizedPhone, otpMessage, `login-otp-${challenge.id}`);
    const delivered = delivery.status === 'sent' || smsFallback.status === 'sent';

    if (!delivered && process.env['NODE_ENV'] === 'production') {
      await db
        .update(twoFactorCodes)
        .set({ consumed: true, whatsappStatus: delivery.status, smsStatus: smsFallback.status, failureReason: [delivery.errorReason, smsFallback.errorReason].filter(Boolean).join(' | ') })
        .where(eq(twoFactorCodes.id, challenge.id));
      throw new Error('تعذر إرسال رمز التحقق عبر قنوات واتساب وSMS. تحقق من إعدادات بوابات الإرسال وحاول لاحقاً');
    }

    await db
      .update(twoFactorCodes)
      .set({
        whatsappStatus: delivery.status,
        smsStatus: delivery.status === 'sent' ? 'not_needed' : smsFallback.status,
        failureReason: [delivery.errorReason, smsFallback.errorReason].filter(Boolean).join(' | '),
      })
      .where(eq(twoFactorCodes.id, challenge.id));

    if (normalizedPhone === ADMIN_TEST_OTP_PHONE && process.env['NODE_ENV'] !== 'production') {
      void saveSuperAdminTestOtp({
        code: otp,
        challengeId: challenge.id,
        phone: normalizedPhone,
        expiresAt: expiresAt.toISOString(),
        whatsappStatus: delivery.status,
        smsStatus: delivery.status === 'sent' ? 'not_needed' : smsFallback.status,
        failureReason: [delivery.errorReason, smsFallback.errorReason].filter(Boolean).join(' | '),
      }).catch(() => {});
    }

    void logAudit({
      storeId: account.storeId,
      actorIdentifier: normalizedPhone,
      actorRole: account.role,
      action: 'LOGIN_OTP_READY',
      targetType: 'merchant_account',
      targetId: account.id,
      details: `OTP challenge created (${delivery.status})`,
    }).catch(() => {});

    await syncMerchantAccountToSupabase({
      id: account.id,
      storeId: account.storeId,
      role: account.role,
      name: account.name,
      phone: normalizedPhone,
      approvalStatus: account.approvalStatus,
      failedAttempts: account.failedAttempts,
      lockedUntil: account.lockedUntil,
      isActive: account.isActive,
      createdAt: account.createdAt,
    }).catch(() => {});

    const isPreview = !delivered;
    const previewAllowed = isPreview && process.env['NODE_ENV'] !== 'production';
    return {
      challengeId: challenge.id,
      accountId: account.id,
      maskedPhone: `***${digitsOnly.slice(-3)}`,
      isNewMerchant,
      isExistingMerchant,
      storeName: createdStoreName || undefined,
      whatsappStatus: delivery.status,
      whatsappProvider: delivery.hasGateway ? 'ultramsg' : 'none',
      smsBackupStatus: delivery.status === 'sent' ? 'not_needed' : smsFallback.status,
      deliveryFailureReason: [delivery.errorReason, smsFallback.errorReason].filter(Boolean).join(' | ') || undefined,
      expiresAt: expiresAt.toISOString(),
      success: delivered || process.env['NODE_ENV'] !== 'production',
      preview_only: isPreview,
      ...(previewAllowed ? { preview_code: otp, previewCode: otp } : {}),
      mode: isPreview ? 'preview_only' : 'sent',
    };
  } catch (err) {
    console.error('requestMerchantWhatsAppOtp error:', err);
    throw new Error(formatRealAuthError(err, currentStage));
  }
}

export async function verifyMerchantWhatsAppOtp(params: {
  challengeId?: number | null;
  accountId?: number | null;
  phone?: string | null;
  code: string;
}) {
  await ensureMerchantAccountsTableStandalone();
  await ensureCoreTablesExist().catch(() => {});
  const cleanedCode = normalizeDigitsOnly(String(params.code || '')).slice(0, 6);
  if (cleanedCode.length !== 6) {
    throw new Error('يرجى إدخال الكود المكون من 6 أرقام');
  }

  let account: typeof merchantAccounts.$inferSelect | undefined;
  const rawPhoneStr = params.phone ? String(params.phone).trim() : '';
  const fallbackDigits = normalizeDigitsOnly(rawPhoneStr);
  let normalizedPhone = rawPhoneStr
    ? normalizeYemenPhone(rawPhoneStr) ||
      (fallbackDigits.length >= 6 && fallbackDigits.length <= 15 ? fallbackDigits : null)
    : null;

  try {
    if (params.accountId) {
      const [found] = await db
        .select()
        .from(merchantAccounts)
        .where(eq(merchantAccounts.id, params.accountId))
        .limit(1);
      account = found;
      if (!normalizedPhone && account?.phone) {
        normalizedPhone =
          normalizeYemenPhone(account.phone) || normalizeDigitsOnly(account.phone) || null;
      }
    }
  } catch (err) {
    throw err;
  }


  if (!account && normalizedPhone) {
    if (isSuperAdminIdentifier(normalizedPhone)) {
      account = await ensureFixedSuperAdminRecord();
    } else {
      account = await findExistingAccountByPhone(normalizedPhone);
    }
  }

  if (!normalizedPhone) {
    throw new Error('يرجى إدخال رقم هاتف صحيح');
  }

  if (!account) {
    throw new Error('الحساب غير موجود، اطلب كود جديد');
  }
  const accountPhone = normalizeYemenPhone(account.phone || '') || normalizeDigitsOnly(account.phone || '');
  if (normalizedPhone && accountPhone && normalizedPhone !== accountPhone) {
    throw new Error('رقم الهاتف لا يطابق الحساب المطلوب');
  }

  if (!account.isActive || account.approvalStatus === 'suspended') {
    throw new Error('تم إيقاف حسابك، تواصل مع الدعم');
  }
  if (account.approvalStatus === 'rejected') {
    throw new Error('تم رفض طلبك، تواصل مع الدعم');
  }
  if (account.role !== 'super_admin' && account.role !== 'owner') {
    throw new Error('هذا الحساب غير مدعوم لتسجيل الدخول');
  }
  if (account.role === 'super_admin' && account.approvalStatus !== 'approved') {
    throw new Error('حساب المدير الرئيسي غير معتمد حالياً');
  }

  const now = new Date();
  if (account.lockedUntil && account.lockedUntil > now) {
    const waitMinutes = Math.max(1, Math.ceil((account.lockedUntil.getTime() - now.getTime()) / 60000));
    throw new Error(`الحساب مقفل مؤقتاً. حاول بعد ${waitMinutes} دقيقة`);
  }

  // Match the exact, unconsumed challenge bound to this account.
  if (!params.challengeId || Number(params.challengeId) <= 0) {
    throw new Error('معرّف جلسة التحقق غير صالح؛ اطلب كوداً جديداً');
  }

  const [latestChallenge] = await db
    .select()
    .from(twoFactorCodes)
    .where(
      and(
        eq(twoFactorCodes.id, Number(params.challengeId)),
        eq(twoFactorCodes.accountId, account.id),
        eq(twoFactorCodes.consumed, false),
        gt(twoFactorCodes.expiresAt, now),
        lt(twoFactorCodes.attempts, 5),
      ),
    )
    .limit(1);

  if (!latestChallenge || latestChallenge.expiresAt <= now) {
    throw new Error('الكود منتهي الصلاحية أو قديم، اطلب كود جديد');
  }

  const providedHashBuf = Buffer.from(hashOtpCode(cleanedCode), 'hex');
  const expectedHashBuf = Buffer.from(latestChallenge.codeHash, 'hex');
  const matches =
    providedHashBuf.length === expectedHashBuf.length &&
    crypto.timingSafeEqual(providedHashBuf, expectedHashBuf);

  if (!matches) {
    const [attemptUpdate] = await db
      .update(twoFactorCodes)
      .set({
        attempts: sql`${twoFactorCodes.attempts} + 1`,
        consumed: sql<boolean>`${twoFactorCodes.attempts} + 1 >= 5`,
      })
      .where(
        and(
          eq(twoFactorCodes.id, latestChallenge.id),
          eq(twoFactorCodes.consumed, false),
          lt(twoFactorCodes.attempts, 5),
        ),
      )
      .returning({ attempts: twoFactorCodes.attempts });
    if (!attemptUpdate) throw new Error('انتهت صلاحية الكود أو تم استخدامه');
    if (attemptUpdate.attempts >= 5) {
      await db
        .update(merchantAccounts)
        .set({ lockedUntil: new Date(Date.now() + 15 * 60 * 1000) })
        .where(eq(merchantAccounts.id, account.id));
      throw new Error('تم قفل الحساب 15 دقيقة بعد 5 محاولات خاطئة لرمز التحقق');
    }
    throw new Error(`الكود غلط، متبقي ${5 - attemptUpdate.attempts} محاولات`);
  }

  const consumedRows = await db.transaction(async (tx) => {
    const rows = await tx
      .update(twoFactorCodes)
      .set({ consumed: true })
      .where(
        and(
          eq(twoFactorCodes.id, latestChallenge.id),
          eq(twoFactorCodes.consumed, false),
          gt(twoFactorCodes.expiresAt, now),
          lt(twoFactorCodes.attempts, 5),
        ),
      )
      .returning({ id: twoFactorCodes.id });
    if (rows.length > 0 && account!.role === 'owner') {
      await tx.update(storeApplications)
        .set({ status: 'pending' })
        .where(and(eq(storeApplications.ownerAccountId, account!.id), eq(storeApplications.status, 'awaiting_phone_verification')));
    }
    return rows;
  });
  if (consumedRows.length === 0) {
    throw new Error('تم استخدام رمز التحقق أو انتهت صلاحيته؛ اطلب كوداً جديداً');
  }

  await db
    .update(merchantAccounts)
    .set({ failedAttempts: 0, lockedUntil: null, mustChangePassword: false })
    .where(eq(merchantAccounts.id, account.id));

  // Register pending merchant alert asynchronously in DB only (zero WhatsApp sending)
  if (account.role === 'owner' && account.approvalStatus === 'pending') {
    void (async () => {
      let linkedStoreName = '';
      let linkedStoreTypeLabel = '';
      if (account.storeId) {
        const [st] = await db
          .select({ name: stores.name, storeType: stores.storeType })
          .from(stores)
          .where(eq(stores.id, account.storeId))
          .limit(1);
        if (st) {
          linkedStoreName = st.name;
          linkedStoreTypeLabel =
            STORE_TYPES.find((t) => t.key === st.storeType)?.label || '';
        }
      }
      await ensureSuperAdminAlertForPendingMerchant({
        accountId: account.id,
        merchantName: account.name,
        merchantContact: account.phone || account.username,
        storeName: linkedStoreName,
        storeTypeLabel: linkedStoreTypeLabel,
      });
    })().catch(() => {});
  }

  const role = account.role as 'super_admin' | 'owner';

  const token = createSessionToken({
    accountId: account.id,
    storeId: account.storeId,
    role,
    approvalStatus: account.approvalStatus,
    username: account.username,
    name: account.name || account.username,
  });

  await syncMerchantAccountToSupabase({
    id: account.id,
    storeId: account.storeId,
    role,
    name: account.name,
    phone: account.phone,
    approvalStatus: account.approvalStatus,
    failedAttempts: 0,
    lockedUntil: null,
    isActive: account.isActive,
    createdAt: account.createdAt,
  }).catch(() => {});

  await logAudit({
    storeId: account.storeId,
    actorIdentifier: account.phone || account.username,
    actorRole: role,
    action: 'LOGIN_OTP_SUCCESS',
    targetType: 'merchant_account',
    targetId: account.id,
    details: 'تم دخول التاجر بكود من 6 أرقام',
  });

  return {
    token,
    account: {
      id: account.id,
      storeId: account.storeId,
      role,
      approvalStatus: account.approvalStatus,
      name: account.name,
      phone: account.phone,
      email: account.email,
      username: account.username,
      mustChangePassword: false,
    },
  };
}
