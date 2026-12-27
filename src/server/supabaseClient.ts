import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

export const EXPECTED_SUPABASE_PROJECT_REF = 'iubyxdlutaurjhlpkwrx';
export const DEFAULT_SUPABASE_URL = `https://${EXPECTED_SUPABASE_PROJECT_REF}.supabase.co`;

export interface SupabaseConfigStatus {
  projectRef: string;
  url: string;
  urlPrefix: string;
  configured: boolean;
  hasUrl: boolean;
  hasAnonKey: boolean;
  hasServiceRoleKey: boolean;
  hasDirectDbUrl: boolean;
  missingVars: string[];
  message: string;
}

function normalizeSupabaseUrl(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned) return '';
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (/^[a-z0-9]{15,30}$/i.test(cleaned)) {
    return `https://${cleaned}.supabase.co`;
  }
  return cleaned;
}

export function getSupabaseUrl(): string {
  const fromEnv = normalizeSupabaseUrl(
    String(process.env['SUPABASE_URL'] || process.env['VITE_SUPABASE_URL'] || ''),
  );
  const resolved = fromEnv || DEFAULT_SUPABASE_URL;
  if (!process.env['SUPABASE_URL']) {
    process.env['SUPABASE_URL'] = resolved;
  }
  return resolved;
}

export function getSupabaseUrlPrefix(): string {
  return getSupabaseUrl().slice(0, 20);
}

function getSupabaseAnonKey(): string {
  const resolved = String(
    process.env['SUPABASE_ANON_KEY'] ||
      process.env['SUPABASE_KEY'] ||
      process.env['VITE_SUPABASE_ANON_KEY'] ||
      process.env['VITE_SUPABASE_KEY'] ||
      '',
  ).trim();
  if (resolved && !process.env['SUPABASE_KEY']) {
    process.env['SUPABASE_KEY'] = resolved;
  }
  return resolved;
}

function getSupabaseServerKey(): string {
  return String(process.env['SUPABASE_SERVICE_ROLE_KEY'] || '').trim();
}

function getSupabaseDirectDbUrl(): string {
  return String(
    process.env['SUPABASE_DB_URL'] || process.env['DATABASE_URL'] || '',
  ).trim();
}

function resolveProjectRef(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.split('.')[0] || '';
  } catch {
    return '';
  }
}

export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  const url = getSupabaseUrl();
  const urlPrefix = url.slice(0, 20);
  const anonKey = getSupabaseAnonKey();
  const serverKey = getSupabaseServerKey();
  const dbUrl = getSupabaseDirectDbUrl();

  const hasUrl = Boolean(url);
  const hasAnonKey = Boolean(anonKey);
  const hasServiceRoleKey = Boolean(serverKey);
  const hasDirectDbUrl = Boolean(dbUrl);

  const missingVars: string[] = [];
  if (!hasServiceRoleKey) missingVars.push('SUPABASE_SERVICE_ROLE_KEY');

  const projectRef = resolveProjectRef(url);
  const configured = hasUrl && hasServiceRoleKey;
  const message = configured
    ? `مرتبط بمشروع Supabase (${projectRef}) — مفتاح الخادم مضبوط`
    : `عنوان مشروع Supabase مضبوط (${urlPrefix})، لكن SUPABASE_SERVICE_ROLE_KEY غير موجود في Environment.`;

  return {
    projectRef,
    url,
    urlPrefix,
    configured,
    hasUrl,
    hasAnonKey,
    hasServiceRoleKey,
    hasDirectDbUrl,
    missingVars,
    message,
  };
}

