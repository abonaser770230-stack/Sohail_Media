import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { and, asc, count, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db, isTransientDbError, pool } from '../db/index.ts';
import {
  adminAlerts,
  attributes,
  attributeValues,
  auditLogs,
  backupLogs,
  botChannels,
  botFlows,
  categories,
  categoryAttributes,
  coupons,
  customers,
  expenses,
  globalSectors,
  merchantAccounts,
  notifications,
  orderItems,
  orderStatusHistory,
  orders,
  productRatings,
  productTemplates,
  products,
  productVariants,
  revenues,
  reviews,
  storeAdmins,
  storeApplications,
  storeSocialLinks,
  stores,
  units,
} from '../db/schema.ts';
import { requireAdmin, requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { encryptToken, maskEncryptedToken } from './crypto.ts';
import { handleWebBotMessage } from './adapters/webAdapter.ts';
import { processInstagramWebhook } from './adapters/instagramAdapter.ts';
import { processMessengerWebhook } from './adapters/messengerAdapter.ts';
import {
  extractIncomingWhatsAppFields,
  processWhatsAppWebhook,
  resolveStoreByWhatsAppNumber,
} from './adapters/whatsappAdapter.ts';
import { escalateUnacceptedOrders } from './notifications.ts';
import { createOrderTransaction, updateOrderStatusTransaction } from './orderService.ts';
import {
  applySectorTemplate3Level,
  ensureDemoTrackBurgerStore,
  ensureSeeded,
  generateNextStoreCode,
  provisionStoreByType,
} from './seed.ts';
import {
  BACKUPS_DIR,
  getRecentBackupLogs,
  runDatabaseBackup,
  verifyDatabaseBackup,
} from './backupService.ts';
import {
  createSessionToken,
  dispatchSmsFromServer,
  ensureFixedSuperAdminRecord,
  formatRealAuthError,
  generateTemporaryPassword,
  getLatestPendingMerchantAccountId,
  getMaskedPlatformWhatsAppCloudConfig,
  getPlatformWhatsAppCloudConfig,
  getSuperAdminLatestTestOtp,
  getSuperAdminPasswordStatus,
  hashPassword,
  initiateAccountLogin,
  logAudit,
  processSuperAdminMerchantDecision,
  registerSelfMerchant,
  savePlatformWhatsAppCloudConfig,
  sendAdminWhatsAppText,
  sendWhatsAppViaUltraMsg,
  setSuperAdminPatternFirstTime,
  requestMerchantWhatsAppOtp,
  verifyMerchantWhatsAppOtp,
  verifyTwoFactorAndCreateSession,
  getSessionSecret,
} from './securityService.ts';
import {
  deleteSupabaseById,
  getSupabaseConfigStatus,
  inspectSupabaseSchema,
  listSupabaseMerchants,
  syncCategoryToSupabase,
  syncMerchantAccountToSupabase,
  syncOrderToSupabase,
  syncProductToSupabase,
  syncStoreToSupabase,
} from './supabaseClient.ts';
import { runFullSystemHealthChecks, unblockAllAccountsAndOtp } from './healthService.ts';
import { runDatabaseTablesReport } from './tablesReportService.ts';
import {
  buildAllBotFilesBundleText,
  buildCreateTablesSqlText,
  buildDatabaseSchemaReportText,
  buildDataInsertsSqlText,
  buildFullDatabaseDumpSqlText,
  listAllProjectFiles,
  listExportFilesManifest,
  readWhitelistedExportFile,
  streamFullProjectZip,
} from './exportService.ts';
import {
  ensureCoreTablesExist,
  ensureMerchantAccountsTableStandalone,
} from './dbBootstrap.ts';

function sanitizeOrderForCustomer(order: typeof orders.$inferSelect) {
  const { profit: _hiddenProfit, ...safeOrder } = order;
  const safeItems = Array.isArray(order.items)
    ? order.items.map((item) => {
        const { costPrice: _hiddenItemCost, ...publicItem } = item;
        return publicItem;
      })
    : [];
  return { ...safeOrder, items: safeItems };
}

function formatPgSaveError(error: unknown, fallback: string): string {
  const err = error as { message?: string; code?: string; detail?: string; cause?: { message?: string; detail?: string; code?: string } };
  const msg = err?.cause?.detail || err?.detail || err?.cause?.message || err?.message;
  if (msg && String(msg).trim()) {
    return `${fallback}: ${String(msg).trim()}`;
  }
  return fallback;
}

import { DEFAULT_BOT_SETTINGS, type BotTemplateKey } from '../shared/botConfig.ts';
import {
  STORE_TYPES,
  computeAdenOpenStatus,
  formatYemenDate,
  formatYemenDateTime,
  getCategoriesForStoreType,
  getTemplatesForStoreType,
} from '../shared/catalogData.ts';
import { getSectorTemplate } from '../shared/catalogTemplates3Level.ts';
import {
  buildWhatsAppUrl,
  INVALID_YEMEN_PHONE_MSG,
  isSuperAdminIdentifier,
  normalizeYemenPhone,
  SERVER_SMS_SENDER,
  SUPER_ADMIN_PHONES,
} from '../shared/whatsappConfig.ts';

const STATIC_SUPER_ADMIN_ACCOUNT = {
  id: 1,
  storeId: null as number | null,
  role: 'super_admin' as const,
  approvalStatus: 'approved',
  name: 'Snookita Media',
  phone: '967771303316',
  email: 'abonaser770230@gmail.com',
  username: 'superadmin',
  mustChangePassword: false,
};

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');

let rateLimitCleanupCounter = 0;
async function enforceIpRateLimit(
  req: Request,
  res: Response,
  bucket: string,
  maxAttempts: number,
  windowMs: number,
  message: string,
): Promise<boolean> {
  try {
    const sessionSecret = getSessionSecret();
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    const keyHash = crypto.createHmac('sha256', sessionSecret).update(`api-rate-limit:v1:${ip}`).digest('hex');
    const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
    const result = await pool.query<{ request_count: number; expires_at: Date }>(
      `INSERT INTO public.api_rate_limits (bucket, key_hash, window_started_at, request_count, expires_at)
       VALUES ($1, $2, NOW(), 1, NOW() + ($3::text || ' seconds')::interval)
       ON CONFLICT (bucket, key_hash) DO UPDATE SET
         request_count = CASE
           WHEN public.api_rate_limits.expires_at <= NOW() THEN 1
           WHEN public.api_rate_limits.request_count >= $4 THEN $4 + 1
           ELSE public.api_rate_limits.request_count + 1
         END,
         window_started_at = CASE WHEN public.api_rate_limits.expires_at <= NOW() THEN NOW() ELSE public.api_rate_limits.window_started_at END,
         expires_at = CASE WHEN public.api_rate_limits.expires_at <= NOW() THEN NOW() + ($3::text || ' seconds')::interval ELSE public.api_rate_limits.expires_at END
       RETURNING request_count, expires_at`,
      [bucket, keyHash, windowSeconds, maxAttempts],
    );
    const row = result.rows[0];
    if (!row) throw new Error('Rate limit upsert returned no row');
    if (Number(row.request_count) > maxAttempts) {
      const retryAfter = Math.max(1, Math.ceil((new Date(row.expires_at).getTime() - Date.now()) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: message, code: 'IP_RATE_LIMIT' });
      return false;
    }
    rateLimitCleanupCounter += 1;
    if (rateLimitCleanupCounter % 500 === 0) {
      void pool.query(`DELETE FROM public.api_rate_limits WHERE expires_at < NOW() - INTERVAL '1 day'`).catch((err) => {
        console.warn('Rate-limit cleanup warning:', (err as Error)?.message || err);
      });
    }
    return true;
  } catch (error) {
    console.error('Central IP rate-limit check failed:', (error as Error)?.message || error);
    res.setHeader('Retry-After', '30');
    res.status(503).json({ error: 'تعذر التحقق من حدود الطلبات؛ أوقف الخادم الطلب مؤقتاً حفاظاً على الأمان', code: 'RATE_LIMIT_UNAVAILABLE' });
    return false;
  }
}

function verifyMetaWebhookSignature(req: Request, res: Response): boolean {
  const secret = String(process.env['META_APP_SECRET'] || '');
  if (!secret) {
    res.status(503).json({ error: 'META_APP_SECRET غير مضبوط؛ تم إيقاف استقبال Webhook حفاظاً على الأمان' });
    return false;
  }
  const signature = String(req.headers['x-hub-signature-256'] || '');
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!rawBody || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    res.status(403).json({ error: 'توقيع Meta Webhook مفقود أو غير صالح' });
    return false;
  }
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  const supplied = Buffer.from(signature.slice(7), 'hex');
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    res.status(403).json({ error: 'توقيع Meta Webhook غير صحيح' });
    return false;
  }
  return true;
}

function verifyTelegramWebhookSecret(req: Request, res: Response): boolean {
  const secret = String(process.env['TELEGRAM_WEBHOOK_SECRET'] || '');
  if (!secret) {
    res.status(503).json({ error: 'TELEGRAM_WEBHOOK_SECRET غير مضبوط؛ تم إيقاف استقبال Webhook حفاظاً على الأمان' });
    return false;
  }
  const supplied = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(secret);
  if (!supplied || suppliedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(suppliedBuf, expectedBuf)) {
    res.status(403).json({ error: 'رمز Telegram Webhook غير صحيح' });
    return false;
  }
  return true;
}

function hasValidImageSignature(buffer: Buffer, format: 'webp' | 'jpeg' | 'png'): boolean {
  if (format === 'png') {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (format === 'jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
}

function sanitizeSafeExternalUrl(raw: unknown): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return '';
  }
  return '';
}

function phoneVariantsList(raw: string): string[] {
  const cleaned = String(raw || '').trim();
  const norm = normalizeYemenPhone(cleaned);
  const digits = cleaned.replace(/\D/g, '');
  const set = new Set<string>();
  if (cleaned) set.add(cleaned);
  if (digits) set.add(digits);
  if (norm) {
    set.add(norm);
    const local = norm.startsWith('967') ? norm.slice(3) : norm;
    set.add(local);
    set.add(`0${local}`);
    set.add(`+967${local}`);
    set.add(`00967${local}`);
  }
  return Array.from(set).filter(Boolean);
}

const routesColsCache = new Map<string, { cols: Set<string>; expiresAt: number }>();

async function getRoutesTableCols(tableName: string, skipCache = false): Promise<Set<string>> {
  const now = Date.now();
  const cached = !skipCache ? routesColsCache.get(tableName) : undefined;
  if (cached && cached.expiresAt > now) {
    return cached.cols;
  }
  const res = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
    [tableName],
  );
  const cols = new Set<string>(res.rows.map((r: { column_name: string }) => r.column_name));
  routesColsCache.set(tableName, { cols, expiresAt: now + 60_000 });
  return cols;
}

async function routesTableExists(tableName: string): Promise<boolean> {
  const res = await pool.query(`SELECT to_regclass($1) AS tbl`, [`public.${tableName}`]);
  return Boolean(res.rows?.[0]?.tbl);
}

function normalizeStoreRowSafe(r: Record<string, unknown>): typeof stores.$inferSelect {
  const id = Number(r.id);
  const fallbackCode = `STR-${String(id).padStart(3, '0')}`;
  return {
    id,
    storeCode: r.store_code ? String(r.store_code) : fallbackCode,
    slug: r.slug ? String(r.slug) : fallbackCode.toLowerCase(),
    storeType: r.store_type ? String(r.store_type) : 'restaurant',
    name: String(r.name || ''),
    description: r.description ? String(r.description) : '',
    logoUrl: r.logo_url ? String(r.logo_url) : '',
    coverUrl: r.cover_url ? String(r.cover_url) : '',
    ownerPhone: r.owner_phone ? String(r.owner_phone) : '',
    phone: r.phone ? String(r.phone) : '',
    whatsapp: r.whatsapp ? String(r.whatsapp) : '',
    address: r.address ? String(r.address) : '',
    locationUrl: r.location_url ? String(r.location_url) : '',
    deliveryFee:
      r.delivery_fee !== null && r.delivery_fee !== undefined ? String(r.delivery_fee) : '0',
    minOrder: r.min_order !== null && r.min_order !== undefined ? String(r.min_order) : '0',
    deliveryTimeText: r.delivery_time_text ? String(r.delivery_time_text) : '30 دقيقة',
    isOpen: r.is_open !== undefined && r.is_open !== null ? Boolean(r.is_open) : true,
    emergencyLocked:
      r.emergency_locked !== undefined && r.emergency_locked !== null
        ? Boolean(r.emergency_locked)
        : false,
    openingTime: r.opening_time ? String(r.opening_time) : '08:00 صباحاً',
    closingTime: r.closing_time ? String(r.closing_time) : '11:30 مساءً',
    walletEnabled:
      r.wallet_enabled !== undefined && r.wallet_enabled !== null ? Boolean(r.wallet_enabled) : true,
    walletType: r.wallet_type ? String(r.wallet_type) : '',
    walletNumber: r.wallet_number ? String(r.wallet_number) : '',
    walletNumbersJson:
      r.wallet_numbers_json && typeof r.wallet_numbers_json === 'object'
        ? (r.wallet_numbers_json as Record<string, string>)
        : {},
    notifyTelegramChatId: r.notify_telegram_chat_id ? String(r.notify_telegram_chat_id) : '',
    notifyWhatsappPhone: r.notify_whatsapp_phone ? String(r.notify_whatsapp_phone) : '',
    notifySmsPhone: r.notify_sms_phone ? String(r.notify_sms_phone) : '',
    notifyCallEnabled: Boolean(r.notify_call_enabled),
    ratingAvg: r.rating_avg !== null && r.rating_avg !== undefined ? String(r.rating_avg) : '5.00',
    ratingCount: r.rating_count !== null && r.rating_count !== undefined ? Number(r.rating_count) : 0,
    status: r.status ? String(r.status) : 'active',
    ownerUid: r.owner_uid ? String(r.owner_uid) : '',
    ownerEmail: r.owner_email ? String(r.owner_email) : '',
    testMode: r.test_mode !== undefined && r.test_mode !== null ? Boolean(r.test_mode) : true,
    botEnabled: r.bot_enabled !== undefined && r.bot_enabled !== null ? Boolean(r.bot_enabled) : true,
    appEnabled: r.app_enabled !== undefined && r.app_enabled !== null ? Boolean(r.app_enabled) : true,
    createdAt: r.created_at ? new Date(String(r.created_at)) : new Date(),
  };
}

async function loadStoresSafe(onlyActive = false): Promise<Array<typeof stores.$inferSelect>> {
  const cols = await getRoutesTableCols('stores');
  if (!cols.has('id') || !cols.has('name')) return [];
  const selectCols = Array.from(cols);
  const whereClause = onlyActive && cols.has('status') ? `WHERE status = 'active'` : '';
  try {
    const res = await pool.query(`SELECT ${selectCols.join(', ')} FROM public.stores ${whereClause} ORDER BY id ASC`);
    return res.rows.map((r: Record<string, unknown>) => normalizeStoreRowSafe(r));
  } catch (err) {
    routesColsCache.delete('stores');
    const freshCols = await getRoutesTableCols('stores', true);
    if (!freshCols.has('id') || !freshCols.has('name')) throw err;
    const freshSelect = Array.from(freshCols);
    const freshWhere = onlyActive && freshCols.has('status') ? `WHERE status = 'active'` : '';
    const res = await pool.query(`SELECT ${freshSelect.join(', ')} FROM public.stores ${freshWhere} ORDER BY id ASC`);
    return res.rows.map((r: Record<string, unknown>) => normalizeStoreRowSafe(r));
  }
}

type SafeAdminOwnerRow = {
  id: number;
  name: string;
  phone: string;
  email: string;
  username: string;
  role: string;
  approvalStatus: string;
  storeId: number | null;
  isActive: boolean;
  createdAt: Date;
};

type SafeAdminOrderRow = {
  id: number;
  storeId: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  items: unknown[];
  subtotal: string;
  deliveryFee: string;
  discount: string;
  total: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  walletType: string;
  paymentReference: string;
  paymentReceiptUrl: string;
  createdAt: Date;
};

let lastSupaReconcileAt = 0;

async function reconcileSupabaseMerchantsIntoPg(): Promise<void> {
  // Throttle slightly to avoid hammering Supabase on 5s polling, but always run promptly when stale
  const now = Date.now();
  if (now - lastSupaReconcileAt < 4_000) return;
  lastSupaReconcileAt = now;
  try {
    await ensureMerchantAccountsTableStandalone();
    const hasMerchantTable = await routesTableExists('merchant_accounts');
    if (!hasMerchantTable) return;
    const cols = await getRoutesTableCols('merchant_accounts');
    if (!cols.has('phone') || !cols.has('id')) return;

    const supaRows = await listSupabaseMerchants();
    if (!supaRows.length) return;

    const existingRes = await pool.query<{ id: number; phone: string | null; username: string | null }>(
      `SELECT id${cols.has('phone') ? ', phone' : ", '' AS phone"}${cols.has('username') ? ', username' : ", '' AS username"} FROM public.merchant_accounts`,
    );
    const knownPhones = new Set<string>();
    for (const r of existingRes.rows) {
      for (const v of phoneVariantsList(String(r.phone || ''))) knownPhones.add(v);
      for (const v of phoneVariantsList(String(r.username || ''))) knownPhones.add(v);
    }

    for (const sm of supaRows) {
      if (!sm.phone) continue;
      const smRole = String(sm.role || '').toLowerCase();
      if (smRole !== 'owner') continue;
      const normPhone = normalizeYemenPhone(sm.phone);
      if (!normPhone) continue;
      const variants = phoneVariantsList(normPhone);
      if (variants.some((v) => knownPhones.has(v))) continue;

      // Insert missing merchant from Supabase into PostgreSQL so single DB stays authoritative (zero deletion)
      const insertCols: string[] = [];
      const insertVals: unknown[] = [];
      const addField = (col: string, val: unknown) => {
        if (cols.has(col)) {
          insertCols.push(col);
          insertVals.push(val);
        }
      };
      addField('name', String(sm.name || `تاجر ${normPhone.slice(-4)}`).trim());
      addField('phone', normPhone);
      addField('username', normPhone);
      addField('email', '');
      addField('role', 'owner');
      addField('approval_status', sm.approval_status || 'pending');
      addField('store_id', null);
      addField('password_hash', '');
      addField('must_change_password', false);
      addField('two_factor_enabled', true);
      addField('is_active', sm.is_active !== false);
      if (insertCols.length === 0) continue;

      const placeholders = insertCols.map((_, i) => `$${i + 1}`).join(', ');
      await pool.query(
        `INSERT INTO public.merchant_accounts (${insertCols.join(', ')}) VALUES (${placeholders})`,
        insertVals,
      ).catch(() => {});
      for (const v of variants) knownPhones.add(v);
    }
  } catch {
    // Non-fatal reconciliation
  }
}

async function loadOwnersSafe(): Promise<SafeAdminOwnerRow[]> {
  let tableName = 'merchant_accounts';
  if (!(await routesTableExists('merchant_accounts'))) {
    await ensureMerchantAccountsTableStandalone();
  }
  if (!(await routesTableExists('merchant_accounts'))) {
    if (await routesTableExists('users')) {
      tableName = 'users';
    } else {
      return [];
    }
  }
  const cols = await getRoutesTableCols(tableName, false);
  if (!cols.has('id')) return [];
  const selectCols = Array.from(cols);
  const roleFilter = cols.has('role')
    ? `WHERE LOWER(TRIM(COALESCE(NULLIF(TRIM(role), ''), 'owner'))) = 'owner'`
    : '';
  const orderCol = cols.has('created_at') ? 'created_at DESC, id DESC' : 'id DESC';
  const res = await pool.query(
    `SELECT ${selectCols.join(', ')} FROM public.${tableName} ${roleFilter} ORDER BY ${orderCol}`,
  );
  return res.rows.map((r: Record<string, unknown>) => ({
    id: Number(r.id),
    name: String(r.name || 'تاجر'),
    phone: String(r.phone || ''),
    email: String(r.email || ''),
    username: String(r.username || r.phone || ''),
    role: String(r.role || 'owner').trim() || 'owner',
    approvalStatus: String(r.approval_status || r.status || 'pending').trim().toLowerCase() || 'pending',
    storeId: r.store_id !== null && r.store_id !== undefined ? Number(r.store_id) : null,
    isActive: r.is_active !== undefined && r.is_active !== null ? Boolean(r.is_active) : true,
    createdAt: r.created_at ? new Date(String(r.created_at)) : new Date(),
  }));
}

async function loadOrdersSafe(): Promise<SafeAdminOrderRow[]> {
  if (!(await routesTableExists('orders'))) return [];
  const cols = await getRoutesTableCols('orders', false);
  if (!cols.has('id')) return [];
  const selectCols = Array.from(cols);
  const orderCol = cols.has('created_at') ? 'created_at DESC, id DESC' : 'id DESC';
  const res = await pool.query(
    `SELECT ${selectCols.join(', ')} FROM public.orders ORDER BY ${orderCol}`,
  );
  return res.rows.map((r: Record<string, unknown>) => {
    let parsedItems: unknown[] = [];
    if (Array.isArray(r.items)) parsedItems = r.items;
    else if (typeof r.items === 'string') {
      try {
        const p = JSON.parse(r.items);
        if (Array.isArray(p)) parsedItems = p;
      } catch {
        parsedItems = [];
      }
    }
    return {
      id: Number(r.id),
      storeId: Number(r.store_id || 0),
      orderNumber: r.order_number ? String(r.order_number) : `#${Number(r.id)}`,
      customerName: String(r.customer_name || ''),
      customerPhone: String(r.customer_phone || ''),
      customerAddress: String(r.customer_address || ''),
      items: parsedItems,
      subtotal: r.subtotal !== null && r.subtotal !== undefined ? String(r.subtotal) : String(r.total || '0'),
      deliveryFee: r.delivery_fee !== null && r.delivery_fee !== undefined ? String(r.delivery_fee) : '0',
      discount: r.discount !== null && r.discount !== undefined ? String(r.discount) : '0',
      total: r.total !== null && r.total !== undefined ? String(r.total) : '0',
      status: String(r.status || 'received'),
      paymentMethod: String(r.payment_method || 'cod'),
      paymentStatus: String(r.payment_status || 'pending'),
      walletType: String(r.wallet_type || ''),
      paymentReference: String(r.payment_reference || ''),
      paymentReceiptUrl: String(r.payment_receipt_url || ''),
      createdAt: r.created_at ? new Date(String(r.created_at)) : new Date(),
    };
  });
}

async function loadProductsCountByStoreSafe(): Promise<{ byStore: Map<number, number>; total: number }> {
  const byStore = new Map<number, number>();
  if (!(await routesTableExists('products'))) return { byStore, total: 0 };
  const cols = await getRoutesTableCols('products', false);
  if (!cols.has('store_id')) {
    const cntRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.products`);
    return { byStore, total: Number(cntRes.rows?.[0]?.cnt || 0) };
  }
  const rows = await pool.query<{ store_id: number; cnt: number }>(
    `SELECT store_id, COUNT(*)::int AS cnt FROM public.products GROUP BY store_id`,
  );
  let total = 0;
  for (const r of rows.rows) {
    const cnt = Number(r.cnt || 0);
    byStore.set(Number(r.store_id), cnt);
    total += cnt;
  }
  return { byStore, total };
}

async function loadCategoriesCountSafe(): Promise<number> {
  if (!(await routesTableExists('categories'))) return 0;
  const cntRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.categories`);
  return Number(cntRes.rows?.[0]?.cnt || 0);
}

async function loadActiveBotsByStoreSafe(): Promise<Map<number, number>> {
  const byStore = new Map<number, number>();
  if (!(await routesTableExists('bot_channels'))) return byStore;
  const cols = await getRoutesTableCols('bot_channels', false);
  if (!cols.has('store_id')) return byStore;
  const conds: string[] = [];
  if (cols.has('is_active')) conds.push('is_active = true');
  if (cols.has('is_bot_on')) conds.push('is_bot_on = true');
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const rows = await pool.query<{ store_id: number; cnt: number }>(
    `SELECT store_id, COUNT(*)::int AS cnt FROM public.bot_channels ${where} GROUP BY store_id`,
  );
  for (const r of rows.rows) {
    byStore.set(Number(r.store_id), Number(r.cnt || 0));
  }
  return byStore;
}