function buildSupabaseHeaders(
  anonKey: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

function sanitizeSupabaseText(raw: string): string {
  return raw
    .replace(/(apikey|authorization|token|key|secret|password|preview_code|previewCode)\s*[:=]\s*("[^"]*"|\S+)/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .slice(0, 500);
}

/**
 * Automatically ensures users, merchant_accounts, stores, otp_challenges, whatsapp_settings
 * and request_otp / verify_otp RPCs exist when SUPABASE_DB_URL / DATABASE_URL is provided.
 * Also logs the first 20 characters of SUPABASE_URL to the console for verification.
 */
export async function ensureSupabaseSchemaOnStartup(): Promise<{
  status: 'applied' | 'skipped_no_db_url' | 'skipped_auto_apply_disabled' | 'skipped_missing_service_role' | 'failed';
  detail: string;
}> {
  const url = getSupabaseUrl();
  console.log(`[Supabase] URL (first 20 chars): ${url.slice(0, 20)}`);

  const dbUrl = getSupabaseDirectDbUrl();
  if (process.env['AUTO_APPLY_SUPABASE_SCHEMA'] !== 'true') {
    return {
      status: 'skipped_auto_apply_disabled',
      detail: 'التطبيق التلقائي لمخطط Supabase معطل افتراضياً لحماية قاعدة الإنتاج؛ راجع السكربت وشغّله يدوياً بعد النسخ الاحتياطي والموافقة.',
    };
  }
  if (!dbUrl) {
    return {
      status: 'skipped_no_db_url',
      detail:
        'لا يوجد SUPABASE_DB_URL لإنشاء الجداول تلقائياً — راجع ملف supabase/schema.sql وشغّله يدوياً بعد النسخ الاحتياطي والموافقة.',
    };
  }
  if (!getSupabaseServerKey()) {
    return {
      status: 'skipped_missing_service_role',
      detail: 'تم تجاوز تهيئة مخطط Supabase لأن SUPABASE_SERVICE_ROLE_KEY غير مضبوط.',
    };
  }

  const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    return {
      status: 'failed',
      detail: 'ملف supabase/schema.sql غير موجود',
    };
  }

  const sqlText = fs.readFileSync(schemaPath, 'utf8');
  const pool = new Pool({
    connectionString: dbUrl,
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 10000,
  });

  try {
    await pool.query(sqlText);
    console.log(
      `Supabase schema verified/created on project (${resolveProjectRef(url)}): users, merchant_accounts, stores, otp_challenges, whatsapp_settings`,
    );
    return {
      status: 'applied',
      detail: 'تم التحقق من وإنشاء جداول users و otp_challenges و stores تلقائياً.',
    };
  } catch (err) {
    const detail = sanitizeSupabaseText(err instanceof Error ? err.message : String(err));
    console.error('Supabase auto-schema error:', detail);
    return { status: 'failed', detail };
  } finally {
    await pool.end().catch(() => undefined);
  }
}

export interface SupabaseRequestOtpResult {
  ok: boolean;
  success?: boolean;
  mode?: string;
  previewCode?: string;
  method?: 'rpc_request_otp' | 'rest_otp_challenges_insert';
  urlPrefix: string;
  challengeId?: number;
  accountId?: number;
  maskedPhone?: string;
  isNewMerchant?: boolean;
  approvalStatus?: string;
  expiresAt?: string;
  locked?: boolean;
  error?: string;
}

/**
 * Persists an OTP challenge in Supabase project iubyxdlutaurjhlpkwrx using the server-only SUPABASE_SERVICE_ROLE_KEY.
 * Strictly returns ok: true ONLY when Supabase returns a real saved row with an id/challenge_id.
 * Never hides real Supabase HTTP/PostgREST/RLS errors.
 */
export async function callSupabaseRequestOtp(_params: {
  phone: string;
  name?: string;
  isRegistration?: boolean;
  code?: string;
  expiresAtIso?: string;
}): Promise<SupabaseRequestOtpResult> {
  return {
    ok: false,
    urlPrefix: getSupabaseUrlPrefix(),
    error: 'OTP challenges are handled only by the primary PostgreSQL database.',
  };
}

export async function callSupabaseVerifyOtp(_params: {
  phone: string;
  code: string;
  challengeId?: number | null;
}): Promise<{ ok: boolean; error?: string; locked?: boolean }> {
  return {
    ok: false,
    error: 'OTP verification is handled only by the primary PostgreSQL database.',
  };
}

export interface SupabaseTableColumnInfo {
  name: string;
  type: string;
  format: string;
  isPrimaryKey: boolean;
}

export interface SupabaseTableSchemaInfo {
  name: string;
  columns: SupabaseTableColumnInfo[];
  rowCount: number | null;
}

export async function inspectSupabaseSchema(): Promise<{
  ok: boolean;
  url: string;
  tableCount: number;
  tables: Array<{
    name: string;
    exists: boolean;
    httpStatus: number;
    rowCount: number | null;
    sampleColumns: string[];
    error?: string;
  }>;
  error?: string;
}> {
  const url = getSupabaseUrl();
  const anonKey = getSupabaseServerKey();
  if (!anonKey) {
    return {
      ok: false,
      url,
      tableCount: 0,
      tables: [],
      error: 'SUPABASE_SERVICE_ROLE_KEY غير موجود في Environment',
    };
  }
  const candidates = [
    'merchant_accounts',
    'users',
    'stores',
    'categories',
    'products',
    'orders',
    'order_items',
    'otp_challenges',
  ];
  const candidateColumns: Record<string, string[]> = {
    merchant_accounts: ['id', 'store_id', 'role', 'name', 'phone', 'email', 'username', 'password_hash', 'approval_status', 'must_change_password', 'two_factor_enabled', 'failed_attempts', 'locked_until', 'is_active', 'created_at'],
    users: ['id', 'uid', 'email', 'name', 'phone', 'role', 'approval_status', 'store_id', 'is_active', 'created_at'],
    stores: ['id', 'owner_account_id', 'store_code', 'slug', 'store_type', 'name', 'description', 'logo_url', 'cover_url', 'owner_phone', 'phone', 'whatsapp', 'address', 'location_url', 'delivery_fee', 'min_order', 'delivery_time_text', 'is_open', 'emergency_locked', 'opening_time', 'closing_time', 'wallet_enabled', 'wallet_type', 'wallet_number', 'wallet_numbers_json', 'status', 'owner_uid', 'owner_email', 'test_mode', 'bot_enabled', 'app_enabled', 'created_at'],
    categories: ['id', 'store_id', 'parent_id', 'level', 'name', 'emoji', 'color_hex', 'bg_hex', 'image_url', 'sort_order', 'is_active', 'created_at'],
    products: ['id', 'store_id', 'category_id', 'template_id', 'unit_id', 'unit_name', 'name', 'emoji', 'description', 'price', 'old_price', 'cost_price', 'image_url', 'thumb_url', 'is_featured', 'is_active', 'created_at'],
    orders: ['id', 'order_number', 'store_id', 'customer_id', 'channel', 'customer_name', 'customer_phone', 'customer_address', 'items', 'subtotal', 'delivery_fee', 'discount', 'coupon_code', 'total', 'profit', 'status', 'payment_method', 'wallet_type', 'payment_reference', 'payment_receipt_url', 'payment_status', 'cancel_request_note', 'escalation_sent', 'created_at', 'updated_at'],
    order_items: ['id', 'order_id', 'product_id', 'variant_id', 'variant_label', 'product_name', 'price_at_purchase', 'cost_price', 'quantity', 'profit_per_item', 'price', 'unit_price', 'subtotal', 'created_at'],
    otp_challenges: ['id', 'account_id', 'phone', 'code', 'expires_at', 'is_consumed', 'consumed', 'created_at'],
  };
  const tables: Array<{
    name: string;
    exists: boolean;
    httpStatus: number;
    rowCount: number | null;
    sampleColumns: string[];
    error?: string;
  }> = [];

  for (const name of candidates) {
    try {
      const resp = await fetch(`${url}/rest/v1/${encodeURIComponent(name)}?select=*&limit=1`, {
        method: 'GET',
        headers: buildSupabaseHeaders(anonKey, { Prefer: 'count=exact' }),
      });
      const range = resp.headers.get('content-range');
      let rowCount: number | null = null;
      if (range && range.includes('/')) {
        const tail = range.slice(range.lastIndexOf('/') + 1).trim();
        const num = Number(tail);
        if (Number.isFinite(num)) rowCount = num;
      }
      const raw = await resp.text().catch(() => '');
      if (resp.ok) {
        let sampleColumns: string[] = [];
        try {
          const rows = JSON.parse(raw || '[]');
          if (Array.isArray(rows) && rows[0] && typeof rows[0] === 'object') {
            sampleColumns = Object.keys(rows[0]);
          }
        } catch {
          // ignore
        }
        if (sampleColumns.length === 0) {
          const toProbe = candidateColumns[name] || ['id'];
          const found: string[] = [];
          await Promise.all(
            toProbe.map(async (col) => {
              const cr = await fetch(
                `${url}/rest/v1/${encodeURIComponent(name)}?select=${encodeURIComponent(col)}&limit=0`,
                { method: 'GET', headers: buildSupabaseHeaders(anonKey) },
              ).catch(() => null);
              if (cr && cr.ok) found.push(col);
            }),
          );
          sampleColumns = toProbe.filter((c) => found.includes(c));
        }
        tables.push({ name, exists: true, httpStatus: resp.status, rowCount, sampleColumns });
      } else {
        tables.push({
          name,
          exists: false,
          httpStatus: resp.status,
          rowCount: null,
          sampleColumns: [],
          error: sanitizeSupabaseText(raw),
        });
      }
    } catch (err) {
      tables.push({
        name,
        exists: false,
        httpStatus: 0,
        rowCount: null,
        sampleColumns: [],
        error: sanitizeSupabaseText(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  const existingCount = tables.filter((t) => t.exists).length;
  return { ok: true, url, tableCount: existingCount, tables };
}

function toBigIntId(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

function toYemen967OrEmpty(raw: unknown): string {
  const digits = String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/\D/g, '');
  if (!digits) return '';
  let d = digits;
  if (d.startsWith('00967')) d = d.slice(5);
  else if (d.startsWith('967')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 9 && d.startsWith('7')) return `967${d}`;
  return '';
}

function toAllowedRole(raw: unknown): 'super_admin' | 'owner' | null {
  const r = String(raw || '').toLowerCase();
  if (r === 'super_admin') return 'super_admin';
  if (r === 'owner') return 'owner';
  return null;
}

function toAllowedApproval(raw: unknown): 'pending' | 'approved' | 'rejected' | 'suspended' {
  const s = String(raw || '').toLowerCase();
  if (s === 'pending' || s === 'approved' || s === 'rejected' || s === 'suspended') return s;
  return 'approved';
}

function toAllowedStoreStatus(raw: unknown): 'pending' | 'active' | 'suspended' {
  const s = String(raw || '').toLowerCase();
  if (s === 'pending' || s === 'active' || s === 'suspended') return s;
  return 'active';
}

export interface SupabaseSyncResult {
  ok: boolean;
  table: string;
  id?: number | null;
  error?: string;
}

async function upsertSupabaseTable(
  table: string,
  payload: Record<string, unknown>,
  onConflict = 'id',
): Promise<SupabaseSyncResult> {
  const url = getSupabaseUrl();
  const anonKey = getSupabaseServerKey();
  if (!anonKey) {
    return { ok: false, table, error: 'SUPABASE_SERVICE_ROLE_KEY غير موجود' };
  }
  try {
    const resp = await fetch(
      `${url}/rest/v1/${encodeURIComponent(table)}?on_conflict=${encodeURIComponent(onConflict)}`,
      {
        method: 'POST',
        headers: buildSupabaseHeaders(anonKey, {
          Prefer: 'resolution=merge-duplicates,return=representation',
        }),
        body: JSON.stringify([payload]),
      },
    );
    const raw = await resp.text().catch(() => '');
    if (!resp.ok) {
      return {
        ok: false,
        table,
        error: `Supabase ${table} HTTP ${resp.status}: ${sanitizeSupabaseText(raw)}`,
      };
    }
    let savedId: number | null = toBigIntId(payload.id);
    try {
      const rows = JSON.parse(raw || '[]');
      if (Array.isArray(rows) && rows[0]?.id !== undefined) {
        savedId = toBigIntId(rows[0].id) ?? savedId;
      }
    } catch {
      // keep savedId
    }
    return { ok: true, table, id: savedId };
  } catch (err) {
    return {
      ok: false,
      table,
      error: `Supabase ${table} network error: ${sanitizeSupabaseText(
        err instanceof Error ? err.message : String(err),
      )}`,
    };
  }
}

export async function deleteSupabaseById(table: string, id: unknown): Promise<SupabaseSyncResult> {
  const numericId = toBigIntId(id);
  if (!numericId) return { ok: false, table, error: 'id غير صالح' };
  const url = getSupabaseUrl();
  const anonKey = getSupabaseServerKey();
  if (!anonKey) return { ok: false, table, error: 'SUPABASE_SERVICE_ROLE_KEY غير موجود' };
  try {
    const resp = await fetch(`${url}/rest/v1/${encodeURIComponent(table)}?id=eq.${numericId}`, {
      method: 'DELETE',
      headers: buildSupabaseHeaders(anonKey),
    });
    if (!resp.ok) {
      const raw = await resp.text().catch(() => '');
      return {
        ok: false,
        table,
        id: numericId,
        error: `Supabase DELETE ${table} HTTP ${resp.status}: ${sanitizeSupabaseText(raw)}`,
      };
    }
    return { ok: true, table, id: numericId };
  } catch (err) {
    return {
      ok: false,
      table,
      id: numericId,
      error: sanitizeSupabaseText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export async function syncMerchantAccountToSupabase(row: {
  id: number;
  storeId?: number | null;
  role?: string | null;
  name?: string | null;
  phone?: string | null;
  approvalStatus?: string | null;
  failedAttempts?: number | null;
  lockedUntil?: Date | string | null;
  isActive?: boolean | null;
  createdAt?: Date | string | null;
}): Promise<SupabaseSyncResult> {
  const id = toBigIntId(row.id);
  if (!id) return { ok: false, table: 'merchant_accounts', error: 'merchant id must be bigint' };
  const phone = toYemen967OrEmpty(row.phone);
  if (!phone) return { ok: false, table: 'merchant_accounts', error: 'phone must match 967XXXXXXXXX' };
  const storeId = toBigIntId(row.storeId);
  const role = toAllowedRole(row.role);
  if (!role) return { ok: false, table: 'merchant_accounts', id, error: 'Only owner and super_admin accounts are supported' };
  const approval = toAllowedApproval(row.approvalStatus);
  const createdAt = row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString();

  const payload: Record<string, unknown> = {
    id,
    store_id: storeId,
    role,
    name: String(row.name || '').trim() || `تاجر ${phone.slice(-4)}`,
    phone,
    approval_status: approval,
    failed_attempts: Math.max(0, Math.floor(Number(row.failedAttempts || 0))),
    locked_until: row.lockedUntil ? new Date(row.lockedUntil).toISOString() : null,
    is_active: row.isActive !== false,
    created_at: createdAt,
  };
  let mRes = await upsertSupabaseTable('merchant_accounts', payload, 'id');
  if (!mRes.ok && mRes.error?.includes('23505')) {
    // Phone already exists under another id — update by phone without losing row
    const { id: _ignoreId, ...byPhonePayload } = payload;
    void _ignoreId;
    mRes = await upsertSupabaseTable('merchant_accounts', byPhonePayload, 'phone');
  }
  const uRes = await upsertSupabaseTable(
    'users',
    {
      id,
      name: payload.name,
      phone,
      role,
      approval_status: approval,
      store_id: storeId,
      is_active: payload.is_active,
      created_at: createdAt,
    },
    'phone',
  );
  if (!uRes.ok) {
    console.warn('Supabase users mirror warning:', uRes.error);
  }
  if (!mRes.ok) {
    console.warn('Supabase merchant_accounts sync warning:', mRes.error);
    return mRes;
  }
  if (!uRes.ok) {
    return {
      ok: false,
      table: 'users',
      id: uRes.id ?? id,
      error: `merchant_accounts saved, but users mirror failed: ${uRes.error || 'unknown error'}`,
    };
  }
  return mRes;
}

export async function syncStoreToSupabase(row: {
  id: number;
  ownerAccountId?: number | null;
  storeCode?: string | null;
  storeType?: string | null;
  name: string;
  whatsapp?: string | null;
  emergencyLocked?: boolean | null;
  status?: string | null;
  createdAt?: Date | string | null;
}): Promise<SupabaseSyncResult> {
  const id = toBigIntId(row.id);
  if (!id) return { ok: false, table: 'stores', error: 'store id must be bigint' };
  const storeCode = String(row.storeCode || `STR-${String(id).padStart(3, '0')}`).trim();
  const payload: Record<string, unknown> = {
    id,
    owner_account_id: toBigIntId(row.ownerAccountId),
    store_code: storeCode,
    store_type: String(row.storeType || 'grocery').trim() || 'grocery',
    name: String(row.name || '').trim(),
    whatsapp: toYemen967OrEmpty(row.whatsapp),
    emergency_locked: Boolean(row.emergencyLocked),
    status: toAllowedStoreStatus(row.status),
    created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
  };
  let res = await upsertSupabaseTable('stores', payload, 'id');
  if (!res.ok && res.error?.includes('23505')) {
    const { id: _ignoreId, ...byCode } = payload;
    void _ignoreId;
    res = await upsertSupabaseTable('stores', byCode, 'store_code');
  }
  if (!res.ok && res.error?.includes('23503') && payload.owner_account_id !== null) {
    // Fallback if owner's local id was merged by UNIQUE(phone) in Supabase
    res = await upsertSupabaseTable('stores', { ...payload, owner_account_id: null }, 'id');
  }
  if (!res.ok) {
    console.warn('Supabase stores sync warning:', res.error);
  }
  return res;
}

export async function syncCategoryToSupabase(row: {
  id: number;
  storeId: number;
  name: string;
  emoji?: string | null;
  sortOrder?: number | null;
  createdAt?: Date | string | null;
}): Promise<SupabaseSyncResult> {
  const id = toBigIntId(row.id);
  const storeId = toBigIntId(row.storeId);
  if (!id || !storeId) return { ok: false, table: 'categories', error: 'category/store id must be bigint' };
  const res = await upsertSupabaseTable(
    'categories',
    {
      id,
      store_id: storeId,
      name: String(row.name || '').trim(),
      emoji: String(row.emoji || '🛒'),
      sort_order: Math.floor(Number(row.sortOrder || 0)),
      created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    },
    'id',
  );
  if (!res.ok) {
    console.warn('Supabase categories sync warning:', res.error);
  }
  return res;
}

export async function syncProductToSupabase(row: {
  id: number;
  storeId: number;
  categoryId: number;
  name: string;
  description?: string | null;
  price?: number | string | null;
  oldPrice?: number | string | null;
  imageUrl?: string | null;
  isActive?: boolean | null;
  isFeatured?: boolean | null;
  createdAt?: Date | string | null;
}): Promise<SupabaseSyncResult> {
  const id = toBigIntId(row.id);
  const storeId = toBigIntId(row.storeId);
  const categoryId = toBigIntId(row.categoryId);
  if (!id || !storeId || !categoryId) {
    return { ok: false, table: 'products', error: 'product/store/category id must be bigint' };
  }
  const priceNum = row.price !== null && row.price !== undefined && row.price !== '' ? Number(row.price) : 0;
  const oldPriceNum =
    row.oldPrice !== null && row.oldPrice !== undefined && row.oldPrice !== ''
      ? Number(row.oldPrice)
      : null;
  const res = await upsertSupabaseTable(
    'products',
    {
      id,
      store_id: storeId,
      category_id: categoryId,
      name: String(row.name || '').trim(),
      description: String(row.description || '').trim(),
      price: Number.isFinite(priceNum) ? priceNum : 0,
      old_price: oldPriceNum !== null && Number.isFinite(oldPriceNum) ? oldPriceNum : null,
      image: String(row.imageUrl || '').trim(),
      is_available: row.isActive !== false,
      is_featured: Boolean(row.isFeatured),
      created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    },
    'id',
  );
  if (!res.ok) {
    console.warn('Supabase products sync warning:', res.error);
  }
  return res;
}

export async function syncOrderToSupabase(
  row: {
    id: number;
    storeId: number;
    customerName?: string | null;
    customerPhone?: string | null;
    customerAddress?: string | null;
    items?: unknown;
    deliveryFee?: number | string | null;
    total?: number | string | null;
    status?: string | null;
    paymentMethod?: string | null;
    createdAt?: Date | string | null;
  },
  orderItemsRows?: Array<{
    id: number;
    productId?: number | null;
    productName: string;
    quantity: number;
    price: number | string;
  }>,
): Promise<SupabaseSyncResult> {
  const id = toBigIntId(row.id);
  const storeId = toBigIntId(row.storeId);
  if (!id || !storeId) return { ok: false, table: 'orders', error: 'order/store id must be bigint' };
  const res = await upsertSupabaseTable(
    'orders',
    {
      id,
      store_id: storeId,
      customer_name: String(row.customerName || '').trim(),
      customer_phone: String(row.customerPhone || '').trim(),
      customer_address: String(row.customerAddress || '').trim(),
      items: Array.isArray(row.items) ? row.items : [],
      delivery_fee: Number(row.deliveryFee || 0) || 0,
      total: Number(row.total || 0) || 0,
      status: String(row.status || 'received'),
      payment_method: String(row.paymentMethod || 'cash'),
      created_at: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    },
    'id',
  );
  if (!res.ok) {
    console.warn('Supabase orders sync warning:', res.error);
    return res;
  }
  if (Array.isArray(orderItemsRows)) {
    const itemErrors: string[] = [];
    for (const item of orderItemsRows) {
      const itemId = toBigIntId(item.id);
      if (!itemId) {
        itemErrors.push('order item has invalid id');
        continue;
      }
      const ir = await upsertSupabaseTable(
        'order_items',
        {
          id: itemId,
          order_id: id,
          product_id: toBigIntId(item.productId),
          product_name: String(item.productName || '').trim(),
          quantity: Math.max(1, Math.floor(Number(item.quantity || 1))),
          price: Number(item.price || 0) || 0,
        },
        'id',
      );
      if (!ir.ok) itemErrors.push(`#${itemId}: ${ir.error || 'unknown error'}`);
    }
    if (itemErrors.length > 0) {
      return {
        ok: false,
        table: 'order_items',
        id,
        error: `Order #${id} saved but ${itemErrors.length} order item(s) failed: ${itemErrors.join(' | ')}`,
      };
    }
  }
  return res;
}

export async function syncOtpChallengeToSupabase(_row: {
  id?: number | null;
  accountId?: number | null;
  phone: string;
  code: string;
  expiresAt: Date | string;
  isConsumed?: boolean;
}): Promise<SupabaseSyncResult> {
  return {
    ok: false,
    table: 'otp_challenges',
    error: 'Raw OTP values are not mirrored to Supabase; use the primary PostgreSQL database.',
  };
}

export interface SupabaseMerchantRow {
  id: number;
  store_id: number | null;
  role: 'super_admin' | 'owner';
  name: string;
  phone: string;
  approval_status: 'pending' | 'approved' | 'rejected' | 'suspended';
  failed_attempts: number;
  locked_until: string | null;
  is_active: boolean;
  created_at: string;
}

export async function findSupabaseMerchantByPhone(
  rawPhone: string,
): Promise<SupabaseMerchantRow | null> {
  const phone = toYemen967OrEmpty(rawPhone);
  if (!phone) return null;
  const url = getSupabaseUrl();
  const anonKey = getSupabaseServerKey();
  if (!anonKey) return null;
  try {
    const resp = await fetch(
      `${url}/rest/v1/merchant_accounts?phone=eq.${encodeURIComponent(phone)}&limit=1`,
      { method: 'GET', headers: buildSupabaseHeaders(anonKey) },
    );
    if (!resp.ok) return null;
    const rows = (await resp.json().catch(() => [])) as Array<SupabaseMerchantRow & { role: string }>;
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row || (row.role !== 'owner' && row.role !== 'super_admin')) return null;
    return row as SupabaseMerchantRow;
  } catch {
    return null;
  }
}

export async function listSupabaseMerchants(): Promise<SupabaseMerchantRow[]> {
  const url = getSupabaseUrl();
  const anonKey = getSupabaseServerKey();
  if (!anonKey) return [];
  try {
    const resp = await fetch(
      `${url}/rest/v1/merchant_accounts?select=id,name,phone,role,approval_status,store_id,failed_attempts,locked_until,is_active,created_at&order=created_at.desc&limit=200`,
      { method: 'GET', headers: buildSupabaseHeaders(anonKey) },
    );
    if (!resp.ok) return [];
    const rows = (await resp.json().catch(() => [])) as SupabaseMerchantRow[];
    return Array.isArray(rows) ? rows.filter((row) => row.role === 'owner' || row.role === 'super_admin') : [];
  } catch {
    return [];
  }
}

export async function createOrGetSupabaseMerchantForAuth(params: {
  phone: string;
  name?: string;
}): Promise<{ ok: boolean; account?: SupabaseMerchantRow; isNew: boolean; error?: string }> {
  const phone = toYemen967OrEmpty(params.phone);
  if (!phone) return { ok: false, isNew: false, error: 'رقم الهاتف اليمني غير صحيح' };
  const existing = await findSupabaseMerchantByPhone(phone);
  if (existing) {
    return { ok: true, account: existing, isNew: false };
  }
  const url = getSupabaseUrl();
  const anonKey = getSupabaseServerKey();
  if (!anonKey) return { ok: false, isNew: false, error: 'SUPABASE_SERVICE_ROLE_KEY غير موجود' };
  const role = 'owner';
  const approval_status = 'pending';
  const cleanName = String(params.name || '').trim() || `تاجر ${phone.slice(-4)}`;
  try {
    const resp = await fetch(`${url}/rest/v1/merchant_accounts`, {
      method: 'POST',
      headers: buildSupabaseHeaders(anonKey, { Prefer: 'return=representation' }),
      body: JSON.stringify([
        {
          name: cleanName,
          phone,
          role,
          approval_status,
          store_id: null,
          failed_attempts: 0,
          locked_until: null,
          is_active: true,
        },
      ]),
    });
    const raw = await resp.text().catch(() => '');
    if (!resp.ok) {
      return { ok: false, isNew: false, error: `Supabase merchant_accounts HTTP ${resp.status}: ${sanitizeSupabaseText(raw)}` };
    }
    const rows = JSON.parse(raw || '[]') as SupabaseMerchantRow[];
    const created = rows[0];
    if (!created) return { ok: false, isNew: false, error: 'Supabase لم يُرجع سجل التاجر' };
    await upsertSupabaseTable(
      'users',
      {
        id: created.id,
        name: cleanName,
        phone,
        role,
        approval_status,
        store_id: created.store_id,
        is_active: true,
      },
      'phone',
    );
    return { ok: true, account: created, isNew: true };
  } catch (err) {
    return { ok: false, isNew: false, error: sanitizeSupabaseText(err instanceof Error ? err.message : String(err)) };
  }
}

export async function verifySupabaseOtpChallengeFallback(_params: {
  phone: string;
  code: string;
}): Promise<{ ok: boolean; error?: string }> {
  return {
    ok: false,
    error: 'OTP verification is handled only by the primary PostgreSQL database.',
  };
}