async function findSingleStore(identifier: string) {
  let raw = identifier.trim();
  try {
    raw = decodeURIComponent(raw).trim();
  } catch {
    // keep raw
  }
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const upper = raw.toUpperCase();
  const spacedName = raw.replace(/-/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const normPhone = normalizeYemenPhone(raw);

  const allStores = await loadStoresSafe(false);
  const matched = allStores.find((s) => {
    if (/^\d+$/.test(raw) && s.id === Number(raw)) return true;
    if (s.slug && s.slug.toLowerCase() === lower) return true;
    if (s.storeCode && s.storeCode.toUpperCase() === upper) return true;
    const sName = s.name.trim().toLowerCase();
    if (sName === lower || sName === spacedName) return true;
    if (s.whatsapp === raw || s.phone === raw || s.ownerPhone === raw) return true;
    if (normPhone) {
      if (
        normalizeYemenPhone(s.whatsapp) === normPhone ||
        normalizeYemenPhone(s.phone) === normPhone ||
        normalizeYemenPhone(s.ownerPhone) === normPhone
      ) {
        return true;
      }
    }
    return false;
  });

  // Public-facing lookups never resolve a paused or not-yet-approved store.
  return matched && matched.status === 'active' ? matched : null;
}

async function ensureMerchantStoreAccess(req: AuthRequest, storeId: number): Promise<{
  allowed: boolean; isSuperAdmin: boolean; isOwner: boolean; actor: string;
}> {
  if (!req.dbUser) return { allowed: false, isSuperAdmin: false, isOwner: false, actor: 'anonymous' };
  if (req.merchantSession) {
    if (req.merchantSession.role === 'super_admin') return { allowed: true, isSuperAdmin: true, isOwner: true, actor: req.merchantSession.username };
    if (req.merchantSession.role === 'owner' && req.merchantSession.storeId === storeId && req.merchantSession.approvalStatus === 'approved') {
      return { allowed: true, isSuperAdmin: false, isOwner: true, actor: req.merchantSession.username };
    }
    return { allowed: false, isSuperAdmin: false, isOwner: false, actor: req.merchantSession.username };
  }
  if (req.dbUser.role === 'admin') return { allowed: true, isSuperAdmin: true, isOwner: true, actor: req.dbUser.email };
  const email = req.dbUser.email.toLowerCase();
  const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
  if (!store) return { allowed: false, isSuperAdmin: false, isOwner: false, actor: email };
  if (store.ownerEmail.toLowerCase() === email || store.ownerUid === req.dbUser.uid) return { allowed: true, isSuperAdmin: false, isOwner: true, actor: email };
  const [ownerLink] = await db.select().from(storeAdmins).where(and(eq(storeAdmins.storeId, storeId), eq(storeAdmins.email, email), eq(storeAdmins.role, 'owner'))).limit(1);
  return { allowed: Boolean(ownerLink), isSuperAdmin: false, isOwner: Boolean(ownerLink), actor: email };
}

function roleLabelAr(role: string): string {
  if (role === 'super_admin') return 'الأدمن الرئيسي';
  if (role === 'owner') return 'صاحب المتجر';
  return 'التاجر';
}

function orderStatusLabelAr(status: string): string {
  const map: Record<string, string> = {
    received: 'جديد',
    accepted: 'تم القبول',
    preparing: 'قيد التجهيز',
    on_the_way: 'في الطريق',
    delivered: 'تم التوصيل',
    rejected: 'ملغي',
  };
  return map[status] || status;
}

async function syncAuditToMerchantWhatsApp(params: {
  storeId: number;
  actorIdentifier: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | number;
  details: string;
  skipAudit?: boolean;
}): Promise<{ whatsappStatus: string; targetPhone: string }> {
  if (!params.skipAudit) {
    await logAudit({
      storeId: params.storeId,
      actorIdentifier: params.actorIdentifier,
      actorRole: params.actorRole,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      details: params.details,
    });
  }

  try {
    const [store] = await db.select().from(stores).where(eq(stores.id, params.storeId)).limit(1);
    if (!store) return { whatsappStatus: 'no_store', targetPhone: '' };

    const targetPhone =
      normalizeYemenPhone(store.whatsapp) ||
      normalizeYemenPhone(store.notifyWhatsappPhone) ||
      normalizeYemenPhone(store.ownerPhone) ||
      normalizeYemenPhone(store.phone);

    const whenText = formatYemenDateTime(new Date());

    const waText = [
      `🔄 تحديث تلقائي — متجر ${store.name}`,
      `• ايش عدّل: ${params.details}`,
      `• مين عدّل: ${params.actorIdentifier} (${roleLabelAr(params.actorRole)})`,
      `• متى: ${whenText}`,
    ].join('\n');

    let waStatus = 'no_phone';
    if (targetPhone) {
      const waResult = await sendWhatsAppViaUltraMsg(targetPhone, waText);
      waStatus = waResult.status;
    }

    await db.insert(notifications).values({
      storeId: store.id,
      recipientType: 'merchant',
      channel: 'whatsapp',
      title: `تحديث تلقائي لواتساب التاجر (${waStatus === 'sent' ? 'تم الإرسال' : 'جاهز للمزامنة'})`,
      body: waText,
      status: waStatus === 'sent' ? 'sent' : 'test_mode',
    });

    return { whatsappStatus: waStatus, targetPhone: targetPhone || '' };
  } catch (err) {
    console.error('Merchant WhatsApp auto-sync error:', err);
    return { whatsappStatus: 'failed', targetPhone: '' };
  }
}

export function registerRoutes(app: Express): void {
  app.use('/api', async (_req, _res, next) => {
    try {
      await ensureSeeded();
    } catch (err) {
      console.error('Lazy seed error:', err);
    }
    next();
  });

  // ---------------------------------------------------------------------------
  // 1. Auth: 2-Step Passwordless WhatsApp 6-Digit OTP + Super Admin Support
  // ---------------------------------------------------------------------------
  const safeAuthError = (error: unknown, fallback: string): string => {
    const msg = error instanceof Error ? error.message.trim() : '';
    if (!msg) return fallback;
    return msg.slice(0, 400);
  };

  app.get('/api/auth/supabase-status', (_req: Request, res: Response) => {
    res.json(getSupabaseConfigStatus());
  });

  app.get('/api/admin/supabase/schema', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    const info = await inspectSupabaseSchema();
    res.status(info.ok ? 200 : 500).json(info);
  });

  // Upsert-only full mirror from PostgreSQL into the 8 Supabase bigint tables (never deletes any existing data)
  app.post('/api/admin/supabase/sync-all', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const results: Record<string, { total: number; synced: number; errors: string[] }> = {
        merchant_accounts: { total: 0, synced: 0, errors: [] },
        stores: { total: 0, synced: 0, errors: [] },
        categories: { total: 0, synced: 0, errors: [] },
        products: { total: 0, synced: 0, errors: [] },
        orders: { total: 0, synced: 0, errors: [] },
      };

      const allMerchants = await db.select().from(merchantAccounts);
      const allStores = await db.select().from(stores);
      const allCats = await db.select().from(categories);
      const allProds = await db.select().from(products);
      const allOrders = await db.select().from(orders);
      const allOrderItems = await db.select().from(orderItems);

      // 1) Merchant accounts first (store_id null to satisfy FK cycle before stores exist)
      const supaMerchantIdByLocalId = new Map<number, number>();
      results.merchant_accounts.total = allMerchants.length;
      for (const m of allMerchants) {
        const r = await syncMerchantAccountToSupabase({
          id: m.id,
          storeId: null,
          role: m.role,
          name: m.name,
          phone: m.phone,
          approvalStatus: m.approvalStatus,
          failedAttempts: m.failedAttempts,
          lockedUntil: m.lockedUntil,
          isActive: m.isActive,
          createdAt: m.createdAt,
        });
        if (r.ok) {
          results.merchant_accounts.synced++;
          if (r.id) supaMerchantIdByLocalId.set(m.id, r.id);
        } else if (r.error) {
          results.merchant_accounts.errors.push(`#${m.id}: ${r.error}`);
        }
      }

      // 2) Stores (use resolved real Supabase owner_account_id)
      results.stores.total = allStores.length;
      for (const s of allStores) {
        const owner = allMerchants.find((m) => m.storeId === s.id && m.role === 'owner');
        const resolvedOwnerId = owner ? (supaMerchantIdByLocalId.get(owner.id) ?? owner.id) : null;
        const r = await syncStoreToSupabase({
          id: s.id,
          ownerAccountId: resolvedOwnerId,
          storeCode: s.storeCode,
          storeType: s.storeType,
          name: s.name,
          whatsapp: s.whatsapp || s.ownerPhone || s.phone,
          emergencyLocked: s.emergencyLocked,
          status: s.status,
          createdAt: s.createdAt,
        });
        if (r.ok) results.stores.synced++;
        else if (r.error) results.stores.errors.push(`#${s.id}: ${r.error}`);
      }

      // 3) Update merchant_accounts.store_id links now that stores exist in Supabase
      for (const m of allMerchants) {
        if (!m.storeId) continue;
        const linkResult = await syncMerchantAccountToSupabase({
          id: m.id,
          storeId: m.storeId,
          role: m.role,
          name: m.name,
          phone: m.phone,
          approvalStatus: m.approvalStatus,
          failedAttempts: m.failedAttempts,
          lockedUntil: m.lockedUntil,
          isActive: m.isActive,
          createdAt: m.createdAt,
        });
        if (!linkResult.ok && linkResult.error) {
          results.merchant_accounts.errors.push(`#${m.id} store link: ${linkResult.error}`);
        }
      }

      // 4) Categories
      results.categories.total = allCats.length;
      for (const c of allCats) {
        const r = await syncCategoryToSupabase({
          id: c.id,
          storeId: c.storeId,
          name: c.name,
          emoji: c.emoji,
          sortOrder: c.sortOrder,
        });
        if (r.ok) results.categories.synced++;
        else if (r.error) results.categories.errors.push(`#${c.id}: ${r.error}`);
      }

      // 5) Products
      results.products.total = allProds.length;
      for (const p of allProds) {
        const r = await syncProductToSupabase({
          id: p.id,
          storeId: p.storeId,
          categoryId: p.categoryId,
          name: p.name,
          description: p.description,
          price: p.price,
          oldPrice: p.oldPrice,
          imageUrl: p.imageUrl,
          isActive: p.isActive,
          isFeatured: p.isFeatured,
          createdAt: p.createdAt,
        });
        if (r.ok) results.products.synced++;
        else if (r.error) results.products.errors.push(`#${p.id}: ${r.error}`);
      }

      // 6) Orders + order_items
      results.orders.total = allOrders.length;
      for (const o of allOrders) {
        const oItems = allOrderItems
          .filter((it) => it.orderId === o.id)
          .map((it) => ({
            id: it.id,
            productId: it.productId,
            productName: it.productName,
            quantity: it.quantity,
            price: it.priceAtPurchase,
          }));
        const r = await syncOrderToSupabase(
          {
            id: o.id,
            storeId: o.storeId,
            customerName: o.customerName,
            customerPhone: o.customerPhone,
            customerAddress: o.customerAddress,
            items: o.items,
            deliveryFee: o.deliveryFee,
            total: o.total,
            status: o.status,
            paymentMethod: o.paymentMethod,
            createdAt: o.createdAt,
          },
          oItems,
        );
        if (r.ok) results.orders.synced++;
        else if (r.error) results.orders.errors.push(`#${o.id}: ${r.error}`);
      }

      const errorCount = Object.values(results).reduce((sum, group) => sum + group.errors.length, 0);
      const hasErrors = errorCount > 0;
      res.status(200).json({
        ok: !hasErrors,
        partial: hasErrors,
        errorCount,
        results,
        message: hasErrors
          ? `اكتملت محاولة المزامنة مع وجود ${errorCount} أخطاء؛ راجع تفاصيل الجداول قبل اعتبار النسخة متزامنة.`
          : 'اكتملت مزامنة الجداول المحددة مع Supabase بنجاح.',
      });
    } catch (err) {
      res.status(500).json({ error: formatPgSaveError(err, 'خطأ في مزامنة Supabase') });
    }
  });

  app.post('/api/auth/request-otp', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-otp', 5, 15 * 60 * 1000, 'تجاوزت عدد طلبات رمز التحقق المسموح به من هذا الاتصال'))) return;
    try {
      const b = req.body as {
        phone?: string;
        name?: string;
        storeName?: string;
        storeType?: string;
        isRegistration?: boolean;
      };
      const rawPhone = String(b.phone || '').trim();
      const digitsOnly = rawPhone.replace(/\D/g, '');
      if (!rawPhone || (!normalizeYemenPhone(rawPhone) && (digitsOnly.length < 6 || digitsOnly.length > 15))) {
        res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح' });
        return;
      }
      const result = await requestMerchantWhatsAppOtp(rawPhone, {
        name: b.name,
        storeName: b.storeName,
        storeType: b.storeType,
        isRegistration: Boolean(b.isRegistration),
      });
      res.json({ ...result, message: 'تم الحفظ بنجاح' });
    } catch (error) {
      res.status(400).json({
        error: safeAuthError(error, 'يرجى المحاولة مرة أخرى بعد لحظة'),
      });
    }
  });

  app.post('/api/auth/request-code', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-otp', 5, 15 * 60 * 1000, 'تجاوزت عدد طلبات رمز التحقق المسموح به من هذا الاتصال'))) return;
    try {
      const b = req.body as {
        phone?: string;
        name?: string;
        storeName?: string;
        storeType?: string;
        isRegistration?: boolean;
      };
      const rawPhone = String(b.phone || '').trim();
      if (!rawPhone) {
        res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح' });
        return;
      }
      const result = await requestMerchantWhatsAppOtp(rawPhone, {
        name: b.name,
        storeName: b.storeName,
        storeType: b.storeType,
        isRegistration: Boolean(b.isRegistration),
      });
      res.json({ ...result, message: 'تم الحفظ بنجاح' });
    } catch (error) {
      res.status(400).json({
        error: safeAuthError(error, 'يرجى المحاولة مرة أخرى بعد لحظة'),
      });
    }
  });

  app.post('/api/auth/open-register', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-otp', 5, 15 * 60 * 1000, 'تجاوزت عدد طلبات التسجيل والتحقق المسموح به'))) return;
    try {
      const b = req.body as {
        name?: string;
        phone?: string;
        storeName?: string;
        storeType?: string;
      };
      if (!b.phone?.trim() || !normalizeYemenPhone(b.phone)) {
        res.status(400).json({ error: INVALID_YEMEN_PHONE_MSG });
        return;
      }
      const result = await requestMerchantWhatsAppOtp(b.phone, {
        name: b.name,
        storeName: b.storeName,
        storeType: b.storeType,
        isRegistration: true,
      });
      res.json({ ...result, message: 'تم الحفظ بنجاح' });
    } catch (error) {
      res.status(400).json({
        error: safeAuthError(error, 'فشل إتمام التسجيل الآن، يرجى المحاولة مرة أخرى'),
      });
    }
  });

  app.post('/api/auth/verify-otp', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-verify', 10, 15 * 60 * 1000, 'تجاوزت محاولات التحقق المسموح بها، حاول لاحقاً'))) return;
    try {
      const b = req.body as {
        phone?: string;
        challengeId?: number | null;
        accountId?: number | null;
        code?: string;
      };
      if ((!b.phone?.trim() && !b.accountId) || !b.code?.trim()) {
        res.status(400).json({ error: 'يرجى إدخال رقم الهاتف والكود المكون من 6 أرقام' });
        return;
      }
      const session = await verifyMerchantWhatsAppOtp({
        phone: b.phone ? String(b.phone) : null,
        challengeId: b.challengeId ? Number(b.challengeId) : null,
        accountId: b.accountId ? Number(b.accountId) : null,
        code: String(b.code),
      });

      const maskLast3 = (raw?: string | null) => {
        const digits = String(raw || '').replace(/\D/g, '');
        return digits ? `***${digits.slice(-3)}` : '***';
      };

      let assignedStores: Array<typeof stores.$inferSelect> = [];
      if (session.account.role === 'super_admin') {
        assignedStores = await loadStoresSafe(false).catch(() => []);
      } else if (session.account.storeId) {
        const allSafeStores = await loadStoresSafe(false).catch(() => []);
        const ownRows = allSafeStores.filter((st) => st.id === session.account.storeId);
        assignedStores = ownRows.map((st) => ({
          ...st,
          ownerPhone: maskLast3(st.ownerPhone),
          phone: maskLast3(st.phone),
          whatsapp: maskLast3(st.whatsapp),
          notifyWhatsappPhone: maskLast3(st.notifyWhatsappPhone),
          notifySmsPhone: maskLast3(st.notifySmsPhone),
        }));
      }

      res.json({
        ...session,
        account:
          session.account.role === 'super_admin'
            ? session.account
            : {
                ...session.account,
                phone: maskLast3(session.account.phone),
                username: maskLast3(session.account.username),
              },
        assignedStores,
      });
    } catch (error) {
      res.status(401).json({
        error: safeAuthError(error, 'الكود غلط، حاول مرة ثانية'),
      });
    }
  });

  app.post('/api/auth/register-merchant', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-register', 5, 15 * 60 * 1000, 'تجاوزت محاولات التسجيل المسموح بها'))) return;
    try {
      const b = req.body as { name?: string; contact?: string; password?: string };
      const account = await registerSelfMerchant({
        name: String(b.name || ''),
        contact: String(b.contact || ''),
        password: String(b.password || ''),
      });
      res.status(201).json({
        ok: true,
        account,
        message: 'تم تسجيل حسابك بنجاح — بانتظار موافقة الأدمن الرئيسي',
      });
    } catch (error) {
      res.status(400).json({
        error: safeAuthError(error, 'تعذر تسجيل الحساب الآن، يرجى المحاولة مرة أخرى'),
      });
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-login', 10, 15 * 60 * 1000, 'تجاوزت محاولات تسجيل الدخول المسموح بها، حاول لاحقاً'))) return;
    try {
      const b = req.body as {
        identifier?: string;
        password?: string;
      };
      if (!b.identifier?.trim()) {
        res.status(400).json({ error: 'يرجى إدخال رقم الجوال أو الإيميل' });
        return;
      }
      const result = await initiateAccountLogin({
        identifier: b.identifier,
        password: String(b.password || ''),
      });
      res.json(result);
    } catch (error) {
      res.status(401).json({
        error: safeAuthError(error, 'بيانات الدخول غير صحيحة'),
      });
    }
  });

  app.post('/api/auth/verify-2fa', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-verify', 10, 15 * 60 * 1000, 'تجاوزت محاولات التحقق المسموح بها، حاول لاحقاً'))) return;
    try {
      const b = req.body as { challengeId?: number; accountId?: number; code?: string };
      if (!b.challengeId || !b.accountId || !b.code?.trim()) {
        res.status(400).json({ error: 'يرجى إدخال رمز التحقق الثنائي' });
        return;
      }

      const session = await verifyTwoFactorAndCreateSession({
        challengeId: Number(b.challengeId),
        accountId: Number(b.accountId),
        code: String(b.code),
      });

      let assignedStores: Array<typeof stores.$inferSelect> = [];
      if (session.account.role === 'super_admin') {
        assignedStores = await db.select().from(stores).orderBy(stores.id);
      } else if (session.account.storeId) {
        assignedStores = await db
          .select()
          .from(stores)
          .where(eq(stores.id, session.account.storeId));
      }

      res.json({
        token: session.token,
        account: session.account,
        assignedStores,
      });
    } catch (error) {
      res.status(401).json({
        error: safeAuthError(error, 'رمز التحقق غير صحيح'),
      });
    }
  });

  app.get('/api/auth/super-admin/status', async (_req: Request, res: Response) => {
    try {
      const status = await getSuperAdminPasswordStatus();
      res.json(status);
    } catch {
      res.status(500).json({ hasPassword: true });
    }
  });

  app.post('/api/auth/super-admin/set-pattern', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'super-admin-bootstrap', 3, 15 * 60 * 1000, 'تجاوزت محاولات التهيئة المسموح بها؛ حاول لاحقاً'))) return;
    try {
      const b = req.body as { identifier?: string; patternPassword?: string; bootstrapSecret?: string };
      await setSuperAdminPatternFirstTime({
        identifier: String(b.identifier || ''),
        patternPassword: String(b.patternPassword || ''),
        bootstrapSecret: String(b.bootstrapSecret || ''),
      });
      res.json({ ok: true, message: 'تم تعيين كلمة سر النمط للأدمن الرئيسي بنجاح 🔐' });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'تعذر تعيين كلمة سر النمط',
      });
    }
  });

  app.post(
    '/api/auth/super-admin/update-pattern',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const b = req.body as { patternPassword?: string };
        const pass = String(b.patternPassword || '').trim();
        const isPattern = pass.startsWith('pattern:');
        const nodeCount = isPattern ? pass.slice('pattern:'.length).split('-').filter(Boolean).length : 0;
        if (isPattern ? nodeCount < 4 : pass.length < 6) {
          res.status(400).json({
            error: isPattern ? 'يرجى رسم نمط من 4 نقاط على الأقل' : 'كلمة المرور يجب أن تكون 6 أحرف على الأقل',
          });
          return;
        }
        const acc = await ensureFixedSuperAdminRecord();
        await db
          .update(merchantAccounts)
          .set({ passwordHash: hashPassword(pass), mustChangePassword: false })
          .where(eq(merchantAccounts.id, acc.id));

        const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
        await logAudit({
          actorIdentifier: actor,
          actorRole: 'super_admin',
          action: 'SUPER_ADMIN_PATTERN_UPDATED',
          targetType: 'merchant_account',
          targetId: acc.id,
          details: 'تحديث كلمة سر النمط المشفرة للأدمن الرئيسي من صفحة تعيين كلمة السر',
        });

        res.json({ ok: true, message: 'تم حفظ كلمة سر النمط بنجاح 🔐' });
      } catch {
        res.status(500).json({ error: 'تعذر تحديث كلمة سر النمط' });
      }
    },
  );

  app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      if (!req.merchantSession) {
        res.status(400).json({ error: 'تغيير كلمة المرور متاح لحسابات التاجر والإدارة' });
        return;
      }
      const b = req.body as { newPassword?: string };
      const nextPass = String(b.newPassword || '');
      if (nextPass.length < 6) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل' });
        return;
      }
      await db
        .update(merchantAccounts)
        .set({ passwordHash: hashPassword(nextPass), mustChangePassword: false })
        .where(eq(merchantAccounts.id, req.merchantSession.accountId));

      await logAudit({
        storeId: req.merchantSession.storeId,
        actorIdentifier: req.merchantSession.username,
        actorRole: req.merchantSession.role,
        action: 'PASSWORD_CHANGED',
        targetType: 'merchant_account',
        targetId: req.merchantSession.accountId,
        details: 'تم تحديث كلمة المرور وتشفيرها',
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'تعذر تغيير كلمة المرور' });
    }
  });

  app.get('/api/me', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const dbUser = req.dbUser!;
      let assignedStores: Array<typeof stores.$inferSelect> = [];
      let accountInfo: {
        id: number;
        role: string;
        approvalStatus: string;
        storeId: number | null;
        name: string;
        phone: string;
        email: string;
        username: string;
      } | null = null;

      const maskLast3 = (raw?: string | null) => {
        const digits = String(raw || '').replace(/\D/g, '');
        return digits ? `***${digits.slice(-3)}` : '***';
      };

      if (req.merchantSession) {
        const isSuper = req.merchantSession.role === 'super_admin';
        if (isSuper) {
          accountInfo = {
            // The database account ID is authoritative; it is not guaranteed to be 1.
            id: req.merchantSession.accountId,
            role: 'super_admin',
            approvalStatus: 'approved',
            storeId: null,
            name: STATIC_SUPER_ADMIN_ACCOUNT.name,
            phone: STATIC_SUPER_ADMIN_ACCOUNT.phone,
            email: STATIC_SUPER_ADMIN_ACCOUNT.email,
            username: STATIC_SUPER_ADMIN_ACCOUNT.username,
          };
          assignedStores = await loadStoresSafe(false).catch(() => []);
        } else {
          // Use introspected SQL matching requireAuth so missing optional columns never crash /api/me
          let accRow: SafeAdminOwnerRow | null = null;
          try {
            const owners = await loadOwnersSafe();
            accRow = owners.find((o) => o.id === req.merchantSession!.accountId) || null;
          } catch {
            accRow = null;
          }

          if (accRow) {
            accountInfo = {
              id: accRow.id,
              role: accRow.role,
              approvalStatus: accRow.approvalStatus,
              storeId: accRow.storeId,
              name: accRow.name,
              phone: maskLast3(accRow.phone),
              email: accRow.email,
              username: maskLast3(accRow.username),
            };
          } else {
            accountInfo = {
              id: req.merchantSession.accountId,
              role: req.merchantSession.role,
              approvalStatus: req.merchantSession.approvalStatus || 'pending',
              storeId: req.merchantSession.storeId,
              name: req.merchantSession.name || req.merchantSession.username,
              phone: maskLast3(req.merchantSession.username),
              email: '',
              username: maskLast3(req.merchantSession.username),
            };
          }

          const linkedStoreId = accRow?.storeId ?? req.merchantSession.storeId;
          if (linkedStoreId) {
            const allSafe = await loadStoresSafe(false).catch(() => []);
            const ownRows = allSafe.filter((st) => st.id === linkedStoreId);
            assignedStores = ownRows.map((st) => ({
              ...st,
              ownerPhone: maskLast3(st.ownerPhone),
              phone: maskLast3(st.phone),
              whatsapp: maskLast3(st.whatsapp),
              notifyWhatsappPhone: maskLast3(st.notifyWhatsappPhone),
              notifySmsPhone: maskLast3(st.notifySmsPhone),
            }));
          }
        }
      } else if (dbUser.role === 'admin') {
        assignedStores = await loadStoresSafe(false).catch(() => []);
        accountInfo = {
          id: dbUser.id,
          role: 'super_admin',
          approvalStatus: 'approved',
          storeId: null,
          name: dbUser.name,
          phone: '',
          email: dbUser.email,
          username: dbUser.email,
        };
      } else {
        const email = dbUser.email.toLowerCase();
        let storeIds = new Set<number>();
        try {
          if (await routesTableExists('store_admins')) {
            const adminLinks = await db
              .select({ storeId: storeAdmins.storeId })
              .from(storeAdmins)
              .where(and(eq(storeAdmins.email, email), eq(storeAdmins.role, 'owner')));
            storeIds = new Set(adminLinks.map((l) => l.storeId));
          }
        } catch {
          storeIds = new Set<number>();
        }
        const allStores = await loadStoresSafe(false).catch(() => []);
        assignedStores = allStores
          .filter(
            (s) =>
              storeIds.has(s.id) ||
              s.ownerEmail.toLowerCase() === email ||
              s.ownerUid === dbUser.uid,
          )
          .slice(0, 1);
      }

      res.json({
        user: dbUser,
        merchantSession: req.merchantSession || null,
        account: accountInfo,
        assignedStores,
      });
    } catch (error) {
      console.error('Error in /api/me:', error);
      // Never return 503/500 for a valid session — return clean 200 payload from verified session
      if (req.merchantSession) {
        res.json({
          user: req.dbUser || null,
          merchantSession: req.merchantSession,
          account: {
            id: req.merchantSession.accountId,
            role: req.merchantSession.role,
            approvalStatus: req.merchantSession.approvalStatus || 'pending',
            storeId: req.merchantSession.storeId,
            name: req.merchantSession.name || req.merchantSession.username,
            phone: '***',
            email: '',
            username: '***',
          },
          assignedStores: [],
        });
        return;
      }
      res.status(401).json({ error: 'يرجى تسجيل الدخول للمتابعة' });
    }
  });

  // Store creation is request-only: the platform developer must approve before any store row exists.
  app.post('/api/merchant/create-store', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      if (!req.merchantSession) {
        res.status(403).json({ error: 'يرجى تسجيل الدخول بحساب التاجر أولاً' });
        return;
      }
      const b = req.body as {
        name?: string; storeType?: string; phone?: string; whatsapp?: string;
        address?: string; description?: string; instagram?: string; facebook?: string;
        tiktok?: string; walletNumbersJson?: Record<string, string>;
      };
      const [account] = await db.select().from(merchantAccounts)
        .where(eq(merchantAccounts.id, req.merchantSession.accountId)).limit(1);
      if (!account || account.role !== 'owner' || !account.isActive || ['rejected', 'suspended'].includes(account.approvalStatus)) {
        res.status(403).json({ error: 'يجب اعتماد حساب التاجر أولاً قبل إرسال طلب المتجر' });
        return;
      }
      if (account.storeId) {
        res.status(409).json({ error: 'هذا الحساب مرتبط بمتجر بالفعل' });
        return;
      }
      const name = String(b.name || '').trim().slice(0, 120);
      const storeType = String(b.storeType || '').trim();
      const validType = STORE_TYPES.find((t) => t.key === storeType);
      const phone = normalizeYemenPhone(String(b.whatsapp || b.phone || '').trim());
      if (name.length < 2 || !validType || !phone) {
        res.status(400).json({ error: !phone ? INVALID_YEMEN_PHONE_MSG : 'يرجى إدخال اسم متجر صحيح واختيار نوع المتجر' });
        return;
      }
      const payload = {
        instagram: sanitizeSafeExternalUrl(b.instagram) || '',
        facebook: sanitizeSafeExternalUrl(b.facebook) || '',
        tiktok: sanitizeSafeExternalUrl(b.tiktok) || '',
      };
      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(741852967)`);
        await tx.execute(sql`SELECT id FROM merchant_accounts WHERE id = ${account.id} FOR UPDATE`);
        const [locked] = await tx.select().from(merchantAccounts).where(eq(merchantAccounts.id, account.id)).limit(1);
        if (!locked || locked.role !== 'owner' || !locked.isActive || ['rejected', 'suspended'].includes(locked.approvalStatus) || locked.storeId) {
          return { kind: 'denied' as const };
        }
        const [pending] = await tx.select().from(storeApplications)
          .where(and(eq(storeApplications.ownerAccountId, account.id), inArray(storeApplications.status, ['pending', 'awaiting_phone_verification']))).limit(1);
        if (pending) {
          if (pending.status === 'awaiting_phone_verification') {
            await tx.update(storeApplications).set({ status: 'pending' }).where(eq(storeApplications.id, pending.id));
          }
          return { kind: 'pending' as const, id: pending.id };
        }
        const [application] = await tx.insert(storeApplications).values({
          ownerAccountId: account.id,
          storeName: name,
          storeType,
          phone,
          address: String(b.address || '').trim().slice(0, 180),
          description: String(b.description || '').trim().slice(0, 500),
          socialLinksJson: payload,
          walletNumbersJson: b.walletNumbersJson && typeof b.walletNumbersJson === 'object' ? b.walletNumbersJson : {},
          status: 'pending',
        }).returning();
        return { kind: 'created' as const, id: application.id };
      });
      if (result.kind === 'denied') {
        res.status(409).json({ error: 'تعذر إرسال الطلب؛ تحقق من حالة الحساب أو ارتباطه بمتجر' });
        return;
      }
      await logAudit({ actorIdentifier: account.username, actorRole: 'owner', action: 'STORE_APPLICATION_SUBMITTED', targetType: 'store_application', targetId: result.id, details: `طلب إنشاء متجر: ${name}` }).catch(() => {});
      res.status(result.kind === 'pending' ? 200 : 201).json({
        applicationId: result.id,
        status: 'pending',
        message: 'تم إرسال طلب المتجر إلى المطوّر. لن يتم إنشاء المتجر أو تفعيله إلا بعد الموافقة.',
      });
    } catch (error) {
      console.error('Store application submit error:', error);
      res.status(500).json({ error: 'تعذر إرسال طلب المتجر حالياً' });
    }
  });

  app.get('/api/merchant/store-application/me', requireAuth, async (req: AuthRequest, res: Response) => {
    if (!req.merchantSession) { res.status(403).json({ error: 'غير مصرح' }); return; }
    try {
      const [application] = await db.select().from(storeApplications)
        .where(eq(storeApplications.ownerAccountId, req.merchantSession.accountId))
        .orderBy(desc(storeApplications.createdAt)).limit(1);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ application: application || null });
    } catch { res.status(500).json({ error: 'تعذر جلب حالة طلب المتجر' }); }
  });

  app.get('/api/admin/store-applications', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const rows = await db.select({
        id: storeApplications.id, ownerAccountId: storeApplications.ownerAccountId,
        storeName: storeApplications.storeName, storeType: storeApplications.storeType,
        phone: storeApplications.phone, address: storeApplications.address,
        description: storeApplications.description, status: storeApplications.status,
        createdAt: storeApplications.createdAt, decisionNote: storeApplications.decisionNote,
        ownerName: merchantAccounts.name,
      }).from(storeApplications).innerJoin(merchantAccounts, eq(storeApplications.ownerAccountId, merchantAccounts.id))
        .where(eq(storeApplications.status, 'pending')).orderBy(asc(storeApplications.createdAt));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ applications: rows });
    } catch (error) {
      console.error('Admin store applications list error:', error);
      res.status(500).json({ error: 'تعذر جلب طلبات المتاجر' });
    }
  });

  app.post('/api/admin/store-applications/:applicationId/decision', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const applicationId = Number(req.params.applicationId);
      const action = String((req.body as { action?: string }).action || '');
      const note = String((req.body as { note?: string }).note || '').trim().slice(0, 500);
      if (!Number.isSafeInteger(applicationId) || applicationId <= 0 || !['approve', 'reject'].includes(action)) {
        res.status(400).json({ error: 'طلب أو إجراء غير صالح' }); return;
      }
      const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
      const outcome = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM store_applications WHERE id = ${applicationId} FOR UPDATE`);
        const [appRow] = await tx.select().from(storeApplications).where(eq(storeApplications.id, applicationId)).limit(1);
        if (!appRow || appRow.status !== 'pending') return { kind: 'not-pending' as const };
        const [owner] = await tx.select().from(merchantAccounts).where(eq(merchantAccounts.id, appRow.ownerAccountId)).for('update').limit(1);
        if (!owner || owner.role !== 'owner' || !owner.isActive || ['rejected', 'suspended'].includes(owner.approvalStatus) || owner.storeId) {
          return { kind: 'owner-invalid' as const };
        }
        if (action === 'reject') {
          await tx.update(storeApplications).set({ status: 'rejected', reviewedBy: actor, reviewedAt: new Date(), decisionNote: note })
            .where(eq(storeApplications.id, applicationId));
          return { kind: 'rejected' as const, ownerId: owner.id };
        }
        const [duplicate] = await tx.select({ id: stores.id }).from(stores)
          .where(or(sql`LOWER(TRIM(${stores.name})) = LOWER(TRIM(${appRow.storeName}))`, inArray(stores.ownerPhone, [...phoneVariantsList(appRow.phone), ...phoneVariantsList(owner.phone || appRow.phone)]))).limit(1);
        if (duplicate) return { kind: 'duplicate' as const };
        const storeCode = await generateNextStoreCode(tx);
        const validType = STORE_TYPES.find((t) => t.key === appRow.storeType);
        if (!validType) return { kind: 'invalid-type' as const };
        const [created] = await tx.insert(stores).values({
          storeCode, slug: storeCode.toLowerCase(), storeType: appRow.storeType,
          name: appRow.storeName, description: appRow.description || validType.label,
          logoUrl: '', coverUrl: getCategoriesForStoreType(validType.key)[0]?.imageUrl || '/templates/groceries.webp',
          ownerPhone: owner.phone || appRow.phone, ownerEmail: owner.email || '',
          phone: appRow.phone, whatsapp: appRow.phone, address: appRow.address,
          walletNumbersJson: appRow.walletNumbersJson || {}, notifyWhatsappPhone: appRow.phone,
          notifySmsPhone: owner.phone || appRow.phone, status: 'pending', emergencyLocked: true, testMode: true,
        }).returning();
        if (!created) throw new Error('تعذر إنشاء المتجر بعد الموافقة');
        await tx.update(merchantAccounts).set({ storeId: created.id, approvalStatus: 'approved' }).where(eq(merchantAccounts.id, owner.id));
        await tx.update(adminAlerts).set({ isResolved: true, resolvedAction: 'approved', resolvedAt: new Date() }).where(eq(adminAlerts.accountId, owner.id));
        await tx.update(storeApplications).set({ status: 'approved', reviewedBy: actor, reviewedAt: new Date(), decisionNote: note })
          .where(eq(storeApplications.id, applicationId));
        return { kind: 'approved' as const, store: created, owner: { ...owner, storeId: created.id, approvalStatus: 'approved' }, storeCode, application: appRow };
      });
      if (outcome.kind === 'not-pending') { res.status(409).json({ error: 'تمت معالجة هذا الطلب مسبقاً' }); return; }
      if (outcome.kind === 'owner-invalid') { res.status(409).json({ error: 'حساب التاجر غير مؤهل أو مرتبط بمتجر آخر' }); return; }
      if (outcome.kind === 'duplicate') { res.status(409).json({ error: 'اسم المتجر أو رقم المالك مرتبط بمتجر موجود' }); return; }
      if (outcome.kind === 'invalid-type') { res.status(400).json({ error: 'نوع المتجر لم يعد متاحاً' }); return; }
      if (outcome.kind === 'rejected') {
        await logAudit({ actorIdentifier: actor, actorRole: 'super_admin', action: 'STORE_APPLICATION_REJECTED', targetType: 'store_application', targetId: applicationId, details: note }).catch(() => {});
        res.json({ ok: true, status: 'rejected', message: 'تم رفض طلب المتجر دون إنشاء متجر' }); return;
      }
      const { store, owner, application } = outcome;
      let activatedStore: typeof store;
      try {
        await provisionStoreByType(store.id, store.storeType);
        const socials = application.socialLinksJson || {};
        const links: Array<{ storeId: number; platform: string; url: string; isActive: boolean }> = [];
        if (socials.instagram) links.push({ storeId: store.id, platform: 'instagram', url: socials.instagram, isActive: true });
        if (socials.facebook) links.push({ storeId: store.id, platform: 'facebook', url: socials.facebook, isActive: true });
        if (socials.tiktok) links.push({ storeId: store.id, platform: 'tiktok', url: socials.tiktok, isActive: true });
        if (links.length) await db.insert(storeSocialLinks).values(links);
        const [enabled] = await db.update(stores).set({ status: 'active', emergencyLocked: false }).where(eq(stores.id, store.id)).returning();
        if (!enabled) throw new Error('تعذر تفعيل المتجر بعد التجهيز');
        activatedStore = enabled;
      } catch (provisionError) {
        await db.update(stores).set({ status: 'suspended', emergencyLocked: true }).where(eq(stores.id, store.id)).catch(() => []);
        await db.update(storeApplications).set({ status: 'provisioning_failed', decisionNote: 'تعذر تجهيز أقسام المتجر بعد الموافقة' }).where(eq(storeApplications.id, applicationId)).catch(() => []);
        console.error('Approved store provisioning failed; store was kept suspended:', provisionError);
        res.status(500).json({ error: 'تم تسجيل الموافقة لكن تعذر تجهيز المتجر؛ أبقيناه متوقفاً حتى إكمال التجهيز' });
        return;
      }
      await syncStoreToSupabase({ id: activatedStore.id, ownerAccountId: owner.id, storeCode: activatedStore.storeCode, storeType: activatedStore.storeType, name: activatedStore.name, whatsapp: activatedStore.whatsapp, emergencyLocked: activatedStore.emergencyLocked, status: activatedStore.status, createdAt: activatedStore.createdAt }).catch(() => {});
      await syncMerchantAccountToSupabase({ id: owner.id, storeId: activatedStore.id, role: owner.role, name: owner.name, phone: owner.phone, approvalStatus: owner.approvalStatus, isActive: owner.isActive, createdAt: owner.createdAt }).catch(() => {});
      await logAudit({ storeId: activatedStore.id, actorIdentifier: actor, actorRole: 'super_admin', action: 'STORE_APPLICATION_APPROVED', targetType: 'store', targetId: activatedStore.storeCode, details: `اعتماد طلب المتجر ${activatedStore.name}` }).catch(() => {});
      res.json({ ok: true, status: 'approved', store: activatedStore, message: 'تمت الموافقة وإنشاء المتجر بنجاح' });
    } catch (error) {
      console.error('Store application decision error:', error);
      res.status(500).json({ error: 'تعذر معالجة طلب المتجر' });
    }
  });

  // ---------------------------------------------------------------------------
  // 2. Public Single-Store Storefront (STRICTLY ONE STORE — NEVER LISTS STORES)
  // ---------------------------------------------------------------------------
  interface GlobalTemplateItemShape {
    key: string;
    name: string;
    emoji: string;
    imageUrl: string;
    price: number;
    description: string;
    isActive: boolean;
  }

  interface GlobalTemplateCategoryShape {
    key: string;
    name: string;
    emoji: string;
    imageUrl: string;
    isActive: boolean;
    itemsCount: number;
    items: GlobalTemplateItemShape[];
  }

  function compressUnsplashThumb(raw?: string): string {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    try {
      const u = new URL(clean);
      if (u.hostname === 'images.unsplash.com') {
        if (!u.searchParams.has('w')) u.searchParams.set('w', '400');
        if (!u.searchParams.has('q')) u.searchParams.set('q', '60');
        if (!u.searchParams.has('auto')) u.searchParams.set('auto', 'format');
        if (!u.searchParams.has('fit')) u.searchParams.set('fit', 'crop');
        return u.toString();
      }
    } catch {
      return clean;
    }
    return clean;
  }

  function normalizeGlobalCategories(
    rawCats: unknown,
    fallbackImage: string,
    sectorKey: string,
  ): GlobalTemplateCategoryShape[] {
    if (!Array.isArray(rawCats)) return [];
    return rawCats
      .map((rawCat, cIdx) => {
        const c = (rawCat || {}) as Record<string, unknown>;
        const catKey = String(c.key || `${sectorKey}_c${cIdx + 1}`).trim();
        const catName = String(c.name || '').trim();
        const catEmoji = String(c.emoji || '📦').trim() || '📦';
        const catImg = compressUnsplashThumb(String(c.imageUrl || fallbackImage || ''));
        const catActive = c.isActive !== false;
        const rawItems = Array.isArray(c.items) ? c.items : [];
        const items: GlobalTemplateItemShape[] = rawItems
          .map((rawIt, iIdx) => {
            if (typeof rawIt === 'string') {
              const name = rawIt.trim();
              if (!name) return null;
              return {
                key: `${catKey}_i${iIdx + 1}`,
                name,
                emoji: catEmoji,
                imageUrl: catImg,
                price: 0,
                description: '',
                isActive: true,
              };
            }
            const it = (rawIt || {}) as Record<string, unknown>;
            const name = String(it.name || '').trim();
            if (!name) return null;
            return {
              key: String(it.key || `${catKey}_i${iIdx + 1}`).trim(),
              name,
              emoji: String(it.emoji || catEmoji).trim() || catEmoji,
              imageUrl: compressUnsplashThumb(String(it.imageUrl || catImg || '')),
              price: Math.max(0, Number(it.price || 0) || 0),
              description: String(it.description || '').trim(),
              isActive: it.isActive !== false,
            };
          })
          .filter((x): x is GlobalTemplateItemShape => Boolean(x));
        if (!catName) return null;
        return {
          key: catKey,
          name: catName,
          emoji: catEmoji,
          imageUrl: catImg,
          isActive: catActive,
          itemsCount: items.length,
          items,
        };
      })
      .filter((x): x is GlobalTemplateCategoryShape => Boolean(x));
  }

  function buildBuiltinSectorShape(storeTypeKey: string) {
    const st = STORE_TYPES.find((s) => s.key === storeTypeKey);
    const cats = getCategoriesForStoreType(storeTypeKey);
    const tpls = getTemplatesForStoreType(storeTypeKey);
    const richCats: GlobalTemplateCategoryShape[] = cats.map((c) => {
      const catItems: GlobalTemplateItemShape[] = tpls
        .filter((t) => t.categoryKey === c.key)
        .map((t, idx) => ({
          key: `${c.key}_i${idx + 1}`,
          name: t.name,
          emoji: t.emoji || c.emoji || '📦',
          imageUrl: compressUnsplashThumb(t.imageUrl || c.imageUrl || ''),
          price: 0,
          description: t.description || '',
          isActive: true,
        }));
      return {
        key: c.key,
        name: c.name,
        emoji: c.emoji,
        imageUrl: compressUnsplashThumb(c.imageUrl || ''),
        isActive: true,
        itemsCount: catItems.length,
        items: catItems,
      };
    });
    return {
      key: storeTypeKey,
      label: st?.label || storeTypeKey,
      emoji: st?.emoji || '🏪',
      imageUrl: richCats[0]?.imageUrl || '',
      isBuiltin: true,
      categoriesCount: richCats.length,
      itemsCount: richCats.reduce((sum, c) => sum + c.items.length, 0),
      categories: richCats,
    };
  }

  async function getAllGlobalSectors() {
    const customRows = await db.select().from(globalSectors).orderBy(asc(globalSectors.id));
    const overrideByKey = new Map(customRows.map((r) => [r.key, r]));

    const builtin = STORE_TYPES.map((st) => {
      const ov = overrideByKey.get(st.key);
      if (ov && Array.isArray(ov.categoriesJson) && ov.categoriesJson.length > 0) {
        const cats = normalizeGlobalCategories(ov.categoriesJson, ov.imageUrl || '', st.key);
        return {
          key: st.key,
          label: ov.label || st.label,
          emoji: ov.emoji || st.emoji,
          imageUrl: compressUnsplashThumb(ov.imageUrl || cats[0]?.imageUrl || ''),
          isBuiltin: true,
          categoriesCount: cats.length,
          itemsCount: cats.reduce((s, c) => s + c.items.length, 0),
          categories: cats,
        };
      }
      return buildBuiltinSectorShape(st.key);
    });

    const custom = customRows
      .filter((r) => !STORE_TYPES.some((b) => b.key === r.key))
      .map((r) => {
        const cats = normalizeGlobalCategories(r.categoriesJson, r.imageUrl || '', r.key);
        return {
          key: r.key,
          label: r.label,
          emoji: r.emoji || '🏪',
          imageUrl: compressUnsplashThumb(r.imageUrl || cats[0]?.imageUrl || ''),
          isBuiltin: false,
          categoriesCount: cats.length,
          itemsCount: cats.reduce((s, c) => s + c.items.length, 0),
          categories: cats,
        };
      });
    return [...builtin, ...custom];
  }

  app.get('/api/sectors', async (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const sectors = await getAllGlobalSectors();
      res.json({ sectors });
    } catch (error) {
      console.error('Load sectors error:', error);
      res.json({
        sectors: STORE_TYPES.map((st) => buildBuiltinSectorShape(st.key)),
      });
    }
  });

  app.post('/api/admin/sectors', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const b = req.body as {
        label?: string;
        emoji?: string;
        imageUrl?: string;
        categories?: Array<{ name: string; emoji?: string; items?: string[] }>;
      };
      const label = String(b.label || '').trim();
      if (label.length < 2) {
        res.status(400).json({ error: 'يرجى كتابة اسم القسم العام (حرفان على الأقل)' });
        return;
      }
      const existingAll = await getAllGlobalSectors();
      if (existingAll.some((s) => s.label.trim().toLowerCase() === label.toLowerCase())) {
        res.status(409).json({ error: `القسم العام "${label}" موجود بالفعل` });
        return;
      }
      const rawKey = `sector_${Date.now().toString(36)}`;
      const cleanCategories = Array.isArray(b.categories)
        ? b.categories
            .map((c, idx) => ({
              key: `${rawKey}_c${idx + 1}`,
              name: String(c.name || '').trim(),
              emoji: String(c.emoji || '📦').trim() || '📦',
              imageUrl: b.imageUrl ? String(b.imageUrl).trim() : '',
              items: Array.isArray(c.items)
                ? c.items.map((it) => String(it || '').trim()).filter(Boolean)
                : [],
            }))
            .filter((c) => c.name.length >= 2)
        : [];
      const [inserted] = await db
        .insert(globalSectors)
        .values({
          key: rawKey,
          label,
          emoji: String(b.emoji || '🏪').trim() || '🏪',
          imageUrl: String(b.imageUrl || '').trim(),
          isBuiltin: false,
          categoriesJson: cleanCategories,
        })
        .returning();
      res.status(201).json({ sector: inserted });
    } catch (error) {
      console.error('Create global sector error:', error);
      res.status(500).json({ error: 'تعذر إضافة القسم العام' });
    }
  });

  app.patch('/api/admin/sectors/:key', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const key = String(req.params.key || '').trim();
      if (!key) {
        res.status(400).json({ error: 'معرف نوع المتجر غير صحيح' });
        return;
      }
      const isBuiltin = STORE_TYPES.some((s) => s.key === key);
      const [existingRow] = await db
        .select()
        .from(globalSectors)
        .where(eq(globalSectors.key, key))
        .limit(1);

      if (!existingRow && !isBuiltin) {
        res.status(404).json({ error: 'القسم العام غير موجود' });
        return;
      }

      const fallbackBuiltin = isBuiltin ? buildBuiltinSectorShape(key) : null;
      const b = req.body as {
        label?: string;
        emoji?: string;
        imageUrl?: string;
        categories?: unknown;
      };

      const nextLabel =
        b.label !== undefined
          ? String(b.label).trim()
          : existingRow?.label || fallbackBuiltin?.label || key;
      if (nextLabel.length < 2) {
        res.status(400).json({ error: 'اسم نوع المتجر قصير جداً' });
        return;
      }
      const nextEmoji =
        b.emoji !== undefined
          ? String(b.emoji).trim() || '🏪'
          : existingRow?.emoji || fallbackBuiltin?.emoji || '🏪';
      const nextImageUrl =
        b.imageUrl !== undefined
          ? compressUnsplashThumb(String(b.imageUrl).trim())
          : existingRow?.imageUrl || fallbackBuiltin?.imageUrl || '';

      const rawCats =
        b.categories !== undefined
          ? b.categories
          : existingRow?.categoriesJson || fallbackBuiltin?.categories || [];
      const normalizedCats = normalizeGlobalCategories(rawCats, nextImageUrl, key);

      const jsonPayload = normalizedCats.map((c) => ({
        key: c.key,
        name: c.name,
        emoji: c.emoji,
        imageUrl: c.imageUrl,
        isActive: c.isActive,
        items: c.items.map((it) => ({
          key: it.key,
          name: it.name,
          emoji: it.emoji,
          imageUrl: it.imageUrl,
          price: it.price,
          description: it.description,
          isActive: it.isActive,
        })) as unknown as string[],
      }));

      if (existingRow) {
        await db
          .update(globalSectors)
          .set({
            label: nextLabel,
            emoji: nextEmoji,
            imageUrl: nextImageUrl,
            categoriesJson: jsonPayload,
          })
          .where(eq(globalSectors.key, key));
      } else {
        await db.insert(globalSectors).values({
          key,
          label: nextLabel,
          emoji: nextEmoji,
          imageUrl: nextImageUrl,
          isBuiltin,
          categoriesJson: jsonPayload,
        });
      }

      const all = await getAllGlobalSectors();
      const updated = all.find((s) => s.key === key);
      res.json({ ok: true, sector: updated });
    } catch (error) {
      console.error('Update global sector error:', error);
      res.status(500).json({ error: 'تعذر حفظ تعديلات القالب العام' });
    }
  });

  app.delete('/api/admin/sectors/:key', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const key = String(req.params.key || '').trim();
      if (STORE_TYPES.some((s) => s.key === key)) {
        res.status(400).json({ error: 'لا يمكن حذف الأقسام الأساسية الـ 11 للمنصة' });
        return;
      }
      // A custom sector may still be the store_type of existing merchants.
      // Enforce the reference check in the DELETE statement itself to avoid
      // a check-then-delete race with concurrent store provisioning.
      const deletion = await pool.query(
        `DELETE FROM public.global_sectors AS sector
         WHERE sector.key = $1
           AND NOT EXISTS (
             SELECT 1 FROM public.stores AS store
             WHERE store.store_type = sector.key
           )
         RETURNING sector.id, sector.key, sector.label`,
        [key],
      );
      const deleted = deletion.rows[0];
      if (!deleted) {
        const existing = await db
          .select({ key: globalSectors.key })
          .from(globalSectors)
          .where(eq(globalSectors.key, key))
          .limit(1);
        if (!existing.length) {
          res.status(404).json({ error: 'القسم العام غير موجود' });
          return;
        }
        res.status(409).json({
          error: 'لا يمكن حذف نوع متجر مستخدم حالياً؛ غيّر نوع المتاجر المرتبطة به أولاً.',
          code: 'SECTOR_IN_USE',
        });
        return;
      }
      res.json({ ok: true, deleted });
    } catch (error) {
      console.error('Delete global sector error:', error);
      res.status(500).json({ error: 'تعذر حذف القسم العام' });
    }
  });

  async function loadCategoriesSafeForStorefront(storeId: number) {
    const cols = await getRoutesTableCols('categories');
    if (!cols.has('id') || !cols.has('name')) return [];
    const pickCols = [
      'id',
      'store_id',
      'parent_id',
      'level',
      'name',
      'emoji',
      'color_hex',
      'bg_hex',
      'image_url',
      'sort_order',
      'is_active',
    ].filter((c) => cols.has(c));
    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (cols.has('store_id')) {
      params.push(storeId);
      whereParts.push(`store_id = $${params.length}`);
    }
    if (cols.has('is_active')) whereParts.push(`COALESCE(is_active, TRUE) = TRUE`);
    const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const orderClause = cols.has('sort_order') ? 'ORDER BY sort_order, id' : 'ORDER BY id';
    const res = await pool.query(
      `SELECT ${pickCols.join(', ')} FROM public.categories ${whereClause} ${orderClause}`,
      params,
    );
    return res.rows.map((r: Record<string, unknown>) => ({
      id: Number(r.id),
      storeId: cols.has('store_id') ? Number(r.store_id) : storeId,
      parentId: cols.has('parent_id') && r.parent_id !== null && r.parent_id !== undefined ? Number(r.parent_id) : null,
      level: cols.has('level') && r.level !== null && r.level !== undefined ? Number(r.level) : 1,
      name: String(r.name || ''),
      emoji: cols.has('emoji') && r.emoji ? String(r.emoji) : '🛒',
      colorHex: cols.has('color_hex') && r.color_hex ? String(r.color_hex) : '#075E54',
      bgHex: cols.has('bg_hex') && r.bg_hex ? String(r.bg_hex) : '#F0F2F5',
      imageUrl: cols.has('image_url') && r.image_url ? String(r.image_url) : '',
      sortOrder: cols.has('sort_order') && r.sort_order !== null ? Number(r.sort_order) : 0,
      isActive: cols.has('is_active') && r.is_active !== undefined ? Boolean(r.is_active) : true,
    }));
  }

  async function loadProductsSafeForStorefront(storeId: number) {
    const cols = await getRoutesTableCols('products');
    if (!cols.has('id') || !cols.has('name')) return [];
    const pickCols = [
      'id',
      'store_id',
      'category_id',
      'unit_name',
      'unit',
      'name',
      'emoji',
      'description',
      'price',
      'old_price',
      'image_url',
      'thumb_url',
      'image',
      'is_featured',
      'is_active',
    ].filter((c) => cols.has(c));
    const whereParts: string[] = [];
    const params: unknown[] = [];
    if (cols.has('store_id')) {
      params.push(storeId);
      whereParts.push(`store_id = $${params.length}`);
    }
    if (cols.has('is_active')) whereParts.push(`COALESCE(is_active, TRUE) = TRUE`);
    const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
    const orderClause = cols.has('is_featured') ? 'ORDER BY is_featured DESC, id ASC' : 'ORDER BY id ASC';
    const res = await pool.query(
      `SELECT ${pickCols.join(', ')} FROM public.products ${whereClause} ${orderClause}`,
      params,
    );
    return res.rows.map((r: Record<string, unknown>) => {
      const img =
        (cols.has('image_url') && r.image_url ? String(r.image_url) : '') ||
        (cols.has('image') && r.image ? String(r.image) : '');
      const thumb = cols.has('thumb_url') && r.thumb_url ? String(r.thumb_url) : img;
      return {
        id: Number(r.id),
        storeId: cols.has('store_id') ? Number(r.store_id) : storeId,
        categoryId: cols.has('category_id') ? Number(r.category_id || 0) : 0,
        unitName:
          (cols.has('unit_name') && r.unit_name ? String(r.unit_name) : '') ||
          (cols.has('unit') && r.unit ? String(r.unit) : '') ||
          'حبة',
        name: String(r.name || ''),
        emoji: cols.has('emoji') && r.emoji ? String(r.emoji) : '📦',
        description: cols.has('description') && r.description ? String(r.description) : '',
        price: r.price !== null && r.price !== undefined ? String(r.price) : '0',
        oldPrice: cols.has('old_price') && r.old_price !== null && r.old_price !== undefined ? String(r.old_price) : null,
        imageUrl: img,
        thumbUrl: thumb,
        isFeatured: cols.has('is_featured') ? Boolean(r.is_featured) : false,
        isActive: cols.has('is_active') && r.is_active !== undefined ? Boolean(r.is_active) : true,
      };
    });
  }

  async function buildStorefrontPayload(store: typeof stores.$inferSelect) {
    const [
      hasSoc,
      hasRev,
      hasBotChan,
      hasRatings,
      hasOrderItems,
      hasOrders,
      hasVariants,
    ] = await Promise.all([
      routesTableExists('store_social_links').catch(() => false),
      routesTableExists('reviews').catch(() => false),
      routesTableExists('bot_channels').catch(() => false),
      routesTableExists('product_ratings').catch(() => false),
      routesTableExists('order_items').catch(() => false),
      routesTableExists('orders').catch(() => false),
      routesTableExists('product_variants').catch(() => false),
    ]);

    const [
      storeCats,
      storeProds,
      socialLinks,
      storeReviews,
      channels,
      ratingAggRes,
      salesAggRes,
      variantAggRes,
    ] = await Promise.all([
      loadCategoriesSafeForStorefront(store.id),
      loadProductsSafeForStorefront(store.id),
      hasSoc
        ? db
            .select()
            .from(storeSocialLinks)
            .where(and(eq(storeSocialLinks.storeId, store.id), eq(storeSocialLinks.isActive, true)))
            .catch(() => [])
        : Promise.resolve([]),
      hasRev
        ? db
            .select()
            .from(reviews)
            .where(eq(reviews.storeId, store.id))
            .orderBy(desc(reviews.createdAt))
            .limit(8)
            .catch(() => [])
        : Promise.resolve([]),
      hasBotChan
        ? db
            .select({
              channel: botChannels.channel,
              displayName: botChannels.displayName,
              isActive: botChannels.isActive,
              isBotOn: botChannels.isBotOn,
              testMode: botChannels.testMode,
            })
            .from(botChannels)
            .where(eq(botChannels.storeId, store.id))
            .catch(() => [])
        : Promise.resolve([]),
      hasRatings
        ? db
            .execute(
              sql`SELECT product_id, AVG(rating)::numeric(3,2) AS avg_rating, COUNT(*)::int AS cnt FROM product_ratings WHERE store_id = ${store.id} GROUP BY product_id`,
            )
            .catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
      hasOrderItems && hasOrders
        ? db
            .execute(
              sql`SELECT oi.product_id, COALESCE(SUM(oi.quantity), 0)::int AS sales_cnt FROM order_items oi INNER JOIN orders o ON o.id = oi.order_id WHERE o.store_id = ${store.id} AND o.status <> 'rejected' AND oi.product_id IS NOT NULL GROUP BY oi.product_id`,
            )
            .catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
      hasVariants
        ? db
            .execute(
              sql`SELECT product_id, COUNT(*)::int AS var_cnt, MIN(price)::numeric(12,2) AS min_price FROM product_variants WHERE store_id = ${store.id} AND is_active = true GROUP BY product_id`,
            )
            .catch(() => ({ rows: [] }))
        : Promise.resolve({ rows: [] }),
    ]);

    const ratingMap = new Map<number, { avg: number; count: number }>();
    for (const r of ratingAggRes.rows as Array<{
      product_id: number | string;
      avg_rating: string;
      cnt: number | string;
    }>) {
      ratingMap.set(Number(r.product_id), {
        avg: Number(r.avg_rating || 0),
        count: Number(r.cnt || 0),
      });
    }

    const salesMap = new Map<number, number>();
    for (const s of salesAggRes.rows as Array<{
      product_id: number | string;
      sales_cnt: number | string;
    }>) {
      salesMap.set(Number(s.product_id), Number(s.sales_cnt || 0));
    }

    const variantAggMap = new Map<number, { count: number; minPrice: number }>();
    for (const v of variantAggRes.rows as Array<{
      product_id: number | string;
      var_cnt: number | string;
      min_price: string;
    }>) {
      variantAggMap.set(Number(v.product_id), {
        count: Number(v.var_cnt || 0),
        minPrice: Number(v.min_price || 0),
      });
    }

    // Customers see all active items where the merchant has set a price > 0 (or has active priced variants)
    const pricedProds = storeProds
      .filter((p) => {
        const vInfo = variantAggMap.get(p.id);
        return Number(p.price || 0) > 0 || (vInfo && vInfo.count > 0 && vInfo.minPrice > 0);
      })
      .map((p) => {
        const rStats = ratingMap.get(p.id);
        const vInfo = variantAggMap.get(p.id);
        const hasVar = Boolean(vInfo && vInfo.count > 0);
        const effectivePrice =
          Number(p.price || 0) > 0 ? Number(p.price) : (vInfo?.minPrice || 0);
        return {
          ...p,
          unitName: p.unitName || 'حبة',
          hasVariants: hasVar,
          variantsCount: vInfo?.count || 0,
          price: effectivePrice,
          oldPrice: p.oldPrice ? Number(p.oldPrice) : null,
          costPrice: undefined,
          ratingAvg: rStats ? rStats.avg : 0,
          ratingCount: rStats ? rStats.count : 0,
          salesCount: salesMap.get(p.id) || 0,
        };
      });

    const nonEmptyCatIds = new Set(pricedProds.map((p) => p.categoryId));
    const nonEmptyCats = storeCats.filter((c) => nonEmptyCatIds.has(c.id));

    const openState = computeAdenOpenStatus(store.openingTime, store.closingTime, store.isOpen);

    // Compute accurate store average across item ratings (fallback to store.ratingAvg)
    let totalRatingSum = 0;
    let totalRatingCount = 0;
    for (const rStats of ratingMap.values()) {
      totalRatingSum += rStats.avg * rStats.count;
      totalRatingCount += rStats.count;
    }
    const effectiveRatingCount = totalRatingCount > 0 ? totalRatingCount : store.ratingCount;
    const effectiveRatingAvg =
      totalRatingCount > 0
        ? Number((totalRatingSum / totalRatingCount).toFixed(2))
        : store.ratingCount > 0
          ? Number(store.ratingAvg)
          : 0;

    return {
      store: {
        id: store.id,
        storeCode: store.storeCode,
        slug: store.slug,
        storeType: store.storeType,
        name: store.name,
        description: store.description,
        logoUrl: store.logoUrl,
        coverUrl: store.coverUrl,
        phone: store.phone,
        whatsapp: store.whatsapp,
        address: store.address,
        locationUrl: store.locationUrl,
        deliveryFee: Number(store.deliveryFee),
        minOrder: Number(store.minOrder),
        deliveryTimeText: store.deliveryTimeText,
        isOpen: store.isOpen,
        isOpenNow: openState.isOpenNow,
        closedByHours: openState.closedByHours,
        closedBannerText: openState.closedBannerText,
        openingTime: openState.openingLabel,
        closingTime: openState.closingLabel,
        walletEnabled: store.walletEnabled,
        walletType: store.walletType,
        walletNumber: store.walletNumber,
        walletNumbersJson: store.walletNumbersJson || {},
        ratingAvg: effectiveRatingAvg,
        ratingCount: effectiveRatingCount,
        testMode: store.testMode,
        botEnabled: store.botEnabled !== false,
        appEnabled: store.appEnabled !== false,
      },
      categories: nonEmptyCats,
      products: pricedProds,
      socialLinks,
      reviews: storeReviews,
      channels,
    };
  }

  app.get('/api/public-store', async (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      let activeStores: Array<typeof stores.$inferSelect> = [];
      try {
        activeStores = await loadStoresSafe(true);
      } catch (firstErr) {
        if (!isTransientDbError(firstErr)) {
          throw firstErr;
        }
        await new Promise((r) => setTimeout(r, 350));
        try {
          activeStores = await loadStoresSafe(true);
        } catch (secondErr) {
          console.error('/api/public-store failed after transient DB retry:', formatPgError(secondErr));
          throw secondErr;
        }
      }

      if (activeStores.length === 0) {
        const allExisting = await loadStoresSafe(false).catch(() => []);
        if (allExisting.length === 0) {
          await ensureDemoTrackBurgerStore().catch(() => {});
          activeStores = await loadStoresSafe(true);
        } else {
          // If stores exist but none matched status='active' (e.g. minimal schema), use available stores
          activeStores = allExisting.filter((s) => s.status !== 'suspended');
        }
      }

      if (activeStores.length === 0) {
        res.status(404).json({ error: 'المتجر قيد التجهيز حالياً', empty: true });
        return;
      }

      // Prefer the first unlocked active store that has priced items, falling back to first active store
      let store = activeStores[0];
      let payload = !store.emergencyLocked ? await buildStorefrontPayload(store) : null;
      if (!payload || payload.products.length === 0) {
        for (const candidate of activeStores) {
          if (candidate.id === store.id || candidate.emergencyLocked) continue;
          const candPayload = await buildStorefrontPayload(candidate);
          if (candPayload.products.length > 0) {
            store = candidate;
            payload = candPayload;
            break;
          }
        }
      }

      if (store.emergencyLocked) {
        res.status(423).json({
          error: 'هذا المتجر مقفل مؤقتاً بزر الطوارئ من الإدارة 🔒',
          locked: true,
          storeName: store.name,
          storeCode: store.storeCode,
        });
        return;
      }

      const finalPayload = payload || (await buildStorefrontPayload(store));
      res.json({
        ...finalPayload,
        activeStores: activeStores
          .filter((s) => !s.emergencyLocked)
          .map((s) => ({ id: s.id, storeCode: s.storeCode, name: s.name })),
      });
    } catch (error) {
      console.error('Error loading public storefront:', error);
      res.status(500).json({ error: 'تعذر تحميل بيانات المتجر' });
    }
  });

  app.get('/api/store/:identifier', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const identifier = String(req.params.identifier || '').trim();
      const store = await findSingleStore(identifier);

      if (!store || store.status !== 'active') {
        res.status(404).json({ error: 'المتجر غير موجود أو بانتظار موافقة الإدارة' });
        return;
      }

      if (store.emergencyLocked) {
        res.status(423).json({
          error: 'هذا المتجر مقفل مؤقتاً بزر الطوارئ من الإدارة 🔒',
          locked: true,
          storeName: store.name,
          storeCode: store.storeCode,
        });
        return;
      }

      res.json(await buildStorefrontPayload(store));
    } catch (error) {
      console.error('Error loading storefront:', error);
      res.status(500).json({ error: 'تعذر تحميل بيانات المتجر' });
    }
  });

  app.post('/api/store/:identifier/bot', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'public-bot', 60, 5 * 60 * 1000, 'أرسلت رسائل كثيرة للبوت؛ حاول بعد قليل'))) return;
    try {
      const store = await findSingleStore(String(req.params.identifier || ''));
      if (!store) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }

      const { sessionId, channel, messageText, actionId } = req.body as {
        sessionId?: string;
        channel?: 'web' | 'whatsapp' | 'instagram' | 'messenger';
        messageText?: string;
        actionId?: string;
      };

      const safeSession = String(sessionId || '').trim().slice(0, 80);
      const allowedChannels = ['web', 'whatsapp', 'instagram', 'messenger'] as const;
      if (safeSession.length < 12 || !allowedChannels.includes((channel || 'web') as (typeof allowedChannels)[number])) {
        res.status(400).json({ error: 'جلسة المحادثة أو القناة غير صالحة' });
        return;
      }
      if (String(messageText || '').length > 2000 || String(actionId || '').length > 120) {
        res.status(413).json({ error: 'رسالة البوت تتجاوز الحد المسموح' });
        return;
      }
      const reply = await handleWebBotMessage({
        storeId: store.id,
        sessionId: safeSession,
        channel: (channel || 'web') as (typeof allowedChannels)[number],
        messageText: String(messageText || ''),
        actionId: actionId ? String(actionId) : undefined,
      });

      res.json({ reply });
    } catch (error) {
      console.error('Bot message error:', error);
      res.status(500).json({ error: 'تعذر معالجة الرسالة الآن' });
    }
  });

  app.post('/api/store/:identifier/validate-coupon', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'coupon-preview', 30, 5 * 60 * 1000, 'تجاوزت عدد محاولات التحقق من الكوبون'))) return;
    try {
      const store = await findSingleStore(String(req.params.identifier || ''));
      if (!store) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }

      const { code, subtotal } = req.body as { code?: string; subtotal?: number };
      const codeUpper = String(code || '').trim().toUpperCase();
      if (!codeUpper) {
        res.status(400).json({ error: 'اكتب كود الخصم أولاً' });
        return;
      }

      const [coupon] = await db
        .select()
        .from(coupons)
        .where(and(eq(coupons.storeId, store.id), eq(coupons.code, codeUpper), eq(coupons.isActive, true)))
        .limit(1);

      if (!coupon) {
        res.status(404).json({ error: 'كود الخصم غير صالح أو منتهي' });
        return;
      }

      const subNum = Number(subtotal ?? 0);
      if (!Number.isFinite(subNum) || subNum < 0) {
        res.status(400).json({ error: 'قيمة السلة غير صالحة' });
        return;
      }
      if (coupon.usageCount >= coupon.maxUsage) {
        res.status(409).json({ error: 'تم استنفاد الحد الأقصى لاستخدام هذا الكوبون' });
        return;
      }
      const rawExpiry = String(coupon.expiresAt || '').trim();
      const expiry = /^\d{4}-\d{2}-\d{2}$/.test(rawExpiry)
        ? new Date(`${rawExpiry}T23:59:59.999Z`)
        : new Date(rawExpiry);
      if (!Number.isFinite(expiry.getTime()) || expiry.getTime() < Date.now()) {
        res.status(404).json({ error: 'كود الخصم غير صالح أو منتهي' });
        return;
      }
      if (subNum < Number(coupon.minOrder || 0)) {
        res.status(400).json({ error: `الحد الأدنى لاستخدام الكوبون ${coupon.minOrder} ريال` });
        return;
      }

      const discount =
        coupon.discountType === 'percent'
          ? Math.round((subNum * Number(coupon.discountValue)) / 100)
          : Math.min(subNum, Number(coupon.discountValue));

      res.json({ valid: true, code: codeUpper, discount });
    } catch (error) {
      console.error('Coupon validate error:', error);
      res.status(500).json({ error: 'تعذر التحقق من الكوبون' });
    }
  });

  app.post('/api/store/:identifier/upload-receipt', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'receipt-upload', 20, 15 * 60 * 1000, 'تجاوزت عدد مرات رفع الإيصال المسموح بها'))) return;
    try {
      const store = await findSingleStore(String(req.params.identifier || ''));
      if (!store) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }

      const { dataUrl } = req.body as { dataUrl?: string };
      const match = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
      if (!match) {
        res.status(400).json({ error: 'صيغة صورة الإشعار غير صالحة (WebP / JPG / PNG)' });
        return;
      }

      const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
      const buf = Buffer.from(match[2], 'base64');
      if (buf.length > 350 * 1024) {
        res.status(400).json({ error: 'حجم صورة الإشعار يتجاوز الحد المسموح (350KB)' });
        return;
      }
      const format = match[1] as 'webp' | 'jpeg' | 'png';
      if (!hasValidImageSignature(buf, format)) {
        res.status(400).json({ error: 'محتوى الملف لا يطابق صيغة الصورة المعلنة' });
        return;
      }

      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      const filename = `receipt-${store.id}-${crypto.randomUUID()}.${ext}`;
      const target = path.resolve(UPLOADS_DIR, filename);
      if (!target.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'مسار ملف غير صالح' });
        return;
      }
      fs.writeFileSync(target, buf);
      res.json({ receiptUrl: `/uploads/${filename}` });
    } catch (error) {
      console.error('Upload receipt error:', error);
      res.status(500).json({ error: 'تعذر رفع صورة الإشعار' });
    }
  });

  app.post('/api/store/:identifier/orders', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'public-order', 10, 15 * 60 * 1000, 'تجاوزت عدد الطلبات المسموح بها من هذا الاتصال'))) return;
    try {
      const store = await findSingleStore(String(req.params.identifier || ''));
      if (!store) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }

      const body = req.body as {
        customerName?: string;
        customerPhone?: string;
        customerAddress?: string;
        items?: Array<{ productId: number; quantity: number; variantId?: number | null }>;
        paymentMethod?: string;
        walletType?: string;
        paymentReference?: string;
        paymentReceiptUrl?: string;
        couponCode?: string;
        clientRequestId?: string;
      };

      if (store.appEnabled === false) {
        res.status(403).json({ error: 'صفحة البرنامج متوقفة حالياً من قبل التاجر — يمكنك الطلب عبر الواتساب' });
        return;
      }

      const receiptUrl = String(body.paymentReceiptUrl || '').trim();
      if (receiptUrl) {
        const receiptMatch = /^\/uploads\/receipt-(\d+)-([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(webp|jpg|png)$/i.exec(receiptUrl);
        if (!receiptMatch || Number(receiptMatch[1]) !== store.id) {
          res.status(400).json({ error: 'رابط صورة الإشعار غير صالح لهذا المتجر' });
          return;
        }
      }

      const order = await createOrderTransaction({
        storeId: store.id,
        channel: 'web',
        customerName: String(body.customerName || ''),
        customerPhone: String(body.customerPhone || ''),
        customerAddress: String(body.customerAddress || ''),
        items: Array.isArray(body.items) ? body.items : [],
        paymentMethod: String(body.paymentMethod || 'cash'),
        walletType: body.walletType,
        paymentReference: body.paymentReference,
        paymentReceiptUrl: body.paymentReceiptUrl,
        couponCode: body.couponCode,
        clientRequestId: body.clientRequestId ? String(body.clientRequestId) : undefined,
      });

      res.status(201).json({ order: sanitizeOrderForCustomer(order) });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'فشل إرسال الطلب، تأكد من البيانات';
      res.status(400).json({ error: message });
    }
  });

  // ---------------------------------------------------------------------------
  // 3. Order Tracking Routes (/api/track/:orderNumber)
  // ---------------------------------------------------------------------------
  const trackingAttempts = new Map<string, { count: number; resetAt: number }>();
  const normalizeTrackingPhone = (value: unknown) => {
    const raw = String(value || '');
    const normalizedYemenPhone = normalizeYemenPhone(raw);
    if (normalizedYemenPhone) return normalizedYemenPhone;
    return raw
      .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) >= 1776 ? digit.charCodeAt(0) - 1776 : digit.charCodeAt(0) - 1632))
      .replace(/[^0-9]/g, '');
  };
  const isTrackingPhoneValid = (stored: unknown, supplied: unknown) => {
    const expected = normalizeTrackingPhone(stored);
    const actual = normalizeTrackingPhone(supplied);
    return expected.length >= 7 && actual.length >= 7 && expected === actual;
  };

  app.get('/api/track/:orderNumber', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(405).json({ error: 'يرجى التحقق من رقم الهاتف عبر نموذج التتبع', code: 'TRACKING_PHONE_REQUIRED' });
  });

  app.post('/api/track/:orderNumber/verify', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const orderNum = String(req.params.orderNumber || '').trim().toUpperCase();
      const suppliedPhone = (req.body as { phone?: string })?.phone;
      const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
      const now = Date.now();
      const previous = trackingAttempts.get(ip);
      if (previous && previous.resetAt > now && previous.count >= 10) {
        res.status(429).json({ error: 'محاولات كثيرة. حاول بعد 15 دقيقة', code: 'TRACKING_RATE_LIMIT' });
        return;
      }
      const current = !previous || previous.resetAt <= now ? { count: 0, resetAt: now + 15 * 60 * 1000 } : previous;
      current.count += 1;
      trackingAttempts.set(ip, current);
      if (trackingAttempts.size > 5000) {
        for (const [key, value] of trackingAttempts) if (value.resetAt <= now) trackingAttempts.delete(key);
      }
      const [order] = await db.select().from(orders).where(eq(orders.orderNumber, orderNum)).limit(1);
      if (!order || !isTrackingPhoneValid(order.customerPhone, suppliedPhone)) {
        res.status(404).json({ error: 'رقم الطلب أو رقم الهاتف غير صحيح' });
        return;
      }
      trackingAttempts.delete(ip);

      const [store] = await db.select().from(stores).where(eq(stores.id, order.storeId)).limit(1);
      const history = await db
        .select()
        .from(orderStatusHistory)
        .where(eq(orderStatusHistory.orderId, order.id))
        .orderBy(orderStatusHistory.createdAt);

      const items = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, order.id));

      const ratedRows = await db
        .select({ productId: productRatings.productId })
        .from(productRatings)
        .where(eq(productRatings.orderId, order.id))
        .catch(() => []);

      res.json({
        order: {
          ...sanitizeOrderForCustomer(order),
          subtotal: Number(order.subtotal),
          deliveryFee: Number(order.deliveryFee),
          discount: Number(order.discount),
          total: Number(order.total),
        },
        store: store
          ? {
              storeCode: store.storeCode,
              slug: store.slug,
              name: store.name,
              phone: store.phone,
              whatsapp: store.whatsapp,
              deliveryTimeText: store.deliveryTimeText,
            }
          : null,
        history,
        items: items.map((item) => {
          const { costPrice: _hiddenItemCost, profitPerItem: _hiddenItemProfit, ...publicItem } = item;
          return publicItem;
        }),
        ratedProductIds: ratedRows.map((r) => r.productId),
      });
    } catch (error) {
      console.error('Track order error:', error);
      res.status(500).json({ error: 'تعذر جلب تفاصيل الطلب' });
    }
  });

  // Post-delivery once-only item rating endpoint
  app.post('/api/store/:identifier/ratings', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'product-rating', 20, 15 * 60 * 1000, 'تجاوزت عدد التقييمات المسموح بها'))) return;
    try {
      const store = await findSingleStore(String(req.params.identifier || ''));
      if (!store) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }

      const body = req.body as {
        orderNumber?: string;
        productId?: number;
        rating?: number;
        comment?: string;
        customerPhone?: string;
      };
      const orderNum = String(body.orderNumber || '').trim().toUpperCase();
      const productId = Number(body.productId || 0);
      const numericRating = Number(body.rating);
      if (!orderNum) {
        res.status(400).json({ error: 'يرجى إدخال رقم الطلب المسلّم لتقييم الصنف' });
        return;
      }
      if (!Number.isSafeInteger(productId) || productId <= 0 || !Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
        res.status(400).json({ error: 'يرجى اختيار صنف صحيح وتقييم صحيح بين 1 و 5 نجوم' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const [order] = await tx
          .select()
          .from(orders)
          .where(and(eq(orders.orderNumber, orderNum), eq(orders.storeId, store.id)))
          .limit(1);
        if (!order) return { error: 'NOT_FOUND' as const };
        await tx.execute(sql`SELECT id FROM orders WHERE id = ${order.id} FOR UPDATE`);
        const [lockedOrder] = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1);
        if (!lockedOrder || lockedOrder.status !== 'delivered') return { error: 'NOT_DELIVERED' as const };
        if (!isTrackingPhoneValid(lockedOrder.customerPhone, body.customerPhone)) return { error: 'PHONE_MISMATCH' as const };

        const [orderedItem] = await tx
          .select({ id: orderItems.id })
          .from(orderItems)
          .where(and(eq(orderItems.orderId, lockedOrder.id), eq(orderItems.productId, productId)))
          .limit(1);
        if (!orderedItem) return { error: 'ITEM_NOT_ORDERED' as const };

        const [existingRating] = await tx
          .select({ id: productRatings.id })
          .from(productRatings)
          .where(and(eq(productRatings.orderId, lockedOrder.id), eq(productRatings.productId, productId)))
          .limit(1);
        if (existingRating) return { error: 'DUPLICATE' as const };

        await tx.insert(productRatings).values({
          storeId: store.id,
          orderId: lockedOrder.id,
          productId,
          customerName: lockedOrder.customerName || 'زبون',
          rating: numericRating,
          comment: String(body.comment || '').trim().slice(0, 300),
        });

        const statsRes = await tx.execute(
          sql`SELECT AVG(rating)::numeric(3,2) AS avg_rating, COUNT(*)::int AS total_cnt FROM product_ratings WHERE store_id = ${store.id}`,
        );
        const row = statsRes.rows[0] as { avg_rating?: string; total_cnt?: number };
        if (row) {
          await tx.update(stores).set({
            ratingAvg: row.avg_rating || '5.00',
            ratingCount: Number(row.total_cnt || 1),
          }).where(eq(stores.id, store.id));
        }
        return { error: null } as const;
      });

      if (result.error === 'NOT_FOUND') {
        res.status(404).json({ error: 'رقم الطلب غير موجود في هذا المتجر' });
        return;
      }
      if (result.error === 'PHONE_MISMATCH') {
        res.status(403).json({ error: 'يرجى التحقق من رقم الهاتف المستخدم في الطلب' });
        return;
      }
      if (result.error === 'NOT_DELIVERED') {
        res.status(400).json({ error: 'يمكن تقييم الصنف بعد تسليم الطلب فقط' });
        return;
      }
      if (result.error === 'ITEM_NOT_ORDERED') {
        res.status(400).json({ error: 'هذا الصنف غير موجود ضمن أصناف هذا الطلب' });
        return;
      }
      if (result.error === 'DUPLICATE') {
        res.status(409).json({ error: 'تم تقييم هذا الصنف مسبقاً لهذا الطلب' });
        return;
      }
      res.status(201).json({ ok: true, message: 'شكراً لتقييمك!' });
    } catch (error) {
      const msg = (error as { code?: string })?.code === '23505'
        ? 'تم تقييم هذا الصنف مسبقاً لهذا الطلب'
        : 'تعذر حفظ التقييم حالياً';
      res.status((error as { code?: string })?.code === '23505' ? 409 : 500).json({ error: msg });
    }
  });

  app.post('/api/track/:orderNumber/cancel-request', async (req: Request, res: Response) => {
    try {
      if (!(await enforceIpRateLimit(req, res, 'cancel-request', 20, 15 * 60 * 1000, 'تجاوزت عدد طلبات الإلغاء المسموح بها، حاول لاحقاً'))) return;
      const orderNum = String(req.params.orderNumber || '').trim().toUpperCase();
      const body = req.body as { note?: string; customerPhone?: string };
      const note = String(body?.note || 'طلب إلغاء من الزبون').trim().slice(0, 200);
      const [order] = await db.select().from(orders).where(eq(orders.orderNumber, orderNum)).limit(1);
      if (!order) {
        res.status(404).json({ error: 'الطلب أو رقم الهاتف غير صحيح' });
        return;
      }
      if (!isTrackingPhoneValid(order.customerPhone, body?.customerPhone)) {
        res.status(404).json({ error: 'الطلب أو رقم الهاتف غير صحيح' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM orders WHERE id = ${order.id} FOR UPDATE`);
        const [lockedOrder] = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1);
        if (!lockedOrder || lockedOrder.storeId !== order.storeId) return { kind: 'NOT_FOUND' as const };
        if (!isTrackingPhoneValid(lockedOrder.customerPhone, body?.customerPhone)) return { kind: 'PHONE_MISMATCH' as const };
        if (lockedOrder.status === 'delivered' || lockedOrder.status === 'rejected') return { kind: 'CLOSED' as const };
        if (lockedOrder.status === 'received') return { kind: 'AUTO_CANCEL' as const };
        if (String(lockedOrder.cancelRequestNote || '').trim()) return { kind: 'DUPLICATE' as const };

        const [updated] = await tx.update(orders)
          .set({ cancelRequestNote: note })
          .where(and(eq(orders.id, lockedOrder.id), eq(orders.storeId, lockedOrder.storeId), eq(orders.status, lockedOrder.status)))
          .returning({ id: orders.id });
        if (!updated) return { kind: 'CONFLICT' as const };
        await tx.insert(notifications).values({
          storeId: lockedOrder.storeId,
          orderId: lockedOrder.id,
          recipientType: 'merchant',
          channel: 'web',
          title: `📞 طلب إلغاء من الزبون للطلب #${lockedOrder.orderNumber}`,
          body: `الزبون ${lockedOrder.customerName} (${lockedOrder.customerPhone}) يطلب إلغاء الطلب: ${note}`,
          status: 'sent',
          isRead: false,
        });
        return { kind: 'SENT' as const };
      });

      if (result.kind === 'NOT_FOUND' || result.kind === 'PHONE_MISMATCH') {
        res.status(404).json({ error: 'الطلب أو رقم الهاتف غير صحيح' });
        return;
      }
      if (result.kind === 'CLOSED') {
        res.status(400).json({ error: 'لا يمكن طلب إلغاء لطلب مكتمل أو ملغي' });
        return;
      }
      if (result.kind === 'DUPLICATE') {
        res.status(409).json({ error: 'تم إرسال طلب إلغاء لهذا الطلب مسبقاً' });
        return;
      }
      if (result.kind === 'CONFLICT') {
        res.status(409).json({ error: 'تغيرت حالة الطلب أثناء إرسال طلب الإلغاء؛ حدّث الصفحة وحاول مجدداً' });
        return;
      }
      if (result.kind === 'AUTO_CANCEL') {
        const cancelled = await updateOrderStatusTransaction({
          orderId: order.id,
          storeId: order.storeId,
          newStatus: 'rejected',
          changedBy: 'customer',
          note: `تم إلغاء الطلب من الزبون: ${note}`,
        });
        res.json({ ok: true, cancelled: true, orderNumber: cancelled.orderNumber, status: cancelled.status, message: 'تم إلغاء الطلب تلقائياً' });
        return;
      }
      res.json({ ok: true, message: 'تم إرسال طلب الإلغاء للتاجر بنجاح' });
    } catch (error) {
      console.error('Cancel request error:', error);
      res.status(409).json({ error: formatPgSaveError(error, 'تعذر إرسال طلب الإلغاء') });
    }
  });

  // Public cached Yemeni units endpoint
  let cachedUnits: Array<{ id: number; name: string }> | null = null;
  app.get('/api/units', async (_req: Request, res: Response) => {
    try {
      if (cachedUnits && cachedUnits.length > 0) {
        res.json({ units: cachedUnits });
        return;
      }
      const rows = await db
        .select({ id: units.id, name: units.name })
        .from(units)
        .orderBy(asc(units.id));
      cachedUnits = rows;
      res.json({ units: rows });
    } catch (error) {
      console.error('Load units error:', error);
      res.status(500).json({ error: 'تعذر تحميل الوحدات حالياً' });
    }
  });

  // Public cached Yemeni attributes & lazy per-category/per-product endpoints
  let cachedAttrsPayload: Array<{
    id: number;
    name: string;
    sortOrder: number;
    values: Array<{ id: number; value: string; sortOrder: number }>;
  }> | null = null;
  let cachedAttrsAt = 0;

  async function loadAllAttributesWithValues() {
    if (cachedAttrsPayload && Date.now() - cachedAttrsAt < 60_000) {
      return cachedAttrsPayload;
    }
    const [attrRows, valRows] = await Promise.all([
      db.select().from(attributes).orderBy(asc(attributes.sortOrder), asc(attributes.id)),
      db.select().from(attributeValues).orderBy(asc(attributeValues.sortOrder), asc(attributeValues.id)),
    ]);
    const valsByAttr = new Map<number, Array<{ id: number; value: string; sortOrder: number }>>();
    for (const v of valRows) {
      const list = valsByAttr.get(v.attributeId) || [];
      list.push({ id: v.id, value: v.value, sortOrder: v.sortOrder });
      valsByAttr.set(v.attributeId, list);
    }
    cachedAttrsPayload = attrRows.map((a) => ({
      id: a.id,
      name: a.name,
      sortOrder: a.sortOrder,
      values: valsByAttr.get(a.id) || [],
    }));
    cachedAttrsAt = Date.now();
    return cachedAttrsPayload;
  }

  function filterAttrValuesForStoreType(
    attrName: string,
    storeType: string,
    values: Array<{ id: number; value: string; sortOrder: number }>,
  ) {
    if (storeType === 'restaurant' && attrName === 'الحجم') {
      return values.filter((v) => ['صغير', 'وسط', 'كبير'].includes(v.value));
    }
    return values;
  }

  function buildVariantLabelFromAttrs(attrsMap: Record<string, string>): string {
    return Object.entries(attrsMap)
      .filter(([, v]) => String(v || '').trim().length > 0)
      .map(([k, v]) => `${k}: ${v}`)
      .join('، ');
  }

  app.get('/api/attributes', async (req: Request, res: Response) => {
    try {
      const storeType = String(req.query.storeType || '').trim();
      const all = await loadAllAttributesWithValues();
      const filtered = storeType
        ? all.map((a) => ({
            ...a,
            values: filterAttrValuesForStoreType(a.name, storeType, a.values),
          }))
        : all;
      res.json({ attributes: filtered });
    } catch (error) {
      console.error('Load attributes error:', error);
      res.status(500).json({ error: 'تعذر تحميل الخصائص حالياً' });
    }
  });

  // Lazy load ONLY attributes belonging to the opened category
  app.get(
    '/api/store/:identifier/category/:categoryId/attributes',
    async (req: Request, res: Response) => {
      try {
        const store = await findSingleStore(String(req.params.identifier || ''));
        if (!store) {
          res.status(404).json({ error: 'المتجر غير موجود' });
          return;
        }
        const categoryId = Number(req.params.categoryId);
        if (!Number.isSafeInteger(categoryId) || categoryId <= 0) {
          res.status(400).json({ error: 'معرّف القسم غير صالح' });
          return;
        }
        if (!(await routesTableExists('category_attributes').catch(() => false))) {
          res.json({ attributes: [] });
          return;
        }
        // A category ID is global, but its attributes must only be exposed
        // through the store that owns that category. Never trust the URL store
        // identifier alone when resolving a category relation.
        const catAttrRows = await db
          .select({ attributeId: categoryAttributes.attributeId })
          .from(categoryAttributes)
          .innerJoin(categories, eq(categoryAttributes.categoryId, categories.id))
          .where(and(
            eq(categoryAttributes.categoryId, categoryId),
            eq(categories.storeId, store.id),
          ))
          .catch(() => []);
        if (catAttrRows.length === 0) {
          res.json({ attributes: [] });
          return;
        }
        const wantedIds = new Set(catAttrRows.map((r) => r.attributeId));
        const all = await loadAllAttributesWithValues().catch(() => []);
        const result = all
          .filter((a) => wantedIds.has(a.id))
          .map((a) => ({
            ...a,
            values: filterAttrValuesForStoreType(a.name, store.storeType, a.values),
          }));
        res.json({ attributes: result });
      } catch (error) {
        console.error('Category attributes error:', error);
        res.status(500).json({ error: 'تعذر تحميل خصائص القسم' });
      }
    },
  );

  // Lazy load variants & relevant attributes for a single clicked product
  app.get(
    '/api/store/:identifier/product/:productId/variants',
    async (req: Request, res: Response) => {
      try {
        const store = await findSingleStore(String(req.params.identifier || ''));
        if (!store) {
          res.status(404).json({ error: 'المتجر غير موجود' });
          return;
        }
        const productId = Number(req.params.productId);
        if (!(await routesTableExists('product_variants').catch(() => false))) {
          res.json({ variants: [], attributes: [] });
          return;
        }
        const prodCheck = await pool.query(
          `SELECT id FROM public.products WHERE id = $1 AND store_id = $2 LIMIT 1`,
          [productId, store.id],
        );
        if (!prodCheck.rows?.[0]?.id) {
          res.status(404).json({ error: 'الصنف غير موجود' });
          return;
        }
        const vars = await db
          .select()
          .from(productVariants)
          .where(
            and(
              eq(productVariants.productId, productId),
              eq(productVariants.storeId, store.id),
              eq(productVariants.isActive, true),
            ),
          )
          .orderBy(asc(productVariants.id))
          .catch(() => []);

        const attrOrder: string[] = [];
        const attrValuesMap = new Map<string, string[]>();
        for (const v of vars) {
          const obj = (v.attributesJson || {}) as Record<string, string>;
          for (const [k, val] of Object.entries(obj)) {
            if (!val) continue;
            if (!attrValuesMap.has(k)) {
              attrOrder.push(k);
              attrValuesMap.set(k, []);
            }
            const arr = attrValuesMap.get(k)!;
            if (!arr.includes(val)) arr.push(val);
          }
        }

        res.json({
          productId,
          attributes: attrOrder.map((name) => ({
            name,
            values: attrValuesMap.get(name) || [],
          })),
          variants: vars.map((v) => ({
            id: v.id,
            label: v.label,
            attributes: v.attributesJson || {},
            price: Number(v.price || 0),
          })),
        });
      } catch (error) {
        console.error('Product variants error:', error);
        res.status(500).json({ error: 'تعذر تحميل خصائص الصنف' });
      }
    },
  );

  app.post('/api/track/:orderNumber/review', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'store-review', 5, 15 * 60 * 1000, 'تجاوزت عدد محاولات التقييم المسموح بها'))) return;
    try {
      const orderNum = String(req.params.orderNumber || '').trim().toUpperCase();
      const { rating, comment, customerPhone } = req.body as { rating?: number; comment?: string; customerPhone?: string };
      const numericRating = Number(rating);
      if (!Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
        res.status(400).json({ error: 'يرجى اختيار تقييم بين 1 و 5 نجوم' });
        return;
      }
      const cleanRating = Math.round(numericRating);
      const cleanComment = String(comment || '').trim().slice(0, 300);

      const [order] = await db.select().from(orders).where(eq(orders.orderNumber, orderNum)).limit(1);
      if (!order) {
        res.status(404).json({ error: 'الطلب غير موجود' });
        return;
      }
      if (order.status !== 'delivered') {
        res.status(409).json({ error: 'يمكن تقييم الطلب بعد تسليمه فقط', code: 'REVIEW_REQUIRES_DELIVERY' });
        return;
      }

      // Serialize submissions per order so concurrent retries cannot create duplicate reviews.
      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM orders WHERE id = ${order.id} FOR UPDATE`);
        const [lockedOrder] = await tx.select().from(orders).where(eq(orders.id, order.id)).limit(1);
        if (!lockedOrder || lockedOrder.status !== 'delivered') return { error: 'NOT_DELIVERED' as const };
        if (!isTrackingPhoneValid(lockedOrder.customerPhone, customerPhone)) return { error: 'PHONE_MISMATCH' as const };
        const [existing] = await tx.select({ id: reviews.id }).from(reviews).where(eq(reviews.orderId, lockedOrder.id)).limit(1);
        if (existing) return { duplicate: true as const };

        await tx.insert(reviews).values({
          storeId: lockedOrder.storeId,
          orderId: lockedOrder.id,
          customerName: lockedOrder.customerName,
          rating: cleanRating,
          comment: cleanComment,
        });

        const statsRes = await tx.execute(
          sql`SELECT AVG(rating)::numeric(3,2) AS avg_rating, COUNT(*)::int AS total_cnt FROM reviews WHERE store_id = ${lockedOrder.storeId}`,
        );
        const row = statsRes.rows[0] as { avg_rating?: string; total_cnt?: number };
        if (row) {
          await tx.update(stores).set({
            ratingAvg: row.avg_rating || '5.00',
            ratingCount: Number(row.total_cnt || 1),
          }).where(eq(stores.id, lockedOrder.storeId));
        }
        return { duplicate: false as const };
      });

      if ('error' in result && result.error === 'PHONE_MISMATCH') {
        res.status(403).json({ error: 'يرجى التحقق من رقم الهاتف المستخدم في الطلب' });
        return;
      }
      if ('error' in result && result.error === 'NOT_DELIVERED') {
        res.status(409).json({ error: 'يمكن تقييم الطلب بعد تسليمه فقط', code: 'REVIEW_REQUIRES_DELIVERY' });
        return;
      }
      if (result.duplicate) {
        res.status(409).json({ error: 'تم إرسال تقييم لهذا الطلب مسبقاً', code: 'REVIEW_ALREADY_SUBMITTED' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Review submit error:', error);
      res.status(500).json({ error: 'تعذر حفظ التقييم' });
    }
  });

  // ---------------------------------------------------------------------------
  // 4. Webhooks (WhatsApp, Instagram, Messenger, Telegram)
  // ---------------------------------------------------------------------------
  // Check WhatsApp linking status by phone number & Meta Cloud API webhook verification
  // Must be registered BEFORE /api/webhooks/:channel/:storeId so ':storeId' does not shadow 'by-number'
  app.get('/api/webhooks/whatsapp/by-number', async (req: Request, res: Response) => {
    try {
      const mode = req.query['hub.mode'];
      const token = String(req.query['hub.verify_token'] || req.query['token'] || '');
      const challenge = req.query['hub.challenge'];

      if (mode === 'subscribe') {
        const cfg = await getPlatformWhatsAppCloudConfig().catch(() => ({
          verifyToken: '',
          accessToken: '',
          phoneNumberId: '',
        }));
        if (cfg.verifyToken && token === cfg.verifyToken) {
          res.status(200).send(String(challenge || ''));
          return;
        }
        res.status(403).json({
          ok: false,
          linked: false,
          error: 'رمز التحقق (verify_token) غير مطابق لإعدادات المنصة',
        });
        return;
      }

      const rawPhone = String(req.query['phone'] || req.query['number'] || '').trim();
      if (rawPhone) {
        const matchedStore = await resolveStoreByWhatsAppNumber(rawPhone);
        res.status(200).json({
          ok: true,
          phone: rawPhone,
          linked: Boolean(matchedStore),
          storeId: matchedStore?.id ?? null,
          storeCode: matchedStore?.storeCode ?? null,
          storeName: matchedStore?.name ?? null,
          message: matchedStore
            ? `الرقم مربوط بمتجر ${matchedStore.name}${matchedStore.storeCode ? ` (${matchedStore.storeCode})` : ''}`
            : 'مش مربوط',
        });
        return;
      }

      let linkedChannels: Array<{ storeId: number; phoneNumberOrPageId: string; isActive: boolean }> = [];
      const hasBotChannelsRes = await pool
        .query(`SELECT to_regclass('public.bot_channels') AS tbl`)
        .catch(() => ({ rows: [{ tbl: null }] }));
      if (hasBotChannelsRes.rows?.[0]?.tbl) {
        const chanRows = await pool
          .query(
            `SELECT store_id, phone_number_or_page_id, is_active FROM public.bot_channels WHERE channel = 'whatsapp'`,
          )
          .catch(() => ({ rows: [] }));
        linkedChannels = chanRows.rows
          .map((r: { store_id: number; phone_number_or_page_id: string; is_active: boolean }) => ({
            storeId: Number(r.store_id),
            phoneNumberOrPageId: String(r.phone_number_or_page_id || ''),
            isActive: Boolean(r.is_active),
          }))
          .filter(
            (r: { storeId: number; phoneNumberOrPageId: string; isActive: boolean }) =>
              r.isActive && Boolean(r.phoneNumberOrPageId.trim()),
          );
      }

      const cfg = await getPlatformWhatsAppCloudConfig().catch(() => ({
        accessToken: '',
        phoneNumberId: '',
      }));
      const platformConfigured = Boolean(cfg.accessToken && cfg.phoneNumberId);
      const isLinked = linkedChannels.length > 0 || platformConfigured;

      res.status(200).json({
        ok: true,
        webhookActive: true,
        linked: isLinked,
        linkedChannelsCount: linkedChannels.length,
        platformConfigured,
        message:
          linkedChannels.length > 0
            ? `يوجد ${linkedChannels.length} قناة واتساب مربوطة`
            : platformConfigured
              ? 'منصة واتساب السحابية مربوطة وجاهزة'
              : 'مش مربوط',
      });
    } catch {
      res.status(200).json({
        ok: true,
        webhookActive: true,
        linked: false,
        linkedChannelsCount: 0,
        platformConfigured: false,
        message: 'مش مربوط',
      });
    }
  });

  app.post('/api/webhooks/whatsapp/by-number', async (req: Request, res: Response) => {
    try {
      if (!verifyMetaWebhookSignature(req, res)) return;
      const extracted = extractIncomingWhatsAppFields((req.body || {}) as Record<string, unknown>);
      if (!extracted) {
        res.json({ ok: true, ignored: true });
        return;
      }
      const targetStore = await resolveStoreByWhatsAppNumber(extracted.to);
      if (!targetStore) {
        res.status(404).json({ error: 'لا يوجد متجر مرتبط بهذا الرقم' });
        return;
      }
      const result = await processWhatsAppWebhook(
        targetStore.id,
        (req.body || {}) as Record<string, unknown>,
      );
      res.json({ ok: true, storeCode: targetStore.storeCode, result });
    } catch (error) {
      console.error('WhatsApp by-number webhook error:', error);
      res.status(500).json({ error: 'خطأ في معالجة رسالة الواتساب' });
    }
  });

  app.get('/api/webhooks/:channel/:storeId', async (req: Request, res: Response) => {
    const channel = String(req.params.channel);
    const rawId = String(req.params.storeId || '').trim();
    const matchedStore = /^\d+$/.test(rawId)
      ? (await db.select().from(stores).where(eq(stores.id, Number(rawId))).limit(1))[0]
      : await findSingleStore(rawId);
    if (!matchedStore) {
      res.sendStatus(404);
      return;
    }

    const mode = req.query['hub.mode'];
    const token = String(req.query['hub.verify_token'] || req.query['token'] || '');
    const challenge = req.query['hub.challenge'];

    const [row] = await db
      .select()
      .from(botChannels)
      .where(and(eq(botChannels.storeId, matchedStore.id), eq(botChannels.channel, channel)))
      .limit(1);

    if (mode === 'subscribe' && row && token === row.webhookVerifyToken) {
      res.status(200).send(String(challenge || ''));
      return;
    }
    if (!mode && row && token && token === row.webhookVerifyToken) {
      res.status(200).json({ ok: true, storeCode: matchedStore.storeCode, storeName: matchedStore.name });
      return;
    }
    res.sendStatus(403);
  });

  app.post('/api/webhooks/:channel/:storeId', async (req: Request, res: Response) => {
    try {
      const channel = String(req.params.channel);
      if (channel === 'whatsapp' || channel === 'instagram' || channel === 'messenger') {
        if (!verifyMetaWebhookSignature(req, res)) return;
      } else if (channel === 'telegram') {
        if (!verifyTelegramWebhookSecret(req, res)) return;
      }
      const rawId = String(req.params.storeId || '').trim();
      const matchedStore = /^\d+$/.test(rawId)
        ? (await db.select().from(stores).where(eq(stores.id, Number(rawId))).limit(1))[0]
        : await findSingleStore(rawId);
      if (!matchedStore) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }
      const storeId = matchedStore.id;

      if (channel === 'whatsapp') {
        const providedToken = String(req.query['token'] || req.headers['x-webhook-token'] || '');
        if (providedToken) {
          const [chanRow] = await db
            .select({ webhookVerifyToken: botChannels.webhookVerifyToken })
            .from(botChannels)
            .where(and(eq(botChannels.storeId, storeId), eq(botChannels.channel, 'whatsapp')))
            .limit(1);
          if (chanRow && chanRow.webhookVerifyToken && providedToken !== chanRow.webhookVerifyToken) {
            res.status(403).json({ error: 'كود ربط الويب هوك غير صحيح' });
            return;
          }
        }
        const result = await processWhatsAppWebhook(storeId, req.body);
        res.json({ ok: true, storeCode: matchedStore.storeCode, result });
        return;
      }
      if (channel === 'instagram') {
        const result = await processInstagramWebhook(storeId, req.body);
        res.json({ ok: true, result });
        return;
      }
      if (channel === 'messenger') {
        const result = await processMessengerWebhook(storeId, req.body);
        res.json({ ok: true, result });
        return;
      }
      if (channel === 'telegram') {
        const cb = (req.body as { callback_query?: { data?: string } })?.callback_query;
        if (cb?.data) {
          const [action, ordIdStr] = cb.data.split(':');
          const ordId = Number(ordIdStr);
          if (ordId && (action === 'accept' || action === 'reject')) {
            await updateOrderStatusTransaction({
              orderId: ordId,
              storeId,
              newStatus: action === 'accept' ? 'accepted' : 'rejected',
              changedBy: 'telegram',
            });
          }
        }
        res.json({ ok: true });
        return;
      }

      res.status(400).json({ error: 'قناة غير مدعومة' });
    } catch (error) {
      console.error('Webhook processing error:', error);
      res.status(500).json({ error: 'خطأ في معالجة الويب هوك' });
    }
  });

  // Platform Super Admin WhatsApp Webhook via UltraMsg (handles قبول / رفض / 1 / 2 replies from 771303316)
  app.get('/api/webhooks/admin-whatsapp', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, provider: 'ultramsg' });
  });

  app.post('/api/webhooks/admin-whatsapp', async (req: Request, res: Response) => {
    try {
      const webhookSecret = process.env['ULTRAMSG_WEBHOOK_SECRET'] || '';
      if (!webhookSecret) {
        res.status(503).json({ error: 'ULTRAMSG_WEBHOOK_SECRET غير مضبوط؛ تم إيقاف Webhook حفاظاً على الأمان' });
        return;
      }
      const provided = String(req.headers['x-webhook-secret'] || req.query['secret'] || '');
      const sigBuf = Buffer.from(provided);
      const expBuf = Buffer.from(webhookSecret);
      if (!provided || sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        res.sendStatus(403);
        return;
      }

      const body = req.body as Record<string, unknown>;
      // Support UltraMsg format: { event_type: "message_received", data: { from: "967771303316@c.us", body: "قبول 3" } }
      const ultraData =
        body?.data && typeof body.data === 'object'
          ? (body.data as Record<string, unknown>)
          : null;

      let rawFrom = '';
      let rawText = '';
      let actionId = '';

      if (ultraData && ultraData.from !== undefined) {
        rawFrom = String(ultraData.from || '').replace(/@c\.us$/i, '');
        rawText = String(ultraData.body || '').trim();
      } else {
        // Fallback support for structured button payloads
        const entry = Array.isArray(body?.entry) ? (body.entry[0] as Record<string, unknown>) : null;
        const changes =
          entry && Array.isArray(entry.changes)
            ? (entry.changes[0] as Record<string, unknown>)
            : null;
        const value = changes?.value as Record<string, unknown> | undefined;
        const msg = Array.isArray(value?.messages)
          ? (value.messages[0] as Record<string, unknown>)
          : null;
        if (!msg) {
          res.json({ ok: true, ignored: true });
          return;
        }
        rawFrom = String(msg.from || '');
        const interactive = msg.interactive as Record<string, unknown> | undefined;
        const btnReply = interactive?.button_reply as Record<string, unknown> | undefined;
        actionId = String(btnReply?.id || '');
        const textObj = msg.text as Record<string, unknown> | undefined;
        rawText = String(textObj?.body || '').trim();
      }

      const normalizedFrom = normalizeYemenPhone(rawFrom) || '';
      if (!normalizedFrom || !(SUPER_ADMIN_PHONES as readonly string[]).includes(normalizedFrom)) {
        res.status(403).json({ error: 'غير مصرح — هذا الإجراء خاص بواتساب الأدمن الرئيسي فقط' });
        return;
      }

      let action: 'approve' | 'reject' | null = null;
      let accountId: number | null = null;

      const btnMatch = /^(approve|reject)_merchant_(\d+)$/.exec(actionId);
      if (btnMatch) {
        action = btnMatch[1] as 'approve' | 'reject';
        accountId = Number(btnMatch[2]);
      } else if (rawText) {
        const approveMatch = /^(?:قبول|موافقة|approve|1)(?:\s+#?(\d+))?$/i.exec(rawText);
        const rejectMatch = /^(?:رفض|reject|2)(?:\s+#?(\d+))?$/i.exec(rawText);
        if (approveMatch) {
          action = 'approve';
          accountId = approveMatch[1]
            ? Number(approveMatch[1])
            : await getLatestPendingMerchantAccountId();
        } else if (rejectMatch) {
          action = 'reject';
          accountId = rejectMatch[1]
            ? Number(rejectMatch[1])
            : await getLatestPendingMerchantAccountId();
        }
      }

      if (!action || !accountId) {
        res.json({ ok: true, ignored: true });
        return;
      }

      const updated = await processSuperAdminMerchantDecision({
        accountId,
        action,
        actorIdentifier: `ultramsg:${normalizedFrom}`,
      });

      const confirmText = updated
        ? action === 'approve'
          ? `✅ تم قبول التاجر ${updated.name} (${updated.phone || updated.email || updated.username}) وتفعيل حسابه.`
          : `⛔ تم رفض طلب التاجر ${updated.name} (${updated.phone || updated.email || updated.username}).`
        : 'لم يتم العثور على طلب تسجيل تاجر معلق.';

      await sendAdminWhatsAppText(confirmText);
      res.json({ ok: true, provider: 'ultramsg', action, accountId, updated: Boolean(updated), confirmText });
    } catch (error) {
      console.error('Admin WhatsApp UltraMsg webhook error:', error);
      res.status(500).json({ error: 'خطأ في معالجة إشعار واتساب الأدمن' });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. Merchant / Store Owner Dashboard Routes (/api/merchant/store/:storeId/*)
  // ---------------------------------------------------------------------------
  app.get('/api/merchant/store/:storeId/overview', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const storeId = Number(req.params.storeId);
      const access = await ensureMerchantStoreAccess(req, storeId);
      if (!access.allowed) {
        res.status(403).json({ error: 'غير مصرح 🚫' });
        return;
      }

      const canSeeProfits = true;
      const canSeeProducts = true;
      const canSeeCategories = true;
      const canSeeWhatsapp = true;
      const canSeeOrders = true;
      const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
      if (!store) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }
      if (store.emergencyLocked && !access.isSuperAdmin) {
        res.status(423).json({ error: 'تم قفل المتجر مؤقتاً بزر الطوارئ من الإدارة 🔒' });
        return;
      }

      const [
        storeOrders,
        storeCats,
        storeProds,
          allUnitsRows,
        storeExpenses,
        storeRevenues,
        storeCoupons,
        storeNotifs,
        storeSocials,
        channels,
        storeCustomers,
        storeBotFlows,
      ] = await Promise.all([
        db.select().from(orders).where(eq(orders.storeId, storeId)).orderBy(desc(orders.createdAt)).limit(100),
        db.select().from(categories).where(eq(categories.storeId, storeId)).orderBy(categories.sortOrder),
        db.select().from(products).where(eq(products.storeId, storeId)).orderBy(products.categoryId, products.id),
        db.select({ id: units.id, name: units.name }).from(units).orderBy(asc(units.id)),
        db.select().from(expenses).where(eq(expenses.storeId, storeId)).orderBy(desc(expenses.createdAt)),
        db.select().from(revenues).where(eq(revenues.storeId, storeId)).orderBy(desc(revenues.createdAt)),
        db.select().from(coupons).where(eq(coupons.storeId, storeId)).orderBy(desc(coupons.id)),
        db
          .select()
          .from(notifications)
          .where(and(eq(notifications.storeId, storeId), eq(notifications.recipientType, 'merchant')))
          .orderBy(desc(notifications.createdAt))
          .limit(40),
        db.select().from(storeSocialLinks).where(eq(storeSocialLinks.storeId, storeId)),
        db.select().from(botChannels).where(eq(botChannels.storeId, storeId)),
        db.select().from(customers).where(eq(customers.storeId, storeId)).orderBy(desc(customers.totalSpent)).limit(50),
        db.select().from(botFlows).where(eq(botFlows.storeId, storeId)),
      ]);

      const [prodRatingsRes, prodSalesRes, catAttrsRows, storeVarsRows, allAttrsPayload] = await Promise.all([
        db.execute(sql`SELECT product_id, AVG(rating)::numeric(3,2) AS avg_rating, COUNT(*)::int AS cnt FROM product_ratings WHERE store_id = ${storeId} GROUP BY product_id`).catch(() => ({ rows: [] })),
        db.execute(sql`SELECT oi.product_id, COALESCE(SUM(oi.quantity), 0)::int AS sales_cnt FROM order_items oi INNER JOIN orders o ON o.id = oi.order_id WHERE o.store_id = ${storeId} AND o.status <> 'rejected' AND oi.product_id IS NOT NULL GROUP BY oi.product_id`).catch(() => ({ rows: [] })),
        storeCats.length > 0 ? db.select({ categoryId: categoryAttributes.categoryId, attributeId: categoryAttributes.attributeId }).from(categoryAttributes).where(inArray(categoryAttributes.categoryId, storeCats.map((c) => c.id))) : Promise.resolve([]),
        db.select().from(productVariants).where(and(eq(productVariants.storeId, storeId), eq(productVariants.isActive, true))).orderBy(asc(productVariants.id)),
        loadAllAttributesWithValues(),
      ]);

      const catAttrMap: Record<number, number[]> = {};
      for (const ca of catAttrsRows) {
        if (!catAttrMap[ca.categoryId]) catAttrMap[ca.categoryId] = [];
        catAttrMap[ca.categoryId].push(ca.attributeId);
      }

      const varsByProdMap = new Map<
        number,
        Array<{
          id: number;
          label: string;
          attributes: Record<string, string>;
          price: number;
          isActive: boolean;
        }>
      >();
      for (const v of storeVarsRows) {
        const list = varsByProdMap.get(v.productId) || [];
        list.push({
          id: v.id,
          label: v.label,
          attributes: (v.attributesJson || {}) as Record<string, string>,
          price: Number(v.price || 0),
          isActive: v.isActive,
        });
        varsByProdMap.set(v.productId, list);
      }

      const ovRatingMap = new Map<number, { avg: number; count: number }>();
      for (const r of prodRatingsRes.rows as Array<{ product_id: number; avg_rating: string; cnt: number }>) {
        ovRatingMap.set(Number(r.product_id), { avg: Number(r.avg_rating || 0), count: Number(r.cnt || 0) });
      }
      const ovSalesMap = new Map<number, number>();
      for (const s of prodSalesRes.rows as Array<{ product_id: number; sales_cnt: number }>) {
        ovSalesMap.set(Number(s.product_id), Number(s.sales_cnt || 0));
      }

      const enrichedStoreProds = storeProds;
      const botSettings: Record<string, string> = { ...DEFAULT_BOT_SETTINGS };
      for (const row of storeBotFlows) {
        if (row.step in botSettings && row.messageTemplateAr.trim()) {
          botSettings[row.step] = row.messageTemplateAr;
        }
      }
      const todayKey = new Date().toISOString().slice(0, 10);
      const totalRevenue = storeRevenues.reduce((sum, r) => sum + Number(r.amount || 0), 0);
      const grossProfit = storeRevenues.reduce((sum, r) => sum + Number(r.profit || 0), 0);
      const totalExpenses = storeExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
      const netProfit = grossProfit - totalExpenses;
      const todaySales = storeRevenues
        .filter((r) => r.createdAt && new Date(r.createdAt).toISOString().slice(0, 10) === todayKey)
        .reduce((sum, r) => sum + Number(r.amount || 0), 0);
      const todayExpenses = storeExpenses
        .filter((e) => e.createdAt && new Date(e.createdAt).toISOString().slice(0, 10) === todayKey)
        .reduce((sum, e) => sum + Number(e.amount || 0), 0);
      const todayOrdersCount = storeOrders.filter(
        (o) => o.createdAt && new Date(o.createdAt).toISOString().slice(0, 10) === todayKey,
      ).length;

      res.json({
        store: {
          ...store,
          ...(!access.isOwner && !access.isSuperAdmin ? { ownerEmail: null, ownerUid: null, ownerPhone: null } : {}),
          ...(canSeeProfits ? {} : { walletNumbersJson: {}, walletNumber: null, walletType: null }),
          ...(canSeeWhatsapp ? {} : { notifyTelegramChatId: null, notifyWhatsappPhone: null, notifySmsPhone: null }),
          deliveryFee: Number(store.deliveryFee),
          minOrder: Number(store.minOrder),
          walletNumbersJson: canSeeProfits ? (store.walletNumbersJson || {}) : {},
          ratingAvg: Number(store.ratingAvg || 0),
          ratingCount: Number(store.ratingCount || 0),
        },
        accessRole: 'owner',
        orders: canSeeOrders ? storeOrders.map((o) => {
          const { profit: _hiddenProfit, ...safeOrder } = o;
          const safeItems = Array.isArray(o.items)
            ? o.items.map((item) => {
                if (canSeeProfits) return item;
                const { costPrice: _hiddenItemCost, ...publicItem } = item;
                return publicItem;
              })
            : [];
          return {
            ...safeOrder,
            items: safeItems,
            subtotal: Number(o.subtotal),
            deliveryFee: Number(o.deliveryFee),
            discount: Number(o.discount),
            total: Number(o.total),
            ...(canSeeProfits ? { profit: Number(o.profit) } : {}),
          };
        }) : [],
        categories: canSeeCategories ? storeCats.map((c) => ({
          ...c,
          attributeIds: catAttrMap[c.id] || [],
        })) : [],
        attributes: allAttrsPayload.map((a) => ({
          ...a,
          values: filterAttrValuesForStoreType(a.name, store.storeType, a.values),
        })),
        categoryAttributeMap: catAttrMap,
        units: allUnitsRows,
        products: canSeeProducts ? enrichedStoreProds.map((p) => {
          const rs = ovRatingMap.get(p.id);
          const pVars = varsByProdMap.get(p.id) || [];
          const hasVars = pVars.length > 0;
          const safeProduct = canSeeProfits ? p : (({ costPrice: _hiddenCostPrice, ...rest }) => rest)(p);
          return {
            ...safeProduct,
            hasVariants: hasVars,
            variants: pVars,
            price: p.price !== null ? Number(p.price) : 0,
            oldPrice: p.oldPrice ? Number(p.oldPrice) : null,
            ...(canSeeProfits ? { costPrice: Number(p.costPrice) } : {}),
            ratingAvg: rs ? rs.avg : 0,
            ratingCount: rs ? rs.count : 0,
            salesCount: ovSalesMap.get(p.id) || 0,
          };
        }) : [],
        expenses: canSeeProfits ? storeExpenses.map((e) => ({ ...e, amount: Number(e.amount) })) : [],
        revenues: canSeeProfits ? storeRevenues.map((r) => ({ ...r, amount: Number(r.amount), profit: Number(r.profit) })) : [],
        coupons: access.isOwner || access.isSuperAdmin ? storeCoupons : [],
        notifications: access.isOwner || access.isSuperAdmin || canSeeOrders ? storeNotifs : [],
        socialLinks: storeSocials,
        botChannels: canSeeWhatsapp ? channels.map((c) => ({
          id: c.id,
          storeId: c.storeId,
          channel: c.channel,
          phoneNumberOrPageId: c.phoneNumberOrPageId,
          hasAccessToken: Boolean(c.accessTokenEncrypted),
          maskedToken: maskEncryptedToken(c.accessTokenEncrypted),
          hasWebhookVerifyToken: Boolean(c.webhookVerifyToken),
          displayName: c.displayName,
          isActive: c.isActive,
          isBotOn: c.isBotOn,
          testMode: c.testMode,
        })) : [],
        botSettings: canSeeWhatsapp ? botSettings : {},
        customers: canSeeOrders ? storeCustomers : [],
        accounting: canSeeProfits ? {
          totalRevenue,
          grossProfit,
          totalExpenses,
          netProfit,
          todaySales,
          todayOrdersCount,
          todayProfit: todaySales - todayExpenses,
        } : { todayOrdersCount: canSeeOrders ? todayOrdersCount : 0 },
      });
    } catch (error) {
      console.error('Merchant overview error:', error);
      res.status(500).json({ error: 'تعذر تحميل لوحة المتجر' });
    }
  });

  app.patch('/api/merchant/store/:storeId/settings', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      const access = await ensureMerchantStoreAccess(req, storeId);
      if (!access.allowed) {
        res.status(403).json({ error: 'غير مصرح 🚫' });
        return;
      }

      const [existingStore] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
      if (!existingStore) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }
      if (existingStore.emergencyLocked && !access.isSuperAdmin) {
        res.status(423).json({ error: 'المتجر مقفل مؤقتاً بزر الطوارئ 🔒' });
        return;
      }

      const b = req.body as Record<string, unknown>;
            const walletNumbersJson =
        b.walletNumbersJson && typeof b.walletNumbersJson === 'object'
          ? (b.walletNumbersJson as Record<string, string>)
          : undefined;

      const requestedStoreType =
        b.storeType !== undefined ? String(b.storeType).trim() : undefined;
      let validStoreType: string | undefined = undefined;
      if (requestedStoreType) {
        if (STORE_TYPES.some((t) => t.key === requestedStoreType)) {
          validStoreType = requestedStoreType;
        } else {
          const [customSec] = await db
            .select({ key: globalSectors.key })
            .from(globalSectors)
            .where(eq(globalSectors.key, requestedStoreType))
            .limit(1);
          if (customSec) validStoreType = customSec.key;
        }
      }

      if (b.name !== undefined) {
        const cleanNextName = String(b.name).trim();
        if (cleanNextName.length < 2) {
          res.status(400).json({ error: 'اسم المتجر قصير جداً' });
          return;
        }
        const [dupStore] = await db
          .select({ id: stores.id })
          .from(stores)
          .where(sql`LOWER(TRIM(${stores.name})) = LOWER(TRIM(${cleanNextName})) AND ${stores.id} <> ${storeId}`)
          .limit(1);
        if (dupStore) {
          res.status(409).json({ error: `اسم المتجر "${cleanNextName}" مستخدم بالفعل` });
          return;
        }
      }

      const rawOwnerPhone =
        b.ownerPhone !== undefined && (access.isSuperAdmin || access.isOwner)
          ? String(b.ownerPhone).trim()
          : undefined;
      if (rawOwnerPhone !== undefined && rawOwnerPhone !== '') {
        if (!normalizeYemenPhone(rawOwnerPhone)) {
          res.status(400).json({ error: INVALID_YEMEN_PHONE_MSG });
          return;
        }
      }
      const normalizedOwnerPhone =
        rawOwnerPhone !== undefined && rawOwnerPhone !== ''
          ? normalizeYemenPhone(rawOwnerPhone) || existingStore.ownerPhone
          : undefined;

      const requestedStatus =
        b.status !== undefined &&
        access.isSuperAdmin &&
        (b.status === 'active' || b.status === 'pending' || b.status === 'suspended')
          ? b.status
          : undefined;

      const [updated] = await db
        .update(stores)
        .set({
          name: b.name !== undefined ? String(b.name).trim() : undefined,
          storeType: validStoreType,
          ownerPhone: normalizedOwnerPhone,
          status: requestedStatus,
          description: b.description !== undefined ? String(b.description) : undefined,
          logoUrl: b.logoUrl !== undefined ? String(b.logoUrl) : undefined,
          coverUrl: b.coverUrl !== undefined ? String(b.coverUrl) : undefined,
          phone: b.phone !== undefined ? String(b.phone).trim() : undefined,
          whatsapp: b.whatsapp !== undefined ? String(b.whatsapp).trim() : undefined,
          address: b.address !== undefined ? String(b.address).trim() : undefined,
          locationUrl: b.locationUrl !== undefined ? sanitizeSafeExternalUrl(b.locationUrl) : undefined,
          deliveryFee: b.deliveryFee !== undefined ? String(Number(b.deliveryFee)) : undefined,
          minOrder: b.minOrder !== undefined ? String(Number(b.minOrder)) : undefined,
          deliveryTimeText: b.deliveryTimeText !== undefined ? String(b.deliveryTimeText) : undefined,
          isOpen: b.isOpen !== undefined ? Boolean(b.isOpen) : undefined,
          botEnabled: b.botEnabled !== undefined ? Boolean(b.botEnabled) : undefined,
          appEnabled: b.appEnabled !== undefined ? Boolean(b.appEnabled) : undefined,
          openingTime: b.openingTime !== undefined ? String(b.openingTime) : undefined,
          closingTime: b.closingTime !== undefined ? String(b.closingTime) : undefined,
          walletEnabled: b.walletEnabled !== undefined ? Boolean(b.walletEnabled) : undefined,
          walletType: b.walletType !== undefined ? String(b.walletType) : undefined,
          walletNumber: b.walletNumber !== undefined ? String(b.walletNumber) : undefined,
          walletNumbersJson,
          notifyTelegramChatId:
            b.notifyTelegramChatId !== undefined ? String(b.notifyTelegramChatId) : undefined,
          notifyWhatsappPhone:
            b.notifyWhatsappPhone !== undefined ? String(b.notifyWhatsappPhone) : undefined,
          notifySmsPhone: b.notifySmsPhone !== undefined ? String(b.notifySmsPhone) : undefined,
          notifyCallEnabled:
            b.notifyCallEnabled !== undefined ? Boolean(b.notifyCallEnabled) : undefined,
          testMode: b.testMode !== undefined ? Boolean(b.testMode) : undefined,
        })
        .where(eq(stores.id, storeId))
        .returning();

      if (normalizedOwnerPhone && normalizedOwnerPhone !== existingStore.ownerPhone) {
        await db
          .update(merchantAccounts)
          .set({ phone: normalizedOwnerPhone })
          .where(and(eq(merchantAccounts.storeId, storeId), eq(merchantAccounts.role, 'owner')))
          .catch(() => {});
      }

      if (Array.isArray(b.socialLinks)) {
        await db.delete(storeSocialLinks).where(eq(storeSocialLinks.storeId, storeId));
        const validLinks = (b.socialLinks as Array<{ platform: string; url: string; isActive?: boolean }>)
          .map((l) => ({
            platform: String(l.platform || '').trim(),
            url: sanitizeSafeExternalUrl(l.url),
            isActive: l.isActive ?? true,
          }))
          .filter((l) => l.platform && l.url);
        if (validLinks.length > 0) {
          await db.insert(storeSocialLinks).values(
            validLinks.map((l) => ({
              storeId,
              platform: l.platform,
              url: l.url,
              isActive: l.isActive,
            })),
          );
        }
      }

      const changedFields: string[] = [];
      if (b.name !== undefined && String(b.name).trim() !== existingStore.name) {
        changedFields.push(`الاسم (${updated.name})`);
      }
      if (b.phone !== undefined && String(b.phone).trim() !== existingStore.phone) {
        changedFields.push(`الهاتف (${updated.phone || 'محذوف'})`);
      }
      if (b.whatsapp !== undefined && String(b.whatsapp).trim() !== existingStore.whatsapp) {
        changedFields.push(`واتساب (${updated.whatsapp || 'محذوف'})`);
      }
      if (b.address !== undefined && String(b.address).trim() !== existingStore.address) {
        changedFields.push(`العنوان (${updated.address || 'محذوف'})`);
      }
      if (b.locationUrl !== undefined && sanitizeSafeExternalUrl(b.locationUrl) !== existingStore.locationUrl) {
        changedFields.push('رابط الموقع');
      }
      if (
        (b.openingTime !== undefined && String(b.openingTime) !== existingStore.openingTime) ||
        (b.closingTime !== undefined && String(b.closingTime) !== existingStore.closingTime)
      ) {
        changedFields.push(`وقت الدوام (${updated.openingTime} - ${updated.closingTime})`);
      }
      if (b.isOpen !== undefined && Boolean(b.isOpen) !== existingStore.isOpen) {
        changedFields.push(`الحالة (${updated.isOpen ? 'مفتوح' : 'مغلق'})`);
      }
      if (b.deliveryFee !== undefined && String(Number(b.deliveryFee)) !== String(existingStore.deliveryFee)) {
        changedFields.push(`رسوم التوصيل (${updated.deliveryFee} ريال)`);
      }
      if (b.minOrder !== undefined && String(Number(b.minOrder)) !== String(existingStore.minOrder)) {
        changedFields.push(`الحد الأدنى (${updated.minOrder} ريال)`);
      }
      if (Array.isArray(b.socialLinks)) {
        changedFields.push('روابط التواصل (واتساب / انستقرام / فيسبوك / تيك توك)');
      }
      if (walletNumbersJson !== undefined) {
        changedFields.push('أرقام المحافظ');
      }

      const details =
        changedFields.length > 0
          ? `تحديث بيانات المتجر: ${changedFields.join('، ')}`
          : `تحديث بيانات المتجر (${updated.name})`;

      const sync = await syncAuditToMerchantWhatsApp({
        storeId,
        actorIdentifier: access.actor,
        actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
        action: 'STORE_SETTINGS_UPDATED',
        targetType: 'store',
        targetId: updated.storeCode,
        details,
      });

      await syncStoreToSupabase({
        id: updated.id,
        storeCode: updated.storeCode,
        storeType: updated.storeType,
        name: updated.name,
        whatsapp: updated.whatsapp || updated.ownerPhone || updated.phone,
        emergencyLocked: updated.emergencyLocked,
        status: updated.status,
        createdAt: updated.createdAt,
      }).catch(() => {});

      const responseStore = access.isOwner || access.isSuperAdmin
        ? updated
        : {
            ...updated,
            ownerEmail: null,
            ownerUid: null,
            ownerPhone: null,
            walletNumbersJson: {},
            walletNumber: null,
            walletType: null,
            notifyTelegramChatId: null,
            notifyWhatsappPhone: null,
            notifySmsPhone: null,
            notifyCallEnabled: null,
            testMode: null,
          };
      res.json({ store: responseStore, whatsappSyncStatus: sync.whatsappStatus, message: 'تم الحفظ بنجاح' });
    } catch (error) {
      console.error('Update store settings error:', error);
      res.status(500).json({ error: formatPgSaveError(error, 'خطأ في حفظ إعدادات المتجر') });
    }
  });

  app.post(
    '/api/merchant/store/:storeId/orders/:orderId/status',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const orderId = Number(req.params.orderId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        const body = (req.body || {}) as { status?: unknown; note?: unknown };
        const allowedStatuses = ['received', 'accepted', 'preparing', 'on_the_way', 'delivered', 'rejected'] as const;
        if (typeof body.status !== 'string' || !allowedStatuses.includes(body.status as (typeof allowedStatuses)[number])) {
          res.status(400).json({ error: 'حالة الطلب المرسلة غير صالحة' });
          return;
        }
        const status = body.status as (typeof allowedStatuses)[number];
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : undefined;

        const order = await updateOrderStatusTransaction({
          orderId,
          storeId,
          newStatus: status,
          changedBy: access.actor,
          note,
        });

        await syncAuditToMerchantWhatsApp({
          storeId,
          actorIdentifier: access.actor,
          actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
          action: 'ORDER_STATUS_UPDATED',
          targetType: 'order',
          targetId: order.orderNumber,
          details: `تغيير حالة الطلب #${order.orderNumber} إلى ${orderStatusLabelAr(status)}`,
          skipAudit: true,
        });

        let responseOrder = order;
                res.json({ order: responseOrder, message: 'تم الحفظ بنجاح' });
      } catch (error) {
        const message = formatPgSaveError(error, 'خطأ في تحديث حالة الطلب');
        res.status(400).json({ error: message });
      }
    },
  );

  app.post(
    '/api/merchant/store/:storeId/orders/:orderId/payment-confirm',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const orderId = Number(req.params.orderId);
        if (!Number.isSafeInteger(storeId) || storeId <= 0 || !Number.isSafeInteger(orderId) || orderId <= 0) {
          res.status(400).json({ error: 'معرّف المتجر أو الطلب غير صالح' });
          return;
        }
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        const oCols = await getRoutesTableCols('orders', false);
        const sets = [`payment_status = 'paid'`];
        if (oCols.has('updated_at')) sets.push(`updated_at = NOW()`);
        const pick = ['id', 'order_number', 'store_id', 'payment_status'].filter((c) => oCols.has(c));
        const updRes = await pool.query<Record<string, unknown>>(
          `UPDATE public.orders SET ${sets.join(', ')} WHERE id = $1 AND store_id = $2 AND status <> 'rejected' AND payment_status IS DISTINCT FROM 'paid' RETURNING ${pick.join(', ')}`,
          [orderId, storeId],
        );
        const updated = updRes.rows?.[0]
          ? {
              id: Number(updRes.rows[0].id),
              orderNumber: String(updRes.rows[0].order_number || `#${orderId}`),
              storeId: Number(updRes.rows[0].store_id || storeId),
              paymentStatus: String(updRes.rows[0].payment_status || 'paid'),
            }
          : null;

        if (updated) {
          await syncAuditToMerchantWhatsApp({
            storeId,
            actorIdentifier: access.actor,
            actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
            action: 'ORDER_PAYMENT_CONFIRMED',
            targetType: 'order',
            targetId: updated.orderNumber,
            details: `تأكيد استلام حوالة الطلب #${updated.orderNumber}`,
          }).catch(() => {});
        }

        res.json({ order: updated, message: 'تم الحفظ بنجاح' });
      } catch (error) {
        console.error('Confirm payment error:', error);
        res.status(500).json({ error: formatPgSaveError(error, 'خطأ في تأكيد الدفع') });
      }
    },
  );

  // Merchant Add Product (name + compressed image + price in YER + quantity) — strictly scoped to own store
  // ---------------------------------------------------------------------------
  // 3-Level Catalog Management (Section -> Product Group -> Product)
  // ---------------------------------------------------------------------------
  app.post('/api/merchant/store/:storeId/categories', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      const access = await ensureMerchantStoreAccess(req, storeId);
      if (!access.allowed) {
        res.status(403).json({ error: 'غير مصرح 🚫' });
        return;
      }

      const b = req.body as {
        name?: string;
        emoji?: string;
        parentId?: number | null;
        attributeIds?: number[];
      };
      const cleanName = String(b.name || '').trim().slice(0, 80);
      if (cleanName.length < 2) {
        res.status(400).json({ error: 'يرجى كتابة اسم القسم أو المجموعة' });
        return;
      }

      const rawParentId = b.parentId !== undefined && b.parentId !== null ? Number(b.parentId) : null;
      let resolvedParentId: number | null = null;
      let resolvedLevel = 1;

      if (rawParentId && rawParentId > 0) {
        const [parentRow] = await db
          .select()
          .from(categories)
          .where(and(eq(categories.id, rawParentId), eq(categories.storeId, storeId)))
          .limit(1);
        if (!parentRow || Number(parentRow.level || 1) !== 1) {
          res.status(400).json({ error: 'القسم الرئيسي غير موجود في متجرك' });
          return;
        }
        resolvedParentId = parentRow.id;
        resolvedLevel = 2;
      }

      const existingCats = await db
        .select({ sortOrder: categories.sortOrder })
        .from(categories)
        .where(eq(categories.storeId, storeId));
      const nextSort = existingCats.reduce((max, c) => Math.max(max, c.sortOrder || 0), 0) + 1;

      const [created] = await db
        .insert(categories)
        .values({
          storeId,
          parentId: resolvedParentId,
          level: resolvedLevel,
          name: cleanName,
          emoji: String(b.emoji || (resolvedLevel === 1 ? '🗂️' : '📦')).trim().slice(0, 8),
          colorHex: '#075E54',
          bgHex: '#F0F2F5',
          imageUrl: '',
          sortOrder: nextSort,
          isActive: true,
        })
        .returning();

      const attrIds = Array.isArray(b.attributeIds)
        ? Array.from(new Set(b.attributeIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)))
        : [];
      if (attrIds.length > 0) {
        await db
          .insert(categoryAttributes)
          .values(attrIds.map((attributeId) => ({ categoryId: created.id, attributeId })))
          .onConflictDoNothing();
      }

      await syncCategoryToSupabase({
        id: created.id,
        storeId: created.storeId,
        name: created.name,
        emoji: created.emoji,
        sortOrder: created.sortOrder,
      }).catch(() => {});

      res.status(201).json({
        category: { ...created, attributeIds: attrIds },
        message: 'تم الحفظ بنجاح',
      });
    } catch (error) {
      console.error('Create category error:', error);
      res.status(500).json({ error: 'تعذر حفظ القسم حالياً' });
    }
  });

  app.patch(
    '/api/merchant/store/:storeId/categories/:categoryId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const categoryId = Number(req.params.categoryId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        
        const [existing] = await db
          .select()
          .from(categories)
          .where(and(eq(categories.id, categoryId), eq(categories.storeId, storeId)))
          .limit(1);
        if (!existing) {
          res.status(404).json({ error: 'العنصر غير موجود في متجرك' });
          return;
        }

        const b = req.body as {
          name?: string;
          emoji?: string;
          parentId?: number | null;
          imageUrl?: string;
          isActive?: boolean;
          attributeIds?: number[];
        };
        const nextName = b.name !== undefined ? String(b.name).trim().slice(0, 80) : undefined;
        if (nextName !== undefined && nextName.length < 2) {
          res.status(400).json({ error: 'الاسم قصير جداً' });
          return;
        }

        let nextImageUrl: string | undefined = undefined;
        if (b.imageUrl !== undefined) {
          const cleanImg = String(b.imageUrl || '').trim();
          nextImageUrl = cleanImg ? compressUnsplashThumb(cleanImg) : '';
        }

        let nextParentId: number | null | undefined = undefined;
        let nextLevel: number | undefined = undefined;
        if (b.parentId !== undefined && Number(existing.level || 1) === 2) {
          const pid = b.parentId ? Number(b.parentId) : null;
          if (pid && pid !== categoryId) {
            const [parentRow] = await db
              .select()
              .from(categories)
              .where(and(eq(categories.id, pid), eq(categories.storeId, storeId)))
              .limit(1);
            if (!parentRow || Number(parentRow.level || 1) !== 1) {
              res.status(400).json({ error: 'القسم الرئيسي غير موجود في متجرك' });
              return;
            }
            nextParentId = parentRow.id;
            nextLevel = 2;
          }
        }

        const [updated] = await db
          .update(categories)
          .set({
            name: nextName,
            emoji: b.emoji !== undefined ? String(b.emoji).trim().slice(0, 8) : undefined,
            imageUrl: nextImageUrl,
            isActive: b.isActive !== undefined ? Boolean(b.isActive) : undefined,
            parentId: nextParentId,
            level: nextLevel,
          })
          .where(and(eq(categories.id, categoryId), eq(categories.storeId, storeId)))
          .returning();

        let savedAttrIds: number[] | undefined = undefined;
        if (Array.isArray(b.attributeIds)) {
          savedAttrIds = Array.from(
            new Set(b.attributeIds.map(Number).filter((n) => Number.isFinite(n) && n > 0)),
          );
          await db
            .delete(categoryAttributes)
            .where(eq(categoryAttributes.categoryId, categoryId));
          if (savedAttrIds.length > 0) {
            await db
              .insert(categoryAttributes)
              .values(savedAttrIds.map((attributeId) => ({ categoryId, attributeId })))
              .onConflictDoNothing();
          }
        }

        if (updated) {
          await syncCategoryToSupabase({
            id: updated.id,
            storeId: updated.storeId,
            name: updated.name,
            emoji: updated.emoji,
            sortOrder: updated.sortOrder,
          }).catch(() => {});
        }

        res.json({
          category: savedAttrIds !== undefined ? { ...updated, attributeIds: savedAttrIds } : updated,
          message: 'تم الحفظ بنجاح',
        });
      } catch (error) {
        console.error('Update category error:', error);
        res.status(500).json({ error: 'تعذر تحديث القسم حالياً' });
      }
    },
  );

  // Merchant: Get variants and category-scoped attributes for a single product
  app.get(
    '/api/merchant/store/:storeId/products/:productId/variants',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const productId = Number(req.params.productId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        const [prod] = await db
          .select()
          .from(products)
          .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
          .limit(1);
        if (!prod) {
          res.status(404).json({ error: 'الصنف غير موجود في متجرك' });
          return;
        }
        const [catAttrRows, vars, allAttrs, storeRows] = await Promise.all([
          db
            .select({ attributeId: categoryAttributes.attributeId })
            .from(categoryAttributes)
            .where(eq(categoryAttributes.categoryId, prod.categoryId)),
          db
            .select()
            .from(productVariants)
            .where(
              and(
                eq(productVariants.productId, prod.id),
                eq(productVariants.storeId, storeId),
                eq(productVariants.isActive, true),
              ),
            )
            .orderBy(asc(productVariants.id)),
          loadAllAttributesWithValues(),
          db.select({ storeType: stores.storeType }).from(stores).where(eq(stores.id, storeId)).limit(1),
        ]);
        const allowedIds = new Set(catAttrRows.map((r) => r.attributeId));
        const storeType = storeRows[0]?.storeType || '';
        const catAttributes = allAttrs
          .filter((a) => allowedIds.has(a.id))
          .map((a) => ({
            ...a,
            values: filterAttrValuesForStoreType(a.name, storeType, a.values),
          }));

        res.json({
          productId: prod.id,
          categoryId: prod.categoryId,
          attributes: catAttributes,
          variants: vars.map((v) => ({
            id: v.id,
            label: v.label,
            attributes: (v.attributesJson || {}) as Record<string, string>,
            price: Number(v.price || 0),
            isActive: v.isActive,
          })),
        });
      } catch (error) {
        console.error('Get merchant product variants error:', error);
        res.status(500).json({ error: 'تعذر تحميل خصائص الصنف حالياً' });
      }
    },
  );

  // Merchant: Replace/save variants for a single product (soft-deactivate removed variants to keep order history intact)
  app.put(
    '/api/merchant/store/:storeId/products/:productId/variants',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const productId = Number(req.params.productId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        const [prod] = await db
          .select()
          .from(products)
          .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
          .limit(1);
        if (!prod) {
          res.status(404).json({ error: 'الصنف غير موجود في متجرك' });
          return;
        }

        const body = req.body as {
          variants?: Array<{
            id?: number;
            attributes?: Record<string, string>;
            price?: number;
          }>;
        };
        const incoming = Array.isArray(body.variants) ? body.variants : [];
        const canEditVariantPrices = access.isOwner || access.isSuperAdmin;

        const existingVars = await db
          .select()
          .from(productVariants)
          .where(and(eq(productVariants.productId, prod.id), eq(productVariants.storeId, storeId)));
        const existingById = new Map(existingVars.map((v) => [v.id, v]));
        const keptIds = new Set<number>();

        const cleanRows: Array<{
          id?: number;
          label: string;
          attributesJson: Record<string, string>;
          price: number;
        }> = [];
        const seenLabels = new Set<string>();

        for (const item of incoming) {
          const rawAttrs =
            item.attributes && typeof item.attributes === 'object' ? item.attributes : {};
          const cleanAttrs: Record<string, string> = {};
          const labelParts: string[] = [];
          for (const [k, v] of Object.entries(rawAttrs)) {
            const key = String(k).trim();
            const val = String(v).trim();
            if (!key || !val) continue;
            cleanAttrs[key] = val;
            labelParts.push(`${key}: ${val}`);
          }
          if (labelParts.length === 0) continue;
          const label = labelParts.join('، ');
          if (seenLabels.has(label)) {
            res.status(400).json({ error: `التركيبة مكررة: ${label}` });
            return;
          }
          seenLabels.add(label);

          const existingVariant = item.id ? existingById.get(Number(item.id)) : undefined;
          const requestedPrice = item.price === undefined ? undefined : Number(item.price);
          if (!canEditVariantPrices && requestedPrice !== undefined) {
            const allowedCurrentPrice = existingVariant
              ? Number(existingVariant.price || 0)
              : Number(prod.price || 0);
            if (!Number.isFinite(requestedPrice) || requestedPrice !== allowedCurrentPrice) {
              res.status(403).json({ error: 'تعديل أسعار التركيبات متاح لمالك المتجر فقط' });
              return;
            }
          }
          const priceNum = canEditVariantPrices
            ? Number(item.price ?? existingVariant?.price ?? 0)
            : Number(existingVariant?.price ?? prod.price ?? 0);
          if (!Number.isFinite(priceNum) || priceNum < 0) {
            res.status(400).json({ error: `يرجى كتابة سعر صحيح بالريال اليمني للتركيبة: ${label}` });
            return;
          }
          cleanRows.push({
            id: existingVariant ? Number(item.id) : undefined,
            label,
            attributesJson: cleanAttrs,
            price: priceNum,
          });
        }

        const savedVariants: Array<{
          id: number;
          label: string;
          attributes: Record<string, string>;
          price: number;
          isActive: boolean;
        }> = [];

        for (const row of cleanRows) {
          if (row.id) {
            keptIds.add(row.id);
            const [upd] = await db
              .update(productVariants)
              .set({
                label: row.label,
                attributesJson: row.attributesJson,
                price: String(row.price),
                isActive: true,
              })
              .where(and(eq(productVariants.id, row.id), eq(productVariants.storeId, storeId)))
              .returning();
            if (upd) {
              savedVariants.push({
                id: upd.id,
                label: upd.label,
                attributes: (upd.attributesJson || {}) as Record<string, string>,
                price: Number(upd.price || 0),
                isActive: upd.isActive,
              });
            }
          } else {
            const [ins] = await db
              .insert(productVariants)
              .values({
                storeId,
                productId: prod.id,
                label: row.label,
                attributesJson: row.attributesJson,
                price: String(row.price),
                isActive: true,
              })
              .returning();
            if (ins) {
              keptIds.add(ins.id);
              savedVariants.push({
                id: ins.id,
                label: ins.label,
                attributes: (ins.attributesJson || {}) as Record<string, string>,
                price: Number(ins.price || 0),
                isActive: ins.isActive,
              });
            }
          }
        }

        // Deactivate removed variants (keeps historical order_items intact)
        const toDeactivate = existingVars.filter((v) => !keptIds.has(v.id) && v.isActive).map((v) => v.id);
        if (toDeactivate.length > 0) {
          await db
            .update(productVariants)
            .set({ isActive: false })
            .where(inArray(productVariants.id, toDeactivate));
        }

        if (savedVariants.length > 0) {
          const minPrice = Math.min(...savedVariants.map((v) => v.price));
          const currentPrice = Number(prod.price || 0);
          if (canEditVariantPrices && currentPrice <= 0) {
            await db.update(products).set({ price: String(minPrice) }).where(eq(products.id, prod.id));
          }
        }

        res.json({
          variants: savedVariants,
          hasVariants: savedVariants.length > 0,
          message: 'تم الحفظ بنجاح',
        });
      } catch (error) {
        console.error('Save merchant product variants error:', error);
        res.status(500).json({ error: formatPgSaveError(error, 'خطأ في حفظ خصائص الصنف') });
      }
    },
  );

  app.delete(
    '/api/merchant/store/:storeId/categories/:categoryId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const categoryId = Number(req.params.categoryId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        
        const [existing] = await db
          .select()
          .from(categories)
          .where(and(eq(categories.id, categoryId), eq(categories.storeId, storeId)))
          .limit(1);
        if (!existing) {
          res.status(404).json({ error: 'العنصر غير موجود في متجرك' });
          return;
        }

        // Delete the selected category. Product/order-item snapshots remain readable:
        // order_items.product_id uses ON DELETE SET NULL and stores productName/priceAtPurchase.
        await db.transaction(async (tx) => {
          await tx.delete(categories).where(and(eq(categories.storeId, storeId), or(eq(categories.id, categoryId), eq(categories.parentId, categoryId))));
        });
        await syncAuditToMerchantWhatsApp({
          storeId,
          actorIdentifier: access.actor,
          actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
          action: 'CATEGORY_DELETED',
          targetType: 'category',
          targetId: categoryId,
          details: `حذف القسم: ${existing.name}`,
        });
        res.json({ ok: true, message: 'تم حذف القسم والبيانات التابعة له' });
      } catch (error) {
        console.error('Delete category error:', error);
        res.status(500).json({ error: 'تعذر الحذف حالياً' });
      }
    },
  );

  app.post(
    '/api/merchant/store/:storeId/apply-template',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        const b = req.body as { sector?: string; mode?: 'append' | 'replace' };
        const sectorKey = String(b.sector || '').trim();
        if (!getSectorTemplate(sectorKey)) {
          res.status(400).json({ error: 'يرجى اختيار قطاع صحيح من القطاعات الخمسة' });
          return;
        }
        let stats: { sectionsAdded: number; groupsAdded: number; itemsAdded: number };
        if (b.mode === 'replace') {
          if (!access.isOwner && !access.isSuperAdmin) {
            res.status(403).json({ error: 'استبدال كتالوج المتجر متاح للمالك فقط' });
            return;
          }
          // Delete and reseed atomically. Historical order item snapshots remain readable.
          stats = await db.transaction(async (tx) => {
            await tx.delete(categories).where(eq(categories.storeId, storeId));
            return applySectorTemplate3Level(storeId, sectorKey, tx);
          });
        } else {
          stats = await applySectorTemplate3Level(storeId, sectorKey);
        }

        res.status(201).json({
          ...stats,
          message: 'تم تطبيق القالب بنجاح — يمكنك إضافة الأسعار لكل سلعة لاحقاً',
        });
      } catch (error) {
        console.error('Apply template error:', error);
        res.status(500).json({ error: 'تعذر تطبيق القالب حالياً' });
      }
    },
  );

  const validateMerchantImageUrl = (raw: string): { ok: boolean; url: string; error?: string } => {
    const clean = String(raw || '').trim();
    if (!clean) return { ok: true, url: '' };
    if (
      clean.startsWith('/uploads/') ||
      clean.startsWith('/assets/') ||
      clean.startsWith('/templates/') ||
      clean.startsWith('data:image/')
    ) {
      return { ok: true, url: clean };
    }
    try {
      const parsed = new URL(clean);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return { ok: true, url: parsed.toString() };
      }
    } catch {
      // fall through to error
    }
    return {
      ok: false,
      url: '',
      error: 'رابط الصورة غير صالح — اتركه فارغاً أو أدخل رابط يبدأ بـ https://',
    };
  };

  app.post('/api/merchant/store/:storeId/products', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      const access = await ensureMerchantStoreAccess(req, storeId);
      if (!access.allowed) {
        res.status(403).json({ error: 'غير مصرح 🚫' });
        return;
      }

      const [storeRow] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
      if (!storeRow) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }

      const b = req.body as {
        name?: string;
        categoryId?: number;
        unitId?: number | string;
        unitName?: string;
        description?: string;
        price?: number | string;
        costPrice?: number | string;
        imageUrl?: string;
        thumbUrl?: string;
        emoji?: string;
      };

      const cleanName = String(b.name || '').trim();
      if (cleanName.length < 2) {
        res.status(400).json({ error: 'يرجى إدخال اسم الصنف' });
        return;
      }

      const resolvedCatId = Number(b.categoryId || 0);
      if (resolvedCatId <= 0) {
        res.status(400).json({ error: 'اختر قسماً موجوداً داخل متجرك لإضافة الصنف' });
        return;
      }
      const [validCat] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, resolvedCatId), eq(categories.storeId, storeId)))
        .limit(1);
      if (!validCat) {
        res.status(400).json({ error: 'القسم المختار غير موجود في متجرك' });
        return;
      }

      // Optional unit resolution (defaults cleanly to 'حبة' or first available unit)
      let resolvedUnit: { id: number | null; name: string } | undefined;
      if (b.unitId !== undefined && b.unitId !== null && String(b.unitId).trim() !== '') {
        const uid = Number(b.unitId);
        if (Number.isFinite(uid) && uid > 0) {
          const [u] = await db.select().from(units).where(eq(units.id, uid)).limit(1);
          if (u) resolvedUnit = { id: u.id, name: u.name };
        }
      }
      if (!resolvedUnit && b.unitName && String(b.unitName).trim()) {
        const uName = String(b.unitName).trim();
        const [u] = await db.select().from(units).where(eq(units.name, uName)).limit(1);
        resolvedUnit = u ? { id: u.id, name: u.name } : { id: null, name: uName };
      }
      if (!resolvedUnit) {
        const [defaultUnit] = await db.select().from(units).where(eq(units.name, 'حبة')).limit(1);
        if (defaultUnit) {
          resolvedUnit = { id: defaultUnit.id, name: defaultUnit.name };
        } else {
          const [firstUnit] = await db.select().from(units).limit(1);
          resolvedUnit = firstUnit ? { id: firstUnit.id, name: firstUnit.name } : { id: null, name: 'حبة' };
        }
      }

      const imgCheck = validateMerchantImageUrl(String(b.imageUrl || ''));
      if (!imgCheck.ok) {
        res.status(400).json({ error: imgCheck.error });
        return;
      }
      const thumbCheck = b.thumbUrl ? validateMerchantImageUrl(String(b.thumbUrl)) : imgCheck;
      if (!thumbCheck.ok) {
        res.status(400).json({ error: thumbCheck.error });
        return;
      }

      // Product managers may create catalog entries, but only the owner/admin may
      // assign sale or cost prices. Enforce this at the API boundary, not just UI.
      if (!access.isOwner && !access.isSuperAdmin && (b.price !== undefined || b.costPrice !== undefined)) {
        res.status(403).json({ error: 'تحديد سعر البيع أو التكلفة متاح لمالك المتجر فقط' });
        return;
      }

      let numPrice = 0;
      if (b.price !== undefined && b.price !== null && String(b.price).trim() !== '') {
        const parsedPrice = Number(String(b.price).trim());
        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
          res.status(400).json({ error: 'السعر يجب أن يكون رقماً صحيحاً (صفر أو أكبر) بالريال اليمني' });
          return;
        }
        numPrice = parsedPrice;
      }
      const numCost = Math.max(0, Number(b.costPrice || 0));

      const [created] = await db
        .insert(products)
        .values({
          storeId,
          categoryId: validCat.id,
          unitId: resolvedUnit.id,
          unitName: resolvedUnit.name,
          name: cleanName,
          emoji: String(b.emoji || '📦'),
          description: String(b.description || '').trim(),
          price: numPrice > 0 ? String(numPrice) : null,
          costPrice: String(numCost),
          imageUrl: imgCheck.url,
          thumbUrl: thumbCheck.url || imgCheck.url,
          isActive: true,
        })
        .returning();



      await syncAuditToMerchantWhatsApp({
        storeId,
        actorIdentifier: access.actor,
        actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
        action: 'PRODUCT_ADDED',
        targetType: 'product',
        targetId: created.id,
        details: `إضافة صنف "${created.name}" (${resolvedUnit.name}) بسعر ${numPrice > 0 ? `${Math.round(numPrice)} ريال يمني` : 'بدون سعر'}`,
      });



      await syncProductToSupabase({
        id: created.id,
        storeId: created.storeId,
        categoryId: created.categoryId,
        name: created.name,
        description: created.description,
        price: created.price,
        oldPrice: created.oldPrice,
        imageUrl: created.imageUrl,
        isActive: created.isActive,
        isFeatured: created.isFeatured,
        createdAt: created.createdAt,
      }).catch(() => {});

      res.status(201).json({
        product: {
          ...created,
          price: created.price !== null ? Number(created.price) : 0,
          ...((access.isOwner || access.isSuperAdmin) ? { costPrice: Number(created.costPrice) } : {}),
        },
        message: 'تم الحفظ بنجاح',
      });
    } catch (error) {
      console.error('Create product error:', error);
      res.status(500).json({ error: formatPgSaveError(error, 'خطأ في إضافة الصنف') });
    }
  });

  app.patch(
    '/api/merchant/store/:storeId/products/:productId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const productId = Number(req.params.productId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        const [storeRow] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
        if (!storeRow) {
          res.status(404).json({ error: 'المتجر غير موجود' });
          return;
        }

        const [existing] = await db
          .select()
          .from(products)
          .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
          .limit(1);
        if (!existing) {
          res.status(404).json({ error: 'الصنف غير موجود في متجرك' });
          return;
        }

        const b = req.body as Record<string, unknown>;
        // Pricing changes are restricted to the store owner and platform developer.
        if (
          !access.isOwner &&
          !access.isSuperAdmin &&
          (b.price !== undefined || b.costPrice !== undefined || b.oldPrice !== undefined)
        ) {
          res.status(403).json({
            error: 'تعديل الأسعار متاح لمالك المتجر فقط',
          });
          return;
        }

        const nextName = b.name !== undefined ? String(b.name).trim() : undefined;
        if (nextName !== undefined && nextName.length < 2) {
          res.status(400).json({ error: 'اسم الصنف قصير جداً' });
          return;
        }

        let nextPrice: string | null | undefined = undefined;
        if (b.price !== undefined) {
          if (b.price === null || String(b.price).trim() === '') {
            nextPrice = null;
          } else {
            const parsedPrice = Number(String(b.price).trim());
            if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
              res.status(400).json({ error: 'السعر يجب أن يكون رقماً صحيحاً (صفر أو أكبر) بالريال اليمني' });
              return;
            }
            nextPrice = parsedPrice > 0 ? String(parsedPrice) : null;
          }
        }
        const nextCost =
          b.costPrice !== undefined ? String(Math.max(0, Number(b.costPrice) || 0)) : undefined;


        let nextUnitId: number | null | undefined = undefined;
        let nextUnitName: string | undefined = undefined;
        if (b.unitId !== undefined && b.unitId !== null && String(b.unitId).trim() !== '') {
          const uid = Number(b.unitId);
          if (Number.isFinite(uid) && uid > 0) {
            const [u] = await db.select().from(units).where(eq(units.id, uid)).limit(1);
            if (u) {
              nextUnitId = u.id;
              nextUnitName = u.name;
            }
          }
        } else if (b.unitName !== undefined && String(b.unitName).trim()) {
          const uName = String(b.unitName).trim();
          const [u] = await db.select().from(units).where(eq(units.name, uName)).limit(1);
          nextUnitId = u ? u.id : null;
          nextUnitName = u ? u.name : uName;
        }

        let nextImage: string | undefined = undefined;
        if (b.imageUrl !== undefined) {
          const imgCheck = validateMerchantImageUrl(String(b.imageUrl || ''));
          if (!imgCheck.ok) {
            res.status(400).json({ error: imgCheck.error });
            return;
          }
          nextImage = imgCheck.url;
        }

        let nextThumb: string | undefined = undefined;
        if (b.thumbUrl !== undefined) {
          const thumbCheck = validateMerchantImageUrl(String(b.thumbUrl || ''));
          if (!thumbCheck.ok) {
            res.status(400).json({ error: thumbCheck.error });
            return;
          }
          nextThumb = thumbCheck.url;
        } else if (nextImage !== undefined) {
          nextThumb = nextImage;
        }

        const nextDesc = b.description !== undefined ? String(b.description || '').trim() : undefined;

        let nextCategoryId: number | undefined = undefined;
        if (b.categoryId !== undefined && Number(b.categoryId) > 0) {
          const candCatId = Number(b.categoryId);
          const [validCat] = await db
            .select({ id: categories.id })
            .from(categories)
            .where(and(eq(categories.id, candCatId), eq(categories.storeId, storeId)))
            .limit(1);
          if (!validCat) {
            res.status(400).json({ error: 'القسم غير موجود في متجرك' });
            return;
          }
          nextCategoryId = validCat.id;
        }

        const [updated] = await db
          .update(products)
          .set({
            name: nextName,
            categoryId: nextCategoryId,
            unitId: nextUnitId,
            unitName: nextUnitName,
            description: nextDesc,
            price: nextPrice,
            costPrice: nextCost,
            oldPrice:
              b.oldPrice !== undefined ? (b.oldPrice ? String(Number(b.oldPrice)) : null) : undefined,
            imageUrl: nextImage,
            thumbUrl: nextThumb,
            isActive: b.isActive !== undefined ? Boolean(b.isActive) : undefined,
            isFeatured: b.isFeatured !== undefined ? Boolean(b.isFeatured) : undefined,
          })
          .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
          .returning();



        if (updated) {
          const changes: string[] = [];
          if (nextName !== undefined && nextName !== existing.name) changes.push(`الاسم إلى "${nextName}"`);
          if (nextUnitName && nextUnitName !== existing.unitName) changes.push(`الوحدة إلى ${nextUnitName}`);
          if (nextPrice !== undefined && nextPrice !== existing.price) {
            changes.push(
              `السعر إلى ${
                updated.price !== null && Number(updated.price) > 0
                  ? `${Math.round(Number(updated.price))} ريال يمني`
                  : 'بدون سعر'
              }`,
            );
          }
          if (b.isActive !== undefined && Boolean(b.isActive) !== existing.isActive) {
            changes.push(Boolean(b.isActive) ? 'إظهار الصنف للزبون' : 'إخفاء الصنف عن الزبون');
          }
          if (nextImage !== undefined && nextImage !== existing.imageUrl) changes.push('الصورة');

          await syncAuditToMerchantWhatsApp({
            storeId,
            actorIdentifier: access.actor,
            actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
            action: 'PRODUCT_UPDATED',
            targetType: 'product',
            targetId: updated.id,
            details:
              changes.length > 0
                ? `تعديل الصنف "${updated.name}": ${changes.join('، ')}`
                : `تحديث بيانات الصنف "${updated.name}"`,
          });
        }



        if (updated) {
          await syncProductToSupabase({
            id: updated.id,
            storeId: updated.storeId,
            categoryId: updated.categoryId,
            name: updated.name,
            description: updated.description,
            price: updated.price,
            oldPrice: updated.oldPrice,
            imageUrl: updated.imageUrl,
            isActive: updated.isActive,
            isFeatured: updated.isFeatured,
            createdAt: updated.createdAt,
          }).catch(() => {});
        }

        res.json({
          product: updated
            ? {
                ...updated,
                      price: updated.price !== null ? Number(updated.price) : 0,
                ...((access.isOwner || access.isSuperAdmin) ? { costPrice: Number(updated.costPrice) } : {}),
              }
            : null,
          message: 'تم الحفظ بنجاح',
        });
      } catch (error) {
        console.error('Update product error:', error);
        res.status(500).json({ error: formatPgSaveError(error, 'خطأ في تحديث الصنف') });
      }
    },
  );

  app.delete(
    '/api/merchant/store/:storeId/products/:productId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const productId = Number(req.params.productId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        
        const [storeRow] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
        if (!storeRow) {
          res.status(404).json({ error: 'المتجر غير موجود' });
          return;
        }

        const [existingProduct] = await db
          .select({ id: products.id })
          .from(products)
          .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
          .limit(1);
        if (!existingProduct) {
          res.status(404).json({ error: 'الصنف غير موجود في متجرك' });
          return;
        }

        await db.transaction(async (tx) => {
          await tx.delete(products).where(and(eq(products.id, productId), eq(products.storeId, storeId)));
        });
        await syncAuditToMerchantWhatsApp({
          storeId,
          actorIdentifier: access.actor,
          actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
          action: 'PRODUCT_DELETED',
          targetType: 'product',
          targetId: productId,
          details: `حذف الصنف رقم ${productId}`,
        });
        res.json({ ok: true, message: 'تم حذف الصنف والبيانات التابعة له مع الاحتفاظ بتفاصيله داخل الطلبات السابقة' });
      } catch (error) {
        console.error('Delete product error:', error);
        res.status(500).json({ error: formatPgSaveError(error, 'خطأ في حذف الصنف') });
      }
    },
  );

  // Compressed WebP image upload
  app.post('/api/merchant/store/:storeId/upload-webp', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      const access = await ensureMerchantStoreAccess(req, storeId);
      if (!access.allowed) {
        res.status(403).json({ error: 'غير مصرح 🚫' });
        return;
      }

      const { dataUrl, thumbDataUrl } = req.body as { dataUrl?: string; thumbDataUrl?: string };
      if (!dataUrl || !dataUrl.startsWith('data:image/webp;base64,')) {
        res.status(400).json({ error: 'يجب أن تكون الصورة بصيغة WebP مضغوطة' });
        return;
      }

      const mainBase64 = dataUrl.slice('data:image/webp;base64,'.length);
      const mainBuf = Buffer.from(mainBase64, 'base64');
      if (!hasValidImageSignature(mainBuf, 'webp')) {
        res.status(400).json({ error: 'محتوى الملف ليس صورة WebP صحيحة' });
        return;
      }
      if (mainBuf.length > 220 * 1024) {
        res.status(400).json({ error: 'حجم الصورة يتجاوز الحد المسموح (200KB)' });
        return;
      }

      let thumbBuf: Buffer | null = null;
      if (thumbDataUrl && thumbDataUrl.startsWith('data:image/webp;base64,')) {
        const candidateThumb = Buffer.from(thumbDataUrl.slice('data:image/webp;base64,'.length), 'base64');
        if (!hasValidImageSignature(candidateThumb, 'webp')) {
          res.status(400).json({ error: 'محتوى الصورة المصغرة ليس WebP صحيحاً' });
          return;
        }
        if (candidateThumb.length <= 60 * 1024) {
          thumbBuf = candidateThumb;
        }
      }

      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      const fileId = crypto.randomUUID();
      const mainFilename = `store-${storeId}-${fileId}.webp`;
      const mainTarget = path.resolve(UPLOADS_DIR, mainFilename);
      if (!mainTarget.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'مسار ملف غير صالح' });
        return;
      }
      fs.writeFileSync(mainTarget, mainBuf);

      let thumbUrl = `/uploads/${mainFilename}`;
      if (thumbBuf && hasValidImageSignature(thumbBuf, 'webp')) {
        const thumbFilename = `store-${storeId}-${fileId}-thumb.webp`;
        const thumbTarget = path.resolve(UPLOADS_DIR, thumbFilename);
        if (thumbTarget.startsWith(UPLOADS_DIR + path.sep)) {
          fs.writeFileSync(thumbTarget, thumbBuf);
          thumbUrl = `/uploads/${thumbFilename}`;
        }
      }

      res.json({ imageUrl: `/uploads/${mainFilename}`, thumbUrl });
    } catch (error) {
      console.error('Upload webp error:', error);
      res.status(500).json({ error: 'تعذر رفع الصورة' });
    }
  });

  app.post('/api/merchant/store/:storeId/expenses', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      const access = await ensureMerchantStoreAccess(req, storeId);
      if (!access.allowed) {
        res.status(403).json({ error: 'غير مصرح 🚫' });
        return;
      }
      const b = req.body as { title: string; category?: string; amount: number; note?: string; expenseDate?: string };
      const [created] = await db
        .insert(expenses)
        .values({
          storeId,
          title: String(b.title || '').trim(),
          category: String(b.category || 'تشغيل'),
          amount: String(Number(b.amount || 0)),
          note: String(b.note || ''),
          expenseDate: b.expenseDate || new Date().toISOString().slice(0, 10),
        })
        .returning();
      res.status(201).json({ expense: { ...created, amount: Number(created.amount) } });
    } catch (error) {
      console.error('Create expense error:', error);
      res.status(500).json({ error: 'تعذر إضافة المصروف' });
    }
  });

  app.delete(
    '/api/merchant/store/:storeId/expenses/:expenseId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
                const expenseId = Number(req.params.expenseId);
        const [deleted] = await db.delete(expenses)
          .where(and(eq(expenses.id, expenseId), eq(expenses.storeId, storeId)))
          .returning({ id: expenses.id, title: expenses.title });
        if (!deleted) {
          res.status(404).json({ error: 'المصروف غير موجود في هذا المتجر' });
          return;
        }
        await syncAuditToMerchantWhatsApp({
          storeId, actorIdentifier: access.actor,
          actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
          action: 'EXPENSE_DELETED', targetType: 'expense', targetId: deleted.id,
          details: `حذف المصروف: ${deleted.title}`,
        });
        res.json({ ok: true, message: 'تم حذف المصروف' });
      } catch (error) {
        console.error('Delete expense error:', error);
        res.status(500).json({ error: formatPgSaveError(error, 'تعذر حذف المصروف') });
      }
    },
  );

  // Discount & Referral Codes (strictly scoped per merchant store)
  app.post('/api/merchant/store/:storeId/coupons', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      const access = await ensureMerchantStoreAccess(req, storeId);
      if (!access.allowed) {
        res.status(403).json({ error: 'غير مصرح 🚫' });
        return;
      }

      const b = req.body as {
        code?: string;
        discountType?: 'fixed' | 'percent';
        discountValue?: number | string;
        minOrder?: number | string;
        maxUsage?: number | string;
        expiresAt?: string;
      };
      const code = String(b.code || '').trim().toUpperCase().replace(/\s+/g, '');
      const discountType = b.discountType === 'percent' ? 'percent' : 'fixed';
      const discountValue = Number(b.discountValue || 0);
      if (code.length < 2 || discountValue <= 0) {
        res.status(400).json({ error: 'يرجى كتابة كود صحيح وقيمة خصم أكبر من صفر' });
        return;
      }

      const [created] = await db
        .insert(coupons)
        .values({
          storeId,
          code,
          discountType,
          discountValue: String(discountValue),
          minOrder: String(Math.max(0, Number(b.minOrder || 0))),
          maxUsage: Math.max(1, Math.floor(Number(b.maxUsage || 100))),
          isActive: true,
          expiresAt: String(b.expiresAt || '2027-12-31'),
        })
        .returning();

      await syncAuditToMerchantWhatsApp({
        storeId,
        actorIdentifier: access.actor,
        actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
        action: 'COUPON_CREATED',
        targetType: 'coupon',
        targetId: created.id,
        details: `إنشاء كود ${created.code} (${discountType === 'percent' ? `${discountValue}%` : `${Math.round(discountValue)} ريال يمني`})`,
      });

      res.status(201).json({ coupon: created });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      if (msg.includes('unique') || msg.includes('duplicate') || msg.includes('23505')) {
        res.status(400).json({ error: 'هذا الكود موجود مسبقاً في متجرك' });
        return;
      }
      console.error('Create coupon error:', error);
      res.status(500).json({ error: 'تعذر إنشاء الكود' });
    }
  });

  app.patch(
    '/api/merchant/store/:storeId/coupons/:couponId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const couponId = Number(req.params.couponId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        const b = req.body as { isActive?: boolean; discountValue?: number };
        const [updated] = await db
          .update(coupons)
          .set({
            isActive: b.isActive !== undefined ? Boolean(b.isActive) : undefined,
            discountValue:
              b.discountValue !== undefined && Number(b.discountValue) > 0
                ? String(Number(b.discountValue))
                : undefined,
          })
          .where(and(eq(coupons.id, couponId), eq(coupons.storeId, storeId)))
          .returning();

        if (updated) {
          await syncAuditToMerchantWhatsApp({
            storeId,
            actorIdentifier: access.actor,
            actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
            action: 'COUPON_UPDATED',
            targetType: 'coupon',
            targetId: updated.id,
            details: `تحديث كود الخصم ${updated.code} (${updated.isActive ? 'مفعل' : 'موقوف'})`,
          });
        }
        res.json({ coupon: updated || null });
      } catch (error) {
        console.error('Update coupon error:', error);
        res.status(500).json({ error: 'تعذر تحديث الكود' });
      }
    },
  );

  app.delete(
    '/api/merchant/store/:storeId/coupons/:couponId',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
                const couponId = Number(req.params.couponId);
        const [deleted] = await db.delete(coupons)
          .where(and(eq(coupons.id, couponId), eq(coupons.storeId, storeId)))
          .returning({ id: coupons.id, code: coupons.code });
        if (!deleted) {
          res.status(404).json({ error: 'كود الخصم غير موجود في هذا المتجر' });
          return;
        }
        await syncAuditToMerchantWhatsApp({
          storeId, actorIdentifier: access.actor,
          actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
          action: 'COUPON_DELETED', targetType: 'coupon', targetId: deleted.id,
          details: `حذف كود الخصم: ${deleted.code}`,
        });
        res.json({ ok: true, message: 'تم حذف كود الخصم' });
      } catch (error) {
        console.error('Delete coupon error:', error);
        res.status(500).json({ error: formatPgSaveError(error, 'تعذر حذف كود الخصم') });
      }
    },
  );

  // Merchant WhatsApp Bot Factory: connect own WhatsApp number + generate link code & dedicated webhook URL
  app.post(
    '/api/merchant/store/:storeId/whatsapp-connect',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        const b = req.body as { whatsappPhone?: string; storeName?: string };
        const normPhone = normalizeYemenPhone(b.whatsappPhone);
        if (!normPhone) {
          res.status(400).json({ error: INVALID_YEMEN_PHONE_MSG });
          return;
        }

        const [currentStore] = await db
          .select()
          .from(stores)
          .where(eq(stores.id, storeId))
          .limit(1);
        if (!currentStore) {
          res.status(404).json({ error: 'المتجر غير موجود' });
          return;
        }

        const nextStoreName = String(b.storeName || currentStore.name).trim();
        if (nextStoreName.length < 2) {
          res.status(400).json({ error: 'يرجى كتابة اسم المتجر' });
          return;
        }

        // Prevent two different stores from claiming the exact same WhatsApp bot number
        const allWaChannels = await db
          .select()
          .from(botChannels)
          .where(eq(botChannels.channel, 'whatsapp'));
        const conflict = allWaChannels.find(
          (c) =>
            c.storeId !== storeId && normalizeYemenPhone(c.phoneNumberOrPageId) === normPhone,
        );
        if (conflict) {
          res.status(400).json({ error: 'رقم الواتساب هذا مرتبط بمتجر آخر بالفعل — استخدم رقم واتساب خاص بمتجرك' });
          return;
        }

        const existingChan = allWaChannels.find((c) => c.storeId === storeId);
        const linkCode =
          existingChan?.webhookVerifyToken && existingChan.webhookVerifyToken.startsWith('SH-')
            ? existingChan.webhookVerifyToken
            : `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`;

        await db
          .update(stores)
          .set({
            name: nextStoreName,
            whatsapp: normPhone,
            notifyWhatsappPhone: normPhone,
          })
          .where(eq(stores.id, storeId));

        if (existingChan) {
          await db
            .update(botChannels)
            .set({
              phoneNumberOrPageId: normPhone,
              webhookVerifyToken: linkCode,
              displayName: nextStoreName,
              isActive: true,
              isBotOn: true,
              updatedAt: new Date(),
            })
            .where(eq(botChannels.id, existingChan.id));
        } else {
          await db.insert(botChannels).values({
            storeId,
            channel: 'whatsapp',
            phoneNumberOrPageId: normPhone,
            webhookVerifyToken: linkCode,
            displayName: nextStoreName,
            isActive: true,
            isBotOn: true,
            testMode: false,
          });
        }

        const baseUrl =
          (process.env['APP_URL'] || '').replace(/\/+$/, '') ||
          `${req.protocol}://${req.get('host')}`;
        const webhookPath = `/api/webhooks/whatsapp/${currentStore.storeCode}?token=${encodeURIComponent(linkCode)}`;
        const webhookUrl = `${baseUrl}${webhookPath}`;

        await syncAuditToMerchantWhatsApp({
          storeId,
          actorIdentifier: access.actor,
          actorRole: access.isSuperAdmin ? 'super_admin' : 'owner',
          action: 'WHATSAPP_BOT_CONNECTED',
          targetType: 'bot_channel',
          targetId: currentStore.storeCode,
          details: `ربط بوت واتساب الخاص بالمتجر "${nextStoreName}" على الرقم ${normPhone} بكود ${linkCode}`,
        });

        res.json({
          ok: true,
          message: 'تم الحفظ بنجاح',
          storeCode: currentStore.storeCode,
          storeName: nextStoreName,
          whatsappPhone: normPhone,
          linkCode,
          webhookPath,
          webhookUrl,
        });
      } catch (error) {
        console.error('WhatsApp connect error:', error);
        res.status(500).json({ error: 'تعذر ربط رقم الواتساب الآن' });
      }
    },
  );

  app.patch(
    '/api/merchant/store/:storeId/bot-channels/:channel',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const channel = String(req.params.channel);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        const b = req.body as {
          phoneNumberOrPageId?: string;
          accessToken?: string;
          webhookVerifyToken?: string;
          displayName?: string;
          isActive?: boolean;
          isBotOn?: boolean;
          testMode?: boolean;
        };

        const [existing] = await db
          .select()
          .from(botChannels)
          .where(and(eq(botChannels.storeId, storeId), eq(botChannels.channel, channel)))
          .limit(1);

        const nextEncrypted = b.accessToken?.trim()
          ? encryptToken(b.accessToken.trim())
          : existing?.accessTokenEncrypted || '';

        if (existing) {
          const [updated] = await db
            .update(botChannels)
            .set({
              phoneNumberOrPageId:
                b.phoneNumberOrPageId !== undefined
                  ? String(b.phoneNumberOrPageId)
                  : existing.phoneNumberOrPageId,
              accessTokenEncrypted: nextEncrypted,
              webhookVerifyToken:
                b.webhookVerifyToken !== undefined
                  ? String(b.webhookVerifyToken)
                  : existing.webhookVerifyToken,
              displayName: b.displayName !== undefined ? String(b.displayName) : existing.displayName,
              isActive: b.isActive !== undefined ? Boolean(b.isActive) : existing.isActive,
              isBotOn: b.isBotOn !== undefined ? Boolean(b.isBotOn) : existing.isBotOn,
              testMode: b.testMode !== undefined ? Boolean(b.testMode) : existing.testMode,
              updatedAt: new Date(),
            })
            .where(eq(botChannels.id, existing.id))
            .returning();

          res.json({
            channel: {
              ...updated,
              accessTokenEncrypted: undefined,
              hasAccessToken: Boolean(updated.accessTokenEncrypted),
              maskedToken: maskEncryptedToken(updated.accessTokenEncrypted),
            },
          });
        } else {
          const [created] = await db
            .insert(botChannels)
            .values({
              storeId,
              channel,
              phoneNumberOrPageId: String(b.phoneNumberOrPageId || ''),
              accessTokenEncrypted: nextEncrypted,
              webhookVerifyToken: String(b.webhookVerifyToken || `SH-${crypto.randomBytes(32).toString('hex').toUpperCase()}`),
              displayName: String(b.displayName || ''),
              isActive: b.isActive ?? true,
              isBotOn: b.isBotOn ?? true,
              testMode: b.testMode ?? true,
            })
            .returning();

          res.json({
            channel: {
              ...created,
              accessTokenEncrypted: undefined,
              hasAccessToken: Boolean(created.accessTokenEncrypted),
              maskedToken: maskEncryptedToken(created.accessTokenEncrypted),
            },
          });
        }
      } catch (error) {
        console.error('Update bot channel error:', error);
        res.status(500).json({ error: 'تعذر حفظ إعدادات القناة' });
      }
    },
  );

  app.put(
    '/api/merchant/store/:storeId/bot-settings',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }

        const body = req.body as Record<string, unknown>;
        const keys = Object.keys(DEFAULT_BOT_SETTINGS) as BotTemplateKey[];

        for (const key of keys) {
          const val = typeof body[key] === 'string' ? body[key].trim() : '';
          const messageTemplateAr = val || DEFAULT_BOT_SETTINGS[key];

          await db
            .insert(botFlows)
            .values({
              storeId,
              step: key,
              messageTemplateAr,
              buttonsJson: [],
            })
            .onConflictDoUpdate({
              target: [botFlows.storeId, botFlows.step],
              set: { messageTemplateAr },
            });
        }

        const saved = await db.select().from(botFlows).where(eq(botFlows.storeId, storeId));
        const botSettings: Record<string, string> = { ...DEFAULT_BOT_SETTINGS };
        for (const row of saved) {
          if (row.step in botSettings && row.messageTemplateAr.trim()) {
            botSettings[row.step] = row.messageTemplateAr;
          }
        }

        res.json({ botSettings });
      } catch (error) {
        console.error('Save bot settings error:', error);
        res.status(500).json({ error: 'تعذر حفظ إعدادات البوت' });
      }
    },
  );

  app.post(
    '/api/merchant/store/:storeId/notifications/read-all',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        await db
          .update(notifications)
          .set({ isRead: true })
          .where(and(eq(notifications.storeId, storeId), eq(notifications.recipientType, 'merchant')));
        res.json({ ok: true });
      } catch (error) {
        console.error('Mark notifications read error:', error);
        res.status(500).json({ error: 'تعذر تحديث الإشعارات' });
      }
    },
  );

  app.post(
    '/api/merchant/store/:storeId/run-escalation-check',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        const escalatedCount = await escalateUnacceptedOrders();
        res.json({ escalatedCount });
      } catch (error) {
        console.error('Escalation check error:', error);
        res.status(500).json({ error: 'تعذر فحص التصعيد' });
      }
    },
  );

  app.get(
    '/api/merchant/store/:storeId/audit-logs',
    requireAuth,
    async (req: AuthRequest, res: Response) => {
      try {
        const storeId = Number(req.params.storeId);
        const access = await ensureMerchantStoreAccess(req, storeId);
        if (!access.allowed) {
          res.status(403).json({ error: 'غير مصرح 🚫' });
          return;
        }
        const rows = await db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.storeId, storeId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(80);
        res.json({ logs: rows });
      } catch {
        res.status(500).json({ error: 'تعذر جلب سجل التعديلات' });
      }
    },
  );

  // ---------------------------------------------------------------------------
  // 6. Developer Super-Admin Routes (/api/admin/* — SUPER ADMIN ONLY)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/pending-alerts', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      await reconcileSupabaseMerchantsIntoPg();
      const [allOwners, unresolvedAlerts] = await Promise.all([
        loadOwnersSafe(),
        routesTableExists('admin_alerts').then((exists) =>
          exists
            ? db
                .select()
                .from(adminAlerts)
                .where(eq(adminAlerts.isResolved, false))
                .orderBy(desc(adminAlerts.createdAt))
                .catch(() => [] as Array<typeof adminAlerts.$inferSelect>)
            : Promise.resolve([] as Array<typeof adminAlerts.$inferSelect>),
        ),
      ]);
      const pendingOwners = allOwners.filter((o) => o.approvalStatus === 'pending');

      const alertByAccount = new Map<number, typeof adminAlerts.$inferSelect>();
      for (const al of unresolvedAlerts) {
        if (al.accountId && !alertByAccount.has(al.accountId)) {
          alertByAccount.set(al.accountId, al);
        }
      }

      const combined = pendingOwners.map((owner) => {
        const existingAlert = alertByAccount.get(owner.id);
        const contactDisplay = owner.phone || owner.email || owner.username;
        const alertTitle = `طلب تسجيل جديد من ${contactDisplay} - بانتظار موافقتك`;
        let parsedBody: {
          whatsappRecipient?: string;
          whatsappStatus?: string;
          whatsappDirectUrl?: string;
        } = {};
        if (existingAlert?.body) {
          try {
            parsedBody = JSON.parse(existingAlert.body) as typeof parsedBody;
          } catch {
            parsedBody = {};
          }
        }
        return {
          alertId: existingAlert?.id || owner.id,
          accountId: owner.id,
          merchantName: owner.name,
          merchantContact: contactDisplay,
          message: existingAlert?.title || alertTitle,
          whatsappRecipient:
            parsedBody.whatsappRecipient || normalizeYemenPhone(SERVER_SMS_SENDER) || '967771303316',
          whatsappStatus: parsedBody.whatsappStatus || 'preview_only',
          whatsappDirectUrl:
            parsedBody.whatsappDirectUrl ||
            buildWhatsAppUrl(SERVER_SMS_SENDER, `${alertTitle}\n\n[قبول] / [رفض]`),
          smsSender: existingAlert?.smsSender || process.env['TWILIO_FROM_NUMBER'] || (process.env['TEXTBEE_API_KEY'] ? 'TextBee device SIM' : 'غير مضبوط'),
          smsRecipient: existingAlert?.smsRecipient || SERVER_SMS_SENDER,
          smsStatus: existingAlert?.smsStatus || 'backup_ready',
          createdAt: existingAlert?.createdAt || owner.createdAt,
        };
      });

      res.json({ alerts: combined });
    } catch (error) {
      console.error('Pending alerts error:', error);
      res.status(500).json({ error: 'تعذر جلب الإشعارات الفورية' });
    }
  });

  app.post(
    '/api/admin/emergency-lock-all',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const { locked } = req.body as { locked?: boolean };
        const nextLocked = Boolean(locked);
        await db.update(stores).set({ emergencyLocked: nextLocked });
        const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
        await logAudit({
          actorIdentifier: actor,
          actorRole: 'super_admin',
          action: nextLocked ? 'GLOBAL_EMERGENCY_LOCK_ON' : 'GLOBAL_EMERGENCY_LOCK_OFF',
          targetType: 'platform',
          targetId: 'all_stores',
          details: nextLocked
            ? 'تفعيل قفل الطوارئ الشامل لجميع المتاجر'
            : 'إلغاء قفل الطوارئ الشامل لجميع المتاجر',
        });
        res.json({ ok: true, emergencyLocked: nextLocked });
      } catch {
        res.status(500).json({ error: 'تعذر تنفيذ إجراء الطوارئ' });
      }
    },
  );

  // Super Admin login uses the same verified, expiring OTP challenge as merchant login.
  app.post('/api/admin/auth/request-otp', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-otp', 5, 15 * 60 * 1000, 'تجاوزت عدد طلبات رمز التحقق المسموح به من هذا الاتصال'))) return;
    try {
      const rawPhone = String((req.body as { phone?: string })?.phone || '').trim();
      if (!rawPhone || !isSuperAdminIdentifier(rawPhone)) {
        res.status(400).json({ error: 'يرجى إدخال رقم المدير الرئيسي المسجل' });
        return;
      }
      const result = await requestMerchantWhatsAppOtp(rawPhone);
      res.json(result);
    } catch (error) {
      res.status(400).json({ error: safeAuthError(error, 'تعذر إرسال رمز التحقق') });
    }
  });

  app.post('/api/admin/auth/verify-otp', async (req: Request, res: Response) => {
    if (!(await enforceIpRateLimit(req, res, 'auth-verify', 10, 15 * 60 * 1000, 'تجاوزت محاولات التحقق المسموح بها، حاول لاحقاً'))) return;
    try {
      const b = req.body as { phone?: string; challengeId?: number | null; accountId?: number | null; code?: string };
      if (!b.phone?.trim() || !b.challengeId || !b.accountId || !b.code?.trim()) {
        res.status(400).json({ error: 'يرجى إدخال الهاتف ومعرّف التحدي والحساب ورمز التحقق' });
        return;
      }
      if (!isSuperAdminIdentifier(b.phone)) {
        res.status(403).json({ error: 'هذا المسار مخصص لهوية المدير الرئيسي' });
        return;
      }
      const session = await verifyMerchantWhatsAppOtp({
        phone: String(b.phone),
        challengeId: Number(b.challengeId),
        accountId: Number(b.accountId),
        code: String(b.code),
      });
      if (session.account.role !== 'super_admin') {
        res.status(403).json({ error: 'الحساب لا يملك صلاحية المدير الرئيسي' });
        return;
      }
      res.json({ token: session.token, account: session.account });
    } catch (error) {
      res.status(401).json({ error: safeAuthError(error, 'رمز التحقق غير صحيح') });
    }
  });

  const formatPgError = (error: unknown): string => {
    if (!error || typeof error !== 'object') return String(error || 'خطأ غير معروف');
    const e = error as { message?: string; code?: string; detail?: string; cause?: { message?: string; code?: string } };
    const code = e.code || e.cause?.code || '';
    const msg = e.cause?.message || e.message || String(error);
    const detail = e.detail ? ` — ${e.detail}` : '';
    return `${code ? `[${code}] ` : ''}${msg}${detail}`;
  };

  app.get('/api/admin/merchants', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      await reconcileSupabaseMerchantsIntoPg();
      const [owners, allStores] = await Promise.all([
        loadOwnersSafe(),
        loadStoresSafe(false),
      ]);
      const storeMap = new Map(allStores.map((s) => [s.id, s]));

      res.json({
        merchants: owners.map((m) => {
          const st = m.storeId ? storeMap.get(m.storeId) : undefined;
          return {
            id: m.id,
            name: m.name,
            phone: m.phone,
            email: m.email,
            username: m.username,
            approvalStatus: m.approvalStatus,
            isActive: m.isActive,
            storeId: m.storeId,
            createdAt: m.createdAt,
            store: st
              ? {
                  id: st.id,
                  storeCode: st.storeCode,
                  name: st.name,
                  storeType: st.storeType,
                  status: st.status,
                  emergencyLocked: st.emergencyLocked,
                }
              : null,
          };
        }),
      });
    } catch (error) {
      console.error('Admin merchants list error:', error);
      res.status(500).json({ error: 'تعذر تحميل قائمة التجار حالياً' });
    }
  });

  app.patch(
    '/api/admin/merchants/:accountId',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const accountId = Number(req.params.accountId);
        const { action, reason, note } = req.body as {
          action?: 'approve' | 'reject' | 'suspend' | 'activate';
          reason?: string;
          note?: string;
        };
        const decisionReason = String(reason || note || '').trim();

        if (
          action !== 'approve' &&
          action !== 'reject' &&
          action !== 'suspend' &&
          action !== 'activate'
        ) {
          res.status(400).json({ error: 'إجراء غير صالح' });
          return;
        }

        const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
        let updated: {
          id: number;
          name: string;
          phone: string;
          email: string;
          username: string;
          approvalStatus: string;
          isActive: boolean;
          storeId: number | null;
          role?: string;
          createdAt?: Date;
        } | null = null;

        try {
          updated = await processSuperAdminMerchantDecision({
            accountId,
            action,
            actorIdentifier: actor,
          });
        } catch (decisionErr) {
          console.warn('processSuperAdminMerchantDecision Drizzle fallback:', formatPgError(decisionErr));
        }

        if (!updated) {
          // Introspected SQL fallback so missing Drizzle columns never block accepting/rejecting a merchant
          const owners = await loadOwnersSafe();
          const target = owners.find((o) => o.id === accountId);
          if (!target) {
            res.status(404).json({ error: 'حساب التاجر غير موجود' });
            return;
          }
          const nextApprovalStatus =
            action === 'approve' || action === 'activate'
              ? 'approved'
              : action === 'reject'
                ? 'rejected'
                : 'suspended';
          const nextIsActive = action === 'approve' || action === 'activate';
          const cols = await getRoutesTableCols('merchant_accounts', false);
          const sets: string[] = [];
          const vals: unknown[] = [];
          if (cols.has('approval_status')) {
            vals.push(nextApprovalStatus);
            sets.push(`approval_status = $${vals.length}`);
          }
          if (cols.has('is_active')) {
            vals.push(nextIsActive);
            sets.push(`is_active = $${vals.length}`);
          }
          if (sets.length > 0) {
            vals.push(accountId);
            await pool.query(
              `UPDATE public.merchant_accounts SET ${sets.join(', ')} WHERE id = $${vals.length}`,
              vals,
            );
          }
          if (target.storeId && (await routesTableExists('stores'))) {
            const stCols = await getRoutesTableCols('stores', false);
            if (stCols.has('status')) {
              const nextStStatus = nextIsActive ? 'active' : 'suspended';
              await pool.query(`UPDATE public.stores SET status = $1 WHERE id = $2`, [
                nextStStatus,
                target.storeId,
              ]);
            }
          }
          if (await routesTableExists('admin_alerts')) {
            await pool
              .query(
                `UPDATE public.admin_alerts SET is_resolved = true, resolved_action = $1, resolved_at = NOW() WHERE account_id = $2 AND is_resolved = false`,
                [nextApprovalStatus, accountId],
              )
              .catch(() => {});
          }
          updated = {
            ...target,
            approvalStatus: nextApprovalStatus,
            isActive: nextIsActive,
          };
        }

        if (decisionReason) {
          await logAudit({
            storeId: updated.storeId,
            actorIdentifier: actor,
            actorRole: 'super_admin',
            action: action === 'reject' ? 'MERCHANT_REJECT_REASON' : 'MERCHANT_DECISION_NOTE',
            targetType: 'merchant_account',
            targetId: updated.id,
            details: `قرار (${action}) للتاجر ${updated.name}: ${decisionReason}`,
          }).catch(() => {});
        }

        // Mirror decision to Supabase so both DBs stay consistent
        if (updated.phone) {
          await syncMerchantAccountToSupabase({
            id: updated.id,
            storeId: updated.storeId,
            role: updated.role || 'owner',
            name: updated.name,
            phone: updated.phone,
            approvalStatus: updated.approvalStatus,
            isActive: updated.isActive,
            createdAt: updated.createdAt || new Date(),
          }).catch(() => {});
        }

        res.json({
          message:
            action === 'approve' || action === 'activate'
              ? 'تم قبول التاجر وتفعيل حسابه بنجاح'
              : action === 'reject'
                ? 'تم رفض طلب التاجر بنجاح'
                : 'تم الحفظ بنجاح',
          merchant: {
            id: updated.id,
            name: updated.name,
            phone: updated.phone,
            email: updated.email,
            username: updated.username,
            approvalStatus: updated.approvalStatus,
            isActive: updated.isActive,
            storeId: updated.storeId,
          },
        });
      } catch (error) {
        console.error('Admin merchant action error:', error);
        res.status(500).json({ error: 'تعذر تحديث حالة التاجر حالياً' });
      }
    },
  );

  app.get('/api/admin/stores', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      await reconcileSupabaseMerchantsIntoPg();

      // Use introspected raw SQL on the exact same PostgreSQL DB as /admin/health
      // so missing optional Drizzle columns never silently drop stores, orders, or pending merchants to 0!
      const [allStores, allOwners, allOrders, productCounts, totalCategories, activeBotsByStore] =
        await Promise.all([
          loadStoresSafe(false).catch((e) => {
            console.error('Admin stores list warning:', formatPgError(e));
            return [] as Array<typeof stores.$inferSelect>;
          }),
          loadOwnersSafe().catch((e) => {
            console.error('Admin owners list warning:', formatPgError(e));
            return [] as SafeAdminOwnerRow[];
          }),
          loadOrdersSafe().catch((e) => {
            console.error('Admin stores stats (orders) warning:', formatPgError(e));
            return [] as SafeAdminOrderRow[];
          }),
          loadProductsCountByStoreSafe().catch((e) => {
            console.error('Admin stores stats (products) warning:', formatPgError(e));
            return { byStore: new Map<number, number>(), total: 0 };
          }),
          loadCategoriesCountSafe().catch(() => 0),
          loadActiveBotsByStoreSafe().catch(() => new Map<number, number>()),
        ]);

      const storeById = new Map<number, (typeof allStores)[number]>();
      allStores.forEach((st) => storeById.set(st.id, st));

      const ownerByStoreId = new Map<number, SafeAdminOwnerRow>();
      allOwners.forEach((o) => {
        if (o.storeId && !ownerByStoreId.has(o.storeId)) ownerByStoreId.set(o.storeId, o);
      });

      // Store activation is controlled only by an explicit super-admin decision.

      const merchantsWithStore = allOwners.map((o) => {
        const st = o.storeId ? storeById.get(o.storeId) : undefined;
        return {
          ...o,
          name: o.name || 'تاجر',
          phone: o.phone || '',
          storeName: st?.name || '',
          storeCode: st?.storeCode || '',
          storeStatus: st?.status || null,
        };
      });

      const formatAdminOrder = (o: SafeAdminOrderRow, st?: (typeof allStores)[number]) => ({
        id: o.id,
        storeId: o.storeId,
        storeName: st?.name || '',
        storeCode: st?.storeCode || '',
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        customerAddress: o.customerAddress || '',
        items: Array.isArray(o.items) ? o.items : [],
        subtotal: Number(o.subtotal || 0),
        deliveryFee: Number(o.deliveryFee || 0),
        discount: Number(o.discount || 0),
        total: Number(o.total || 0),
        status: o.status,
        paymentMethod: o.paymentMethod || 'cod',
        paymentStatus: o.paymentStatus,
        walletType: o.walletType || '',
        paymentReference: o.paymentReference || '',
        paymentReceiptUrl: o.paymentReceiptUrl || '',
        createdAt: o.createdAt,
      });

      const enriched = allStores.map((st) => {
        const stOrders = allOrders.filter((o) => o.storeId === st.id);
        const stRevenue = stOrders
          .filter((o) => o.status === 'delivered')
          .reduce((s, o) => s + Number(o.total || 0), 0);
        const stProdCount = productCounts.byStore.get(st.id) || 0;
        const owner = ownerByStoreId.get(st.id) || null;

        return {
          ...st,
          ownerPhone: st.ownerPhone || '',
          phone: st.phone || '',
          whatsapp: st.whatsapp || '',
          notifyWhatsappPhone: st.notifyWhatsappPhone || '',
          notifySmsPhone: st.notifySmsPhone || '',
          deliveryFee: Number(st.deliveryFee || 0),
          minOrder: Number(st.minOrder || 0),
          ownerAccountId: owner?.id || null,
          ownerName: owner?.name || 'تاجر',
          ownerApprovalStatus: owner?.approvalStatus || null,
          orders: stOrders.map((o) => formatAdminOrder(o, st)),
          stats: {
            ordersCount: stOrders.length,
            deliveredRevenue: stRevenue,
            productsCount: Number(stProdCount),
            activeBots: activeBotsByStore.get(st.id) || 0,
          },
        };
      });

      const enrichedOrders = allOrders.map((o) => formatAdminOrder(o, storeById.get(o.storeId)));

      res.json({
        stores: enriched,
        merchants: merchantsWithStore,
        orders: enrichedOrders,
        totalOrders: allOrders.length,
        totalProducts: productCounts.total,
        totalCategories,
      });
    } catch (error) {
      console.error('Admin stores error:', error);
      res.status(500).json({ error: 'تعذر تحميل البيانات حالياً، يرجى المحاولة لاحقاً' });
    }
  });

  app.post('/api/admin/stores', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const b = req.body as {
        merchantName?: string;
        ownerName?: string;
        storeName?: string;
        name?: string;
        storeType?: string;
        phone?: string;
        ownerPhone?: string;
      };

      const name = String(b.storeName || b.name || '').trim();
      const merchantName = String(b.merchantName || b.ownerName || '').trim() || (name ? `مالك ${name}` : '');
      const requestedType = String(b.storeType || 'restaurant').trim();
      const allSectorsForCreate = await getAllGlobalSectors();
      const validType =
        allSectorsForCreate.find((t) => t.key === requestedType) || STORE_TYPES[0];
      const rawPhone = String(b.phone || b.ownerPhone || '').trim();
      const ownerPhone = normalizeYemenPhone(rawPhone);

      if (!name || !merchantName || !rawPhone) {
        res.status(400).json({
          error: 'يرجى إدخال اسم التاجر، رقم الواتساب، واسم المتجر',
        });
        return;
      }
      if (!ownerPhone) {
        res.status(400).json({ error: INVALID_YEMEN_PHONE_MSG });
        return;
      }

      const phoneVariants = phoneVariantsList(ownerPhone);
      const tempPassword = generateTemporaryPassword();
      const creationResult = await db.transaction(async (tx) => {
        // Shared lock with merchant self-provisioning prevents duplicate owner/store records.
        await tx.execute(sql`SELECT pg_advisory_xact_lock(741852967)`);
        const [existingStoreByName] = await tx
          .select()
          .from(stores)
          .where(sql`LOWER(TRIM(${stores.name})) = LOWER(TRIM(${name}))`)
          .limit(1);
        if (existingStoreByName) return { kind: 'name-duplicate' as const, store: existingStoreByName };

        const [existingStoreByPhone] = await tx
          .select()
          .from(stores)
          .where(inArray(stores.ownerPhone, phoneVariants))
          .orderBy(asc(stores.id))
          .limit(1);
        if (existingStoreByPhone) return { kind: 'phone-duplicate' as const, store: existingStoreByPhone };

        const [existingOwnerAccount] = await tx
          .select()
          .from(merchantAccounts)
          .where(
            and(
              eq(merchantAccounts.role, 'owner'),
              or(
                inArray(merchantAccounts.phone, phoneVariants),
                inArray(merchantAccounts.username, phoneVariants),
              ),
            ),
          )
          .orderBy(asc(merchantAccounts.id))
          .for('update')
          .limit(1);
        if (existingOwnerAccount?.storeId) return { kind: 'owner-linked' as const };

        const storeCode = await generateNextStoreCode(tx);
        const slug = storeCode.toLowerCase();
        const [created] = await tx
          .insert(stores)
          .values({
            storeCode,
            slug,
            storeType: validType.key,
            name,
            description: `${validType.label} — ${name}`,
            logoUrl: '',
            coverUrl: getCategoriesForStoreType(validType.key)[0]?.imageUrl || '',
            ownerPhone,
            phone: ownerPhone,
            whatsapp: ownerPhone,
            notifyWhatsappPhone: ownerPhone,
            notifySmsPhone: ownerPhone,
            deliveryFee: '0',
            minOrder: '0',
            isOpen: true,
            status: 'active',
            emergencyLocked: false,
            testMode: true,
          })
          .returning();
        if (!created) throw new Error('تعذر إنشاء المتجر');

        let createdMerchant: typeof merchantAccounts.$inferSelect | undefined;
        if (existingOwnerAccount) {
          const [updatedAcc] = await tx
            .update(merchantAccounts)
            .set({
              storeId: created.id,
              approvalStatus: 'approved',
              name: merchantName,
              phone: ownerPhone,
              isActive: true,
            })
            .where(eq(merchantAccounts.id, existingOwnerAccount.id))
            .returning();
          createdMerchant = updatedAcc;
        } else {
          const [insertedAcc] = await tx
            .insert(merchantAccounts)
            .values({
              storeId: created.id,
              role: 'owner',
              approvalStatus: 'approved',
              name: merchantName,
              phone: ownerPhone,
              email: '',
              username: storeCode,
              passwordHash: hashPassword(tempPassword),
              mustChangePassword: false,
              twoFactorEnabled: true,
              isActive: true,
            })
            .returning();
          createdMerchant = insertedAcc;
        }
        if (!createdMerchant) throw new Error('تعذر ربط حساب التاجر بالمتجر');
        return { kind: 'created' as const, created, createdMerchant, storeCode };
      });

      if (creationResult.kind === 'name-duplicate') {
        res.status(409).json({ error: `اسم المتجر "${name}" مسجل بالفعل برمز ${creationResult.store.storeCode}` });
        return;
      }
      if (creationResult.kind === 'phone-duplicate') {
        res.status(409).json({ error: `هذا التاجر لديه متجر مسجل بالفعل برمز ${creationResult.store.storeCode} (${creationResult.store.name})` });
        return;
      }
      if (creationResult.kind === 'owner-linked') {
        res.status(409).json({ error: 'هذا التاجر مرتبط بمتجر مسجل مسبقاً — لا يمكن تكرار المتجر' });
        return;
      }
      const { created, createdMerchant, storeCode } = creationResult;

      // Provision categories & isolated bot channels/flows for this store
      await provisionStoreByType(created.id, validType.key);

      try {
        const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
        await logAudit({
          storeId: created.id,
          actorIdentifier: actor,
          actorRole: 'super_admin',
          action: 'STORE_CREATED',
          targetType: 'store',
          targetId: storeCode,
          details: `إنشاء متجر جديد "${name}" (${validType.label}) للتاجر "${merchantName}" برمز ${storeCode}`,
        });
      } catch {
        // Non-blocking audit log
      }

      await syncStoreToSupabase({
        id: created.id,
        ownerAccountId: createdMerchant.id,
        storeCode: created.storeCode,
        storeType: created.storeType,
        name: created.name,
        whatsapp: created.whatsapp || created.ownerPhone || created.phone,
        emergencyLocked: created.emergencyLocked,
        status: created.status,
        createdAt: created.createdAt,
      }).catch(() => {});
      await syncMerchantAccountToSupabase({
        id: createdMerchant.id,
        storeId: created.id,
        role: createdMerchant.role,
        name: createdMerchant.name,
        phone: createdMerchant.phone,
        approvalStatus: createdMerchant.approvalStatus,
        isActive: createdMerchant.isActive,
        createdAt: createdMerchant.createdAt,
      }).catch(() => {});

      res.status(201).json({
        store: created,
        merchant: {
          id: createdMerchant.id,
          name: createdMerchant.name,
          phone: createdMerchant.phone,
          approvalStatus: createdMerchant.approvalStatus,
          storeId: createdMerchant.storeId,
          isActive: createdMerchant.isActive,
        },
        credentials: {
          storeCode,
          username: storeCode,
          ownerPhone,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'تعذر إنشاء المتجر';
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/admin/stores/:storeId', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      const b = req.body as {
        name?: string;
        storeType?: string;
        ownerPhone?: string;
        whatsapp?: string;
        isOpen?: boolean;
        status?: 'active' | 'pending' | 'suspended';
        emergencyLocked?: boolean;
      };

      const allSectorsForPatch = await getAllGlobalSectors();
      const validStoreType =
        b.storeType !== undefined &&
        allSectorsForPatch.some((t) => t.key === String(b.storeType).trim())
          ? String(b.storeType).trim()
          : undefined;
      if (b.name !== undefined) {
        const cleanNextName = String(b.name).trim();
        if (cleanNextName.length < 2) {
          res.status(400).json({ error: 'اسم المتجر قصير جداً' });
          return;
        }
        const [dupStore] = await db
          .select({ id: stores.id })
          .from(stores)
          .where(sql`LOWER(TRIM(${stores.name})) = LOWER(TRIM(${cleanNextName})) AND ${stores.id} <> ${storeId}`)
          .limit(1);
        if (dupStore) {
          res.status(409).json({ error: `اسم المتجر "${cleanNextName}" مسجل بالفعل` });
          return;
        }
      }

      let normOwnerPhone: string | undefined = undefined;
      if (b.ownerPhone !== undefined && String(b.ownerPhone).trim() !== '') {
        const p = normalizeYemenPhone(b.ownerPhone);
        if (!p) {
          res.status(400).json({ error: INVALID_YEMEN_PHONE_MSG });
          return;
        }
        normOwnerPhone = p;
      }
      let normWhatsapp: string | undefined = undefined;
      if (b.whatsapp !== undefined && String(b.whatsapp).trim() !== '') {
        const w = normalizeYemenPhone(b.whatsapp);
        if (!w) {
          res.status(400).json({ error: INVALID_YEMEN_PHONE_MSG });
          return;
        }
        normWhatsapp = w;
      }

      if (b.status !== undefined && !['active', 'pending', 'suspended'].includes(String(b.status))) {
        res.status(400).json({ error: 'حالة المتجر غير صالحة' });
        return;
      }

      const [updated] = await db
        .update(stores)
        .set({
          name: b.name !== undefined ? String(b.name).trim() : undefined,
          storeType: validStoreType,
          ownerPhone: normOwnerPhone,
          whatsapp: normWhatsapp,
          isOpen: b.isOpen !== undefined ? Boolean(b.isOpen) : undefined,
          status: b.status !== undefined ? b.status : undefined,
          emergencyLocked: b.emergencyLocked !== undefined ? Boolean(b.emergencyLocked) : undefined,
        })
        .where(eq(stores.id, storeId))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }

      const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
      const actionLabel =
        b.emergencyLocked !== undefined
          ? b.emergencyLocked
            ? 'EMERGENCY_LOCK_ON'
            : 'EMERGENCY_LOCK_OFF'
          : b.status === 'suspended'
            ? 'STORE_SUSPENDED'
            : 'STORE_ACTIVATED';

      await logAudit({
        storeId: updated.id,
        actorIdentifier: actor,
        actorRole: 'super_admin',
        action: actionLabel,
        targetType: 'store',
        targetId: updated.storeCode,
        details: `${actionLabel} للمتجر ${updated.name} (${updated.storeCode})`,
      });

      res.json({ store: updated });
    } catch (error) {
      console.error('Admin update store error:', error);
      res.status(500).json({ error: 'تعذر تحديث المتجر' });
    }
  });

  app.delete('/api/admin/stores/:storeId', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const storeId = Number(req.params.storeId);
      if (!Number.isSafeInteger(storeId) || storeId <= 0) {
        res.status(400).json({ error: 'معرّف المتجر غير صالح' });
        return;
      }
      const [store] = await db.select().from(stores).where(eq(stores.id, storeId)).limit(1);
      if (!store) {
        res.status(404).json({ error: 'المتجر غير موجود' });
        return;
      }
      // Explicit platform-admin deletion follows declared FK cascades for this store.
      const linkedMerchantAccounts = await db
        .select({ id: merchantAccounts.id })
        .from(merchantAccounts)
        .where(eq(merchantAccounts.storeId, storeId));
      await db.transaction(async (tx) => {
        await tx.delete(stores).where(eq(stores.id, storeId));
      });
      const mirrorDeletes = await Promise.all([
        deleteSupabaseById('stores', storeId),
        ...linkedMerchantAccounts.flatMap((account) => [
          deleteSupabaseById('merchant_accounts', account.id),
          deleteSupabaseById('users', account.id),
        ]),
      ]);
      const mirrorWarnings = mirrorDeletes.filter((mirror) => !mirror.ok).map((mirror) => mirror.error || `تعذر حذف ${mirror.table}`);
      for (const warning of mirrorWarnings) console.warn('Deleted store mirror warning:', warning);
      await logAudit({
        storeId: null,
        actorIdentifier: req.merchantSession?.username || req.dbUser?.email || 'super_admin',
        actorRole: 'super_admin',
        action: 'STORE_DELETED', targetType: 'store', targetId: store.storeCode,
        details: `حذف المتجر نهائياً: ${store.name} (${store.storeCode})`,
      });
      res.json({ ok: true, message: 'تم حذف المتجر وجميع البيانات المرتبطة به وفق علاقات قاعدة البيانات', mirrorWarnings });
    } catch (error) {
      console.error('Admin delete store error:', error);
      res.status(500).json({ error: formatPgSaveError(error, 'تعذر حذف المتجر') });
    }
  });

  app.get('/api/admin/audit-logs', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const rows = await db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt))
        .limit(150);
      res.json({ logs: rows });
    } catch {
      res.status(500).json({ error: 'تعذر جلب سجل التعديلات' });
    }
  });

  app.get('/api/admin/backups', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const logs = await getRecentBackupLogs();
      res.json({ backups: logs });
    } catch {
      res.status(500).json({ error: 'تعذر جلب النسخ الاحتياطية' });
    }
  });

  app.post('/api/admin/backups/run', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const backup = await runDatabaseBackup('manual');
      const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
      await logAudit({
        actorIdentifier: actor,
        actorRole: 'super_admin',
        action: 'MANUAL_BACKUP_RUN',
        targetType: 'backup',
        targetId: backup.id,
        details: `تم إنشاء نسخة احتياطية يدوية (${backup.fileName})`,
      });
      res.status(201).json({ backup });
    } catch (error) {
      console.error('Manual backup error:', error);
      res.status(500).json({ error: 'تعذر إنشاء النسخة الاحتياطية' });
    }
  });

  app.get('/api/admin/backups/:backupId/verify', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const backupId = Number(req.params.backupId);
      if (!Number.isSafeInteger(backupId) || backupId <= 0) {
        res.status(400).json({ ok: false, error: 'معرّف النسخة غير صالح' });
        return;
      }
      const [row] = await db.select().from(backupLogs).where(eq(backupLogs.id, backupId)).limit(1);
      if (!row) {
        res.status(404).json({ ok: false, error: 'النسخة غير موجودة' });
        return;
      }
      res.json({ ok: true, backup: verifyDatabaseBackup(row.fileName) });
    } catch (error) {
      res.status(400).json({ ok: false, error: safeAuthError(error, 'تعذر التحقق من النسخة الاحتياطية') });
    }
  });

  app.get('/api/admin/backups/:backupId/download', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const backupId = Number(req.params.backupId);
      const [row] = await db.select().from(backupLogs).where(eq(backupLogs.id, backupId)).limit(1);
      if (!row) {
        res.status(404).json({ error: 'النسخة غير موجودة' });
        return;
      }
      const safeName = path.basename(row.fileName);
      const target = path.resolve(BACKUPS_DIR, safeName);
      if (!target.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(target)) {
        res.status(404).json({ error: 'ملف النسخة غير موجود على الخادم' });
        return;
      }
      res.download(target, safeName);
    } catch {
      res.status(500).json({ error: 'تعذر تحميل النسخة' });
    }
  });

  // (GET /api/webhooks/whatsapp/by-number is registered earlier before parameterized webhook routes)

  // Super Admin ONLY: Test OTP section strictly for 771303316 (NEVER exposed to any other merchant)
  app.get('/api/admin/otp-test-code', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const latest = await getSuperAdminLatestTestOtp();
      res.json({
        allowedPhone: '771303316',
        otp: latest,
      });
    } catch {
      res.status(500).json({ error: 'تعذر جلب كود الاختبار' });
    }
  });

  // Super Admin ONLY: Read masked WhatsApp Cloud API settings
  app.get(
    '/api/admin/whatsapp-cloud-settings',
    requireAuth,
    requireAdmin,
    async (_req: AuthRequest, res: Response) => {
      try {
        const settings = await getMaskedPlatformWhatsAppCloudConfig();
        res.json({ settings });
      } catch {
        res.status(500).json({ error: 'تعذر جلب إعدادات واتساب Cloud API' });
      }
    },
  );

  // Super Admin ONLY: Save encrypted WhatsApp Cloud API settings (no code edit needed)
  app.put(
    '/api/admin/whatsapp-cloud-settings',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const body = (req.body || {}) as {
          accessToken?: string;
          phoneNumberId?: string;
          verifyToken?: string;
        };
        const settings = await savePlatformWhatsAppCloudConfig({
          accessToken: typeof body.accessToken === 'string' ? body.accessToken : undefined,
          phoneNumberId: typeof body.phoneNumberId === 'string' ? body.phoneNumberId : undefined,
          verifyToken: typeof body.verifyToken === 'string' ? body.verifyToken : undefined,
        });
        const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
        await logAudit({
          actorIdentifier: actor,
          actorRole: 'super_admin',
          action: 'WHATSAPP_CLOUD_API_UPDATED',
          targetType: 'system_setting',
          targetId: 'whatsapp_cloud_api',
          details: `تحديث إعدادات WhatsApp Cloud API (Phone ID: ${settings.phoneNumberId || 'غير محدد'}، Verify Token: ${settings.verifyToken ? 'مضبوط' : 'فارغ'}، Access Token: ${settings.hasAccessToken ? 'محفوظ ومشفّر' : 'غير محدد'})`,
        });
        res.json({ ok: true, settings });
      } catch (err) {
        console.error('Save WhatsApp Cloud settings error:', err);
        res.status(500).json({ error: 'تعذر حفظ إعدادات واتساب Cloud API' });
      }
    },
  );

  // Super Admin ONLY: Full 30-check zero-hiding system diagnostics
  app.get('/api/admin/health', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const host = req.get('host') || `127.0.0.1:${process.env['PORT'] || 3000}`;
      const proto = req.protocol || 'http';
      const selfBase = `${proto}://${host}`;
      const report = await runFullSystemHealthChecks(selfBase);
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل تشغيل الفحص الشامل: ${message}` });
    }
  });

  // Super Admin ONLY: Unblock all locked numbers and clear OTP challenges (never deletes merchants/stores)
  app.post(
    '/api/admin/health/unblock-all',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const result = await unblockAllAccountsAndOtp();
        const actor = req.merchantSession?.username || req.dbUser?.email || 'super_admin';
        await logAudit({
          actorIdentifier: actor,
          actorRole: 'super_admin',
          action: 'ADMIN_UNBLOCK_ALL_OTP',
          targetType: 'merchant_account',
          targetId: 'all',
          details: `فك حظر ${result.unblockedAccountsCount} حساب وتصفير ${result.clearedSqlOtpCount} كود تحقق`,
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: `فشل فك الحظر: ${message}` });
      }
    },
  );
  // Super Admin ONLY: Strictly read-only inspection of ALL database tables, columns, FK links, and sample records
  app.get('/api/admin/tables', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const report = await runDatabaseTablesReport();
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل قراءة جداول قاعدة البيانات: ${message}` });
    }
  });

  // Super Admin ONLY: Read-only export manifest & downloadable TXT/SQL files (no mutations, no secrets)
  app.get('/api/admin/exports', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const manifest = await listExportFilesManifest();
      res.json(manifest);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل تجهيز قائمة التصدير: ${message}` });
    }
  });

  app.get('/api/admin/exports/file/:key', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const key = String(req.params['key'] || '');
      const { spec, content } = readWhitelistedExportFile(key);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${spec.downloadName}"`);
      res.send(content);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(404).json({ error: message });
    }
  });

  app.get('/api/admin/exports/bundle/bot', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const content = buildAllBotFilesBundleText();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="snookita_all_bot_files.txt"');
      res.send(content);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل تجميع ملفات البوت: ${message}` });
    }
  });

  app.get('/api/admin/exports/database/schema', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const { filename, content } = await buildDatabaseSchemaReportText();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل تصدير هيكل القاعدة: ${message}` });
    }
  });

  app.get('/api/admin/exports/database/create-sql', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const { filename, content } = await buildCreateTablesSqlText();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل تصدير ملف CREATE TABLE: ${message}` });
    }
  });

  app.get('/api/admin/exports/database/inserts-sql', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const { filename, content } = await buildDataInsertsSqlText();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل تصدير ملف INSERT: ${message}` });
    }
  });

  app.get('/api/admin/exports/database/full-sql', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const { filename, content } = await buildFullDatabaseDumpSqlText();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل تصدير النسخة الكاملة: ${message}` });
    }
  });

  app.get('/api/admin/exports/project-files', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const listing = listAllProjectFiles();
      res.json(listing);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: `فشل قراءة قائمة ملفات المشروع: ${message}` });
    }
  });

  app.get('/api/admin/exports/project-zip', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
    try {
      const includeDb = String(req.query['includeDb'] ?? '1') !== '0';
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `snookita-full-project-${stamp}.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      await streamFullProjectZip(res, { includeDbDump: includeDb });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!res.headersSent) {
        res.status(500).json({ error: `فشل تجهيز ملف ZIP: ${message}` });
      } else {
        res.end();
      }
    }
  });

  // The project archive contains proprietary source and may include runtime assets.
  // Keep it behind the same authentication and admin authorization as other exports.
  app.get('/api/exports/download-all.zip', requireAuth, requireAdmin, async (_req: AuthRequest, res: Response) => {
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      const filename = `snookita-full-project-${stamp}.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      await streamFullProjectZip(res, { includeDbDump: false });
    } catch (err) {
      console.error('Direct project ZIP export error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'تعذر تجهيز ملف ZIP حالياً' });
      } else {
        res.end();
      }
    }
  });
}
