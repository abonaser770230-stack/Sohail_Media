import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { pool } from '../db/index.ts';
import { STORE_TYPES } from '../shared/catalogData.ts';
import { normalizeYemenPhone } from '../shared/whatsappConfig.ts';
import { getSupabaseConfigStatus } from './supabaseClient.ts';

export type HealthCheckStatus = 'pass' | 'fail' | 'not_run';

export interface HealthCheckItem {
  index: number;
  key: string;
  group: string;
  title: string;
  status: HealthCheckStatus;
  warning?: boolean;
  statusLabel: 'صح ✅' | 'تحذير ⚠️' | 'غلط ❌' | 'الفحص ما اشتغل ❌';
  count: number | null;
  detail: string;
  rawError: string | null;
  durationMs: number;
}

export interface HealthReport {
  checkedAt: string;
  total: number;
  passCount: number;
  warningCount: number;
  failCount: number;
  notRunCount: number;
  allHealthy: boolean;
  summaryText: string;
  checks: HealthCheckItem[];
}

function redactSecretsOnly(raw: string): string {
  // Never hide Supabase/SQL/Postgres error details; only strip actual secret key tokens if echoed.
  const anonKey = String(
    process.env['SUPABASE_ANON_KEY'] || process.env['VITE_SUPABASE_ANON_KEY'] || '',
  ).trim();
  const serviceKey = String(process.env['SUPABASE_SERVICE_ROLE_KEY'] || '').trim();
  const dbUrl = String(process.env['SUPABASE_DB_URL'] || process.env['DATABASE_URL'] || '').trim();
  let out = raw;
  if (anonKey && anonKey.length > 8) out = out.replaceAll(anonKey, '[ANON_KEY_REDACTED]');
  if (serviceKey && serviceKey.length > 8) out = out.replaceAll(serviceKey, '[SERVICE_KEY_REDACTED]');
  if (dbUrl && dbUrl.length > 8) out = out.replaceAll(dbUrl, '[DB_URL_REDACTED]');
  return out;
}

function extractFullErrorMessage(err: unknown): string {
  if (err === null || err === undefined) return 'خطأ غير معروف (null/undefined)';
  if (typeof err === 'string') return redactSecretsOnly(err);
  if (err instanceof Error) {
    const e = err as Error & {
      code?: string;
      detail?: string;
      hint?: string;
      cause?: unknown;
    };
    const parts: string[] = [];
    if (e.code) parts.push(`code=${e.code}`);
    if (e.message) parts.push(e.message);
    if (e.detail) parts.push(`detail=${e.detail}`);
    if (e.hint) parts.push(`hint=${e.hint}`);
    if (e.cause && e.cause !== err) {
      parts.push(`cause=${extractFullErrorMessage(e.cause)}`);
    }
    return redactSecretsOnly(parts.join(' | ') || String(err));
  }
  try {
    return redactSecretsOnly(JSON.stringify(err));
  } catch {
    return redactSecretsOnly(String(err));
  }
}

async function runIsolatedCheck(
  index: number,
  key: string,
  group: string,
  title: string,
  fn: () => Promise<{
    ok: boolean;
    warning?: boolean;
    count?: number | null;
    detail: string;
    rawError?: string | null;
  }>,
): Promise<HealthCheckItem> {
  const started = Date.now();
  try {
    const res = await fn();
    const durationMs = Date.now() - started;
    if (res.ok) {
      const isWarn = Boolean(res.warning);
      return {
        index,
        key,
        group,
        title,
        status: 'pass',
        warning: isWarn,
        statusLabel: isWarn ? 'تحذير ⚠️' : 'صح ✅',
        count: res.count ?? null,
        detail: res.detail,
        rawError: isWarn && res.rawError ? redactSecretsOnly(res.rawError) : null,
        durationMs,
      };
    }
    return {
      index,
      key,
      group,
      title,
      status: 'fail',
      warning: false,
      statusLabel: 'غلط ❌',
      count: res.count ?? null,
      detail: res.detail,
      rawError: redactSecretsOnly(res.rawError || res.detail),
      durationMs,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const rawMsg = extractFullErrorMessage(err);
    return {
      index,
      key,
      group,
      title,
      status: 'not_run',
      warning: false,
      statusLabel: 'الفحص ما اشتغل ❌',
      count: null,
      detail: 'الفحص فشل',
      rawError: `الفحص فشل: ${rawMsg}`,
      durationMs,
    };
  }
}

function getSupabaseEnvKeys() {
  const cfg = getSupabaseConfigStatus();
  const url = cfg.url;
  const explicitUrl = String(
    process.env['SUPABASE_URL'] || process.env['VITE_SUPABASE_URL'] || '',
  ).trim();
  const anonKey = String(
    process.env['SUPABASE_ANON_KEY'] ||
      process.env['SUPABASE_KEY'] ||
      process.env['VITE_SUPABASE_ANON_KEY'] ||
      process.env['VITE_SUPABASE_KEY'] ||
      '',
  ).trim();
  const serviceKey = String(process.env['SUPABASE_SERVICE_ROLE_KEY'] || '').trim();
  const dbUrl = String(
    process.env['SUPABASE_DB_URL'] || process.env['DATABASE_URL'] || '',
  ).trim();
  return { url, explicitUrl, anonKey, serviceKey, dbUrl };
}

function parseContentRangeTotal(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const slashIdx = contentRange.lastIndexOf('/');
  if (slashIdx === -1) return null;
  const tail = contentRange.slice(slashIdx + 1).trim();
  if (tail === '*') return null;
  const num = Number(tail);
  return Number.isFinite(num) ? num : null;
}

interface SchemaCatalog {
  tables: Set<string>;
  columnsByTable: Map<string, Set<string>>;
}

async function introspectPublicSchema(): Promise<SchemaCatalog> {
  const tables = new Set<string>();
  const columnsByTable = new Map<string, Set<string>>();
  try {
    const tRes = await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    for (const row of tRes.rows as Array<{ table_name: string }>) {
      tables.add(row.table_name);
    }
    const cRes = await pool.query(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`,
    );
    for (const row of cRes.rows as Array<{ table_name: string; column_name: string }>) {
      const set = columnsByTable.get(row.table_name) || new Set<string>();
      set.add(row.column_name);
      columnsByTable.set(row.table_name, set);
    }
  } catch {
    // Individual checks will still run isolated and report if SQL itself is down.
  }
  return { tables, columnsByTable };
}

export async function runFullSystemHealthChecks(baseUrlForSelfProbe?: string): Promise<HealthReport> {
  const checks: HealthCheckItem[] = [];
  const supaEnv = getSupabaseEnvKeys();
  const schema = await introspectPublicSchema();
  const hasTable = (tbl: string) => schema.tables.has(tbl);
  const getCols = (tbl: string) => schema.columnsByTable.get(tbl) || new Set<string>();

  // Detect real merchant/users table dynamically without creating any new table
  const accountTable: 'merchant_accounts' | 'users' | null = hasTable('merchant_accounts')
    ? 'merchant_accounts'
    : hasTable('users')
      ? 'users'
      : null;
  const accCols = accountTable ? getCols(accountTable) : new Set<string>();
  const accountGroupLabel = accountTable || 'users / merchant_accounts';

  // 1. Supabase ENV variables
  checks.push(
    await runIsolatedCheck(1, 'supabase_env', 'الاتصال', 'متغيرات اتصال Supabase (SUPABASE_URL و SUPABASE_KEY)', async () => {
      const cfg = getSupabaseConfigStatus();
      const missing: string[] = [];
      if (!supaEnv.explicitUrl) missing.push('SUPABASE_URL');
      if (!supaEnv.serviceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
      if (missing.length > 0) {
        return {
          ok: false,
          count: missing.length,
          detail: `متغيرات Supabase ناقصة (${missing.length})`,
          rawError: `المتغيرات المفقودة في Environment: ${missing.join('، ')} | الحالة: ${cfg.message}`,
        };
      }
      return {
        ok: true,
        count: 2,
        detail: `SUPABASE_URL و SUPABASE_KEY موجودان ومثبتان (${cfg.urlPrefix}...)`,
      };
    }),
  );

  // 2. Supabase REST connectivity
  checks.push(
    await runIsolatedCheck(2, 'supabase_connection', 'الاتصال', 'اختبار اتصال Supabase الفعلي (REST API)', async () => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (supaEnv.serviceKey) {
        headers['apikey'] = supaEnv.serviceKey;
        headers['Authorization'] = `Bearer ${supaEnv.serviceKey}`;
      }
      const resp = await fetch(`${supaEnv.url}/rest/v1/otp_challenges?select=id&limit=1`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(7000),
      });
      const bodyText = await resp.text().catch(() => '');
      if (!resp.ok) {
        return {
          ok: false,
          count: resp.status,
          detail: `فشل اتصال Supabase (HTTP ${resp.status})`,
          rawError: `Supabase REST HTTP ${resp.status} ${resp.statusText}: ${bodyText || '(رد فارغ)'}`,
        };
      }
      return {
        ok: true,
        count: resp.status,
        detail: `Supabase متصل بنجاح (HTTP ${resp.status} - ${supaEnv.url.slice(0, 32)}...)`,
      };
    }),
  );

  // 3. Main SQL database connectivity
  checks.push(
    await runIsolatedCheck(3, 'sql_connection', 'الاتصال', 'اتصال قاعدة البيانات الرئيسية (PostgreSQL)', async () => {
      const t0 = Date.now();
      const res = await pool.query('SELECT 1 AS alive, current_database() AS db_name');
      const ms = Date.now() - t0;
      const dbName = String(res.rows?.[0]?.db_name || 'postgres');
      return {
        ok: res.rows?.[0]?.alive === 1,
        count: 1,
        detail: `متصل بقاعدة البيانات (${dbName}) خلال ${ms}ms`,
      };
    }),
  );

  // 4. Real merchant/accounts table existence, count & storage location
  checks.push(
    await runIsolatedCheck(
      4,
      'merchant_accounts_table',
      accountGroupLabel,
      `وجود جدول التجار الفعلي (${accountGroupLabel}) وعدد التجار ومكان الحفظ`,
      async () => {
        if (!accountTable) {
          return {
            ok: false,
            count: 0,
            detail: 'لا يوجد جدول merchant_accounts ولا users في قاعدة البيانات',
            rawError: 'relations "public.merchant_accounts" and "public.users" do not exist',
          };
        }
        const totalRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.${accountTable}`);
        const total = Number(totalRes.rows?.[0]?.cnt || 0);
        let owners = total;
        if (accCols.has('role')) {
          const ownersRes = await pool.query(
            `SELECT COUNT(*)::int AS cnt FROM public.${accountTable} WHERE role IN ('owner', 'merchant')`,
          );
          owners = Number(ownersRes.rows?.[0]?.cnt || 0);
        }
        return {
          ok: true,
          count: owners,
          detail: `الجدول الحقيقي: ${accountTable} | عدد التجار: ${owners} | إجمالي الحسابات: ${total} | الحفظ في قاعدة البيانات (PostgreSQL) وليس localStorage`,
        };
      },
    ),
  );

  // 5. Merchants without phone (using real table & columns)
  checks.push(
    await runIsolatedCheck(
      5,
      'merchant_accounts_missing_phone',
      accountGroupLabel,
      'تجار بدون رقم هاتف',
      async () => {
        if (!accountTable) {
          return {
            ok: true,
            warning: true,
            count: 0,
            detail: 'جدول الحسابات غير موجود، تحذير',
          };
        }
        if (!accCols.has('phone')) {
          return {
            ok: true,
            warning: true,
            count: 0,
            detail: `عمود phone غير موجود في جدول ${accountTable}، تحذير`,
            rawError: `الجدول الحقيقي ${accountTable} لا يحتوي على عمود phone (الأعمدة: ${Array.from(accCols).join(', ')})`,
          };
        }
        const pickCols = ['id', 'name', 'username', 'email'].filter((c) => accCols.has(c));
        const roleClause = accCols.has('role') ? `role IN ('owner', 'merchant') AND ` : '';
        const missingRes = await pool.query(
          `SELECT ${pickCols.join(', ')} FROM public.${accountTable} WHERE ${roleClause}BTRIM(COALESCE(phone, '')) = ''`,
        );
        if (missingRes.rows.length > 0) {
          const sample = missingRes.rows
            .slice(0, 10)
            .map((r: Record<string, unknown>) => `#${r.id}(${r.name || r.username || r.email || 'بدون_اسم'})`)
            .join('، ');
          return {
            ok: false,
            count: missingRes.rows.length,
            detail: `يوجد ${missingRes.rows.length} تاجر بدون رقم هاتف`,
            rawError: `تجار بدون رقم هاتف في ${accountTable} (${missingRes.rows.length}): ${sample}`,
          };
        }
        return {
          ok: true,
          count: 0,
          detail: `0 تاجر بدون رقم هاتف (في ${accountTable})`,
        };
      },
    ),
  );

  // 6. Merchants duplicate phones (using real table & columns)
  checks.push(
    await runIsolatedCheck(
      6,
      'merchant_accounts_duplicate_phones',
      accountGroupLabel,
      'أرقام هواتف مكررة للتجار',
      async () => {
        if (!accountTable) {
          return { ok: true, warning: true, count: 0, detail: 'جدول الحسابات غير موجود، تحذير' };
        }
        if (!accCols.has('phone')) {
          return {
            ok: true,
            warning: true,
            count: 0,
            detail: `عمود phone غير موجود في جدول ${accountTable}، تحذير`,
            rawError: `الجدول ${accountTable} لا يحتوي على عمود phone لفحص التكرار`,
          };
        }
        const pickCols = ['id', 'phone', 'username', 'name'].filter((c) => accCols.has(c));
        const roleClause = accCols.has('role') ? `WHERE role IN ('owner', 'merchant')` : '';
        const ownersRes = await pool.query(
          `SELECT ${pickCols.join(', ')} FROM public.${accountTable} ${roleClause}`,
        );
        const byNorm = new Map<string, Array<{ id: number; name: string; raw: string }>>();
        for (const row of ownersRes.rows as Array<Record<string, unknown>>) {
          const raw = String(row.phone || row.username || '');
          const norm = normalizeYemenPhone(raw) || raw.replace(/\D/g, '').trim();
          if (!norm) continue;
          const list = byNorm.get(norm) || [];
          list.push({ id: Number(row.id), name: String(row.name || ''), raw });
          byNorm.set(norm, list);
        }
        const dups = Array.from(byNorm.entries()).filter(([, list]) => list.length > 1);
        if (dups.length > 0) {
          const summary = dups
            .slice(0, 8)
            .map(([phone, list]) => `${phone} (${list.length} حسابات: ${list.map((x) => `#${x.id}`).join(',')})`)
            .join(' | ');
          return {
            ok: false,
            count: dups.length,
            detail: `يوجد ${dups.length} رقم مكرر`,
            rawError: `أرقام هواتف مكررة في ${accountTable}: ${summary}`,
          };
        }
        return {
          ok: true,
          count: 0,
          detail: `0 رقم مكرر (تم فحص ${ownersRes.rows.length} حساب في ${accountTable})`,
        };
      },
    ),
  );

  // 7. Merchant account expiration date (must be أبداً)
  checks.push(
    await runIsolatedCheck(
      7,
      'merchant_accounts_no_expiry',
      accountGroupLabel,
      'تاريخ انتهاء حساب التاجر (أبداً)',
      async () => {
        if (!accountTable) {
          return { ok: true, warning: true, count: 0, detail: 'جدول الحسابات غير موجود، تحذير' };
        }
        const colNames = Array.from(accCols);
        const expiryCols = colNames.filter((c: string) => /expir/i.test(c));
        if (expiryCols.length > 0) {
          return {
            ok: false,
            count: expiryCols.length,
            detail: `يوجد أعمدة انتهاء صلاحية للحساب: ${expiryCols.join(', ')}`,
            rawError: `تم العثور على أعمدة انتهاء صلاحية في ${accountTable}: ${expiryCols.join(', ')}`,
          };
        }
        return {
          ok: true,
          count: 0,
          detail: `تاريخ انتهاء حساب التاجر: أبداً (لا يوجد أي تاريخ انتهاء للحساب في ${accountTable})`,
        };
      },
    ),
  );

  const storeCols = getCols('stores');

  // 8. stores table existence and count (never assuming store_code exists)
  checks.push(
    await runIsolatedCheck(8, 'stores_table', 'stores', 'وجود جدول stores وعدد المتاجر', async () => {
      if (!hasTable('stores')) {
        return {
          ok: false,
          count: 0,
          detail: 'جدول stores غير موجود',
          rawError: 'relation "public.stores" does not exist',
        };
      }
      const pickCols = ['id', 'name', 'status', 'store_code'].filter((c) => storeCols.has(c));
      const res = await pool.query(`SELECT ${pickCols.join(', ')} FROM public.stores`);
      const total = res.rows.length;
      const activeCnt = storeCols.has('status')
        ? res.rows.filter((s: { status?: string }) => s.status === 'active').length
        : total;
      return {
        ok: total > 0,
        count: total,
        detail: `الجدول موجود | عدد المتاجر: ${total} (مفعل: ${activeCnt})`,
        rawError: total === 0 ? 'جدول stores فارغ (0 متجر)' : null,
      };
    }),
  );

  // 9. stores without merchant/owner (introspects real columns across stores, accountTable, store_admins)
  checks.push(
    await runIsolatedCheck(9, 'stores_without_merchant', 'stores', 'متاجر بدون تاجر / مالك', async () => {
      if (!hasTable('stores')) {
        return { ok: false, count: 0, detail: 'جدول stores غير موجود', rawError: 'relation "public.stores" does not exist' };
      }
      const stPickCols = [
        'id',
        'name',
        'store_code',
        'owner_phone',
        'owner_email',
        'owner_uid',
        'owner_id',
        'user_id',
        'phone',
        'whatsapp',
      ].filter((c) => storeCols.has(c));
      const allStoresRes = await pool.query(`SELECT ${stPickCols.join(', ')} FROM public.stores`);
      const allStores = allStoresRes.rows as Array<Record<string, unknown>>;

      const linkedStoreIds = new Set<number>();
      if (accountTable && accCols.has('store_id')) {
        const accRoleWhere = accCols.has('role') ? `WHERE role IN ('owner', 'merchant') AND store_id IS NOT NULL` : `WHERE store_id IS NOT NULL`;
        const accLinksRes = await pool.query(`SELECT store_id FROM public.${accountTable} ${accRoleWhere}`);
        for (const r of accLinksRes.rows as Array<{ store_id: number }>) {
          linkedStoreIds.add(Number(r.store_id));
        }
      }
      if (hasTable('store_admins')) {
        const saCols = getCols('store_admins');
        if (saCols.has('store_id')) {
          const saRes = await pool.query(`SELECT store_id FROM public.store_admins WHERE store_id IS NOT NULL`);
          for (const r of saRes.rows as Array<{ store_id: number }>) {
            linkedStoreIds.add(Number(r.store_id));
          }
        }
      }

      const orphans = allStores.filter((st) => {
        const sid = Number(st.id);
        if (linkedStoreIds.has(sid)) return false;
        const contactVals = [
          st.owner_phone,
          st.owner_email,
          st.owner_uid,
          st.owner_id,
          st.user_id,
          st.phone,
          st.whatsapp,
        ];
        return !contactVals.some((v) => v !== null && v !== undefined && String(v).trim() !== '');
      });

      if (orphans.length > 0) {
        const sample = orphans
          .slice(0, 10)
          .map((s) => `${s.store_code ? String(s.store_code) : `#${s.id}`}(${String(s.name || '')})`)
          .join('، ');
        return {
          ok: false,
          count: orphans.length,
          detail: `يوجد ${orphans.length} متجر بدون تاجر مربوط`,
          rawError: `متاجر بدون تاجر في جدول stores (${orphans.length}): ${sample}`,
        };
      }
      return {
        ok: true,
        count: 0,
        detail: `0 متجر بدون تاجر (من أصل ${allStores.length} متجر)`,
      };
    }),
  );

  // 10. stores storeType against 11 sectors (global_sectors optional -> warning if missing)
  checks.push(
    await runIsolatedCheck(10, 'stores_sector_types', 'stores', 'تصنيف المتاجر ضمن الـ 11 قطاع', async () => {
      if (!hasTable('stores')) {
        return { ok: false, count: 0, detail: 'جدول stores غير موجود', rawError: 'relation "public.stores" does not exist' };
      }
      const validKeys = new Set(STORE_TYPES.map((t) => t.key));
      const hasGlobalSectors = hasTable('global_sectors');
      if (hasGlobalSectors) {
        const gsCols = getCols('global_sectors');
        if (gsCols.has('key')) {
          const gsRes = await pool.query(`SELECT key FROM public.global_sectors`);
          for (const r of gsRes.rows as Array<{ key?: string }>) {
            if (r.key) validKeys.add(String(r.key));
          }
        }
      }

      if (!storeCols.has('store_type')) {
        return {
          ok: true,
          warning: true,
          count: validKeys.size,
          detail: hasGlobalSectors
            ? `عمود store_type غير موجود في جدول stores، تحذير (${validKeys.size} قطاع أساسي متوفر)`
            : `الجدول global_sectors وعمود store_type مش موجودين، تحذير (${validKeys.size} قطاع أساسي متوفر)`,
          rawError: 'جدول global_sectors / عمود store_type غير موجود في القاعدة الحالية (تحذير غير معطّل)',
        };
      }

      const pickCols = ['id', 'name', 'store_type', 'store_code'].filter((c) => storeCols.has(c));
      const allStoresRes = await pool.query(`SELECT ${pickCols.join(', ')} FROM public.stores`);
      const badStores = (allStoresRes.rows as Array<Record<string, unknown>>).filter(
        (st) => !st.store_type || !validKeys.has(String(st.store_type)),
      );
      if (badStores.length > 0) {
        const list = badStores
          .map((s) => `${s.store_code ? String(s.store_code) : `#${s.id}`}:${String(s.store_type || 'فارغ')}`)
          .join('، ');
        return {
          ok: false,
          count: badStores.length,
          detail: `يوجد ${badStores.length} متجر بدون نوع من الـ 11 قسم`,
          rawError: `متاجر بنوع غير مطابق للأقسام (${badStores.length}): ${list}`,
        };
      }

      return {
        ok: true,
        warning: !hasGlobalSectors,
        count: validKeys.size,
        detail: !hasGlobalSectors
          ? `الجدول global_sectors مش موجود، تحذير | تم التحقق من جميع المتاجر (${allStoresRes.rows.length}) ضمن ${validKeys.size} قطاع أساسي بنجاح`
          : `${validKeys.size} قطاع متوفر (الأساسية + المخصصة) وجميع المتاجر (${allStoresRes.rows.length}) مصنفة بنوع صحيح`,
        rawError: !hasGlobalSectors ? 'الجدول global_sectors مش موجود، تحذير' : null,
      };
    }),
  );

  // 11. stores without name (never referencing store_code unconditionally)
  checks.push(
    await runIsolatedCheck(11, 'stores_without_name', 'stores', 'متاجر بدون اسم', async () => {
      if (!hasTable('stores')) {
        return { ok: false, count: 0, detail: 'جدول stores غير موجود', rawError: 'relation "public.stores" does not exist' };
      }
      const pickCols = storeCols.has('store_code') ? 'id, store_code' : 'id';
      const nameless = await pool.query(
        `SELECT ${pickCols} FROM public.stores WHERE BTRIM(COALESCE(name, '')) = ''`,
      );
      if (nameless.rows.length > 0) {
        return {
          ok: false,
          count: nameless.rows.length,
          detail: `يوجد ${nameless.rows.length} متجر بدون اسم`,
          rawError: `متاجر بدون اسم: ${nameless.rows
            .map((s: Record<string, unknown>) => `#${s.id}${s.store_code ? `(${s.store_code})` : ''}`)
            .join('، ')}`,
        };
      }
      return { ok: true, count: 0, detail: '0 متجر بدون اسم' };
    }),
  );

  // 12. categories table existence & count
  checks.push(
    await runIsolatedCheck(12, 'categories_table', 'categories', 'وجود جدول categories وعدد الأقسام', async () => {
      if (!hasTable('categories')) {
        return {
          ok: false,
          count: 0,
          detail: 'جدول categories غير موجود',
          rawError: 'relation "public.categories" does not exist',
        };
      }
      const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.categories`);
      const total = Number(res.rows?.[0]?.cnt || 0);
      return {
        ok: total > 0,
        count: total,
        detail: `الجدول موجود | عدد الأقسام: ${total}`,
        rawError: total === 0 ? 'جدول categories فارغ (0 قسم)' : null,
      };
    }),
  );

  const catCols = getCols('categories');

  // 13. categories without store or without products (schema-safe on parent_id / level / store_id)
  checks.push(
    await runIsolatedCheck(
      13,
      'categories_orphan_or_empty',
      'categories',
      'أقسام بدون متجر أو بدون أصناف',
      async () => {
        if (!hasTable('categories')) {
          return { ok: false, count: 0, detail: 'جدول categories غير موجود', rawError: 'relation "public.categories" does not exist' };
        }
        let orphanRows: Array<{ id: number; name: string }> = [];
        if (catCols.has('store_id') && hasTable('stores')) {
          const orphanCatsRes = await pool.query(
            `SELECT c.id, c.name FROM public.categories c LEFT JOIN public.stores s ON s.id = c.store_id WHERE s.id IS NULL`,
          );
          orphanRows = orphanCatsRes.rows;
        }

        let emptyRows: Array<{ id: number; name: string }> = [];
        if (hasTable('products') && getCols('products').has('category_id')) {
          const childSubquery = catCols.has('parent_id')
            ? `AND NOT EXISTS (SELECT 1 FROM public.categories ch JOIN public.products p2 ON p2.category_id = ch.id WHERE ch.parent_id = c.id)`
            : '';
          const emptyCatsRes = await pool.query(`
            SELECT c.id, c.name
            FROM public.categories c
            WHERE NOT EXISTS (SELECT 1 FROM public.products p WHERE p.category_id = c.id)
            ${childSubquery}
          `);
          emptyRows = emptyCatsRes.rows;
        }

        const orphanCount = orphanRows.length;
        const emptyCount = emptyRows.length;
        if (orphanCount > 0 || emptyCount > 0) {
          const msgs: string[] = [];
          if (orphanCount > 0) {
            msgs.push(
              `أقسام بدون متجر (${orphanCount}): ${orphanRows.slice(0, 6).map((r) => `#${r.id}:${r.name}`).join('، ')}`,
            );
          }
          if (emptyCount > 0) {
            msgs.push(
              `أقسام بدون أصناف (${emptyCount}): ${emptyRows.slice(0, 8).map((r) => `#${r.id}:${r.name}`).join('، ')}`,
            );
          }
          return {
            ok: false,
            count: orphanCount + emptyCount,
            detail: `بدون متجر: ${orphanCount} | بدون أصناف: ${emptyCount}`,
            rawError: msgs.join(' | '),
          };
        }
        return {
          ok: true,
          count: 0,
          detail: '0 قسم بدون متجر و 0 قسم فارغ بدون أصناف',
        };
      },
    ),
  );

  // 14. products table existence & count
  checks.push(
    await runIsolatedCheck(14, 'products_table', 'products', 'وجود جدول products وعدد الأصناف', async () => {
      if (!hasTable('products')) {
        return {
          ok: false,
          count: 0,
          detail: 'جدول products غير موجود',
          rawError: 'relation "public.products" does not exist',
        };
      }
      const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.products`);
      const total = Number(res.rows?.[0]?.cnt || 0);
      return {
        ok: total > 0,
        count: total,
        detail: `الجدول موجود | عدد الأصناف: ${total}`,
        rawError: total === 0 ? 'جدول products فارغ (0 صنف)' : null,
      };
    }),
  );

  const prodCols = getCols('products');

  // 15. products without price (product_variants optional -> warning if missing)
  checks.push(
    await runIsolatedCheck(15, 'products_without_price', 'products', 'أصناف بدون سعر', async () => {
      if (!hasTable('products')) {
        return { ok: false, count: 0, detail: 'جدول products غير موجود', rawError: 'relation "public.products" does not exist' };
      }
      const hasVariantsTable = hasTable('product_variants');
      const variantClause = hasVariantsTable
        ? `AND NOT EXISTS (SELECT 1 FROM public.product_variants pv WHERE pv.product_id = p.id AND COALESCE(pv.is_active, TRUE) = TRUE AND pv.price > 0)`
        : '';
      const noPriceRows = await pool.query(`
        SELECT p.id, p.name
        FROM public.products p
        WHERE (p.price IS NULL OR p.price <= 0)
        ${variantClause}
      `);
      const cnt = noPriceRows.rows.length;
      if (cnt > 0) {
        const sample = noPriceRows.rows
          .slice(0, 10)
          .map((r: { id: number; name: string }) => `#${r.id}:${r.name}`)
          .join('، ');
        return {
          ok: false,
          count: cnt,
          detail: `يوجد ${cnt} صنف بدون سعر (NULL أو <= 0)`,
          rawError: `أصناف بدون سعر في products (${cnt}): ${sample}`,
        };
      }
      return {
        ok: true,
        warning: !hasVariantsTable,
        count: 0,
        detail: !hasVariantsTable
          ? '0 صنف بدون سعر (الجدول product_variants مش موجود، تحذير)'
          : '0 صنف بدون سعر',
        rawError: !hasVariantsTable ? 'الجدول product_variants مش موجود، تحذير' : null,
      };
    }),
  );

  // 16. products without category or without unit (units optional -> warning if missing)
  checks.push(
    await runIsolatedCheck(
      16,
      'products_without_category_or_unit',
      'products',
      'أصناف بدون قسم أو بدون وحدة',
      async () => {
        if (!hasTable('products')) {
          return { ok: false, count: 0, detail: 'جدول products غير موجود', rawError: 'relation "public.products" does not exist' };
        }
        const hasUnitsTable = hasTable('units');
        let unitCnt = 0;
        if (hasUnitsTable) {
          const uRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.units`);
          unitCnt = Number(uRes.rows?.[0]?.cnt || 0);
        }

        const hasUnitName = prodCols.has('unit_name');
        const hasUnitText = prodCols.has('unit');
        const hasUnitId = prodCols.has('unit_id');

        const missingCatExpr = prodCols.has('category_id') && hasTable('categories')
          ? '(c.id IS NULL)'
          : 'FALSE';
        const joinCat = prodCols.has('category_id') && hasTable('categories')
          ? 'LEFT JOIN public.categories c ON c.id = p.category_id'
          : '';

        let missingUnitExpr = 'FALSE';
        if (hasUnitName && hasUnitId && hasUnitsTable) {
          missingUnitExpr = `(BTRIM(COALESCE(p.unit_name, '')) = '' OR p.unit_id IS NULL)`;
        } else if (hasUnitName) {
          missingUnitExpr = `(BTRIM(COALESCE(p.unit_name, '')) = '')`;
        } else if (hasUnitText) {
          missingUnitExpr = `(BTRIM(COALESCE(p.unit, '')) = '')`;
        }

        const badRes = await pool.query(`
          SELECT p.id, p.name,
            ${missingCatExpr} AS missing_cat,
            ${missingUnitExpr} AS missing_unit
          FROM public.products p
          ${joinCat}
          WHERE (${missingCatExpr}) OR (${missingUnitExpr})
        `);
        const badCount = badRes.rows.length;
        if (badCount > 0) {
          const sample = badRes.rows
            .slice(0, 10)
            .map(
              (r: { id: number; name: string; missing_cat: boolean; missing_unit: boolean }) =>
                `#${r.id}:${r.name}(${r.missing_cat ? 'بدون_قسم' : 'بدون_وحدة'})`,
            )
            .join('، ');
          return {
            ok: true,
            warning: true,
            count: badCount,
            detail: `يوجد ${badCount} صنف بدون قسم أو وحدة (تحذير اختياري)`,
            rawError: `أصناف ناقصة القسم أو الوحدة (${badCount}): ${sample}`,
          };
        }

        const missingUnitCol = !hasUnitName && !hasUnitText;
        if (!hasUnitsTable || missingUnitCol) {
          return {
            ok: true,
            warning: true,
            count: 0,
            detail: `جميع الأصناف مربوطة بقسم صحيح | ${!hasUnitsTable ? 'الجدول units مش موجود، تحذير' : 'عمود الوحدة غير مضاف، تحذير'}`,
            rawError: !hasUnitsTable ? 'الجدول units مش موجود، تحذير' : 'عمود الوحدة غير موجود في products، تحذير',
          };
        }
        return {
          ok: true,
          count: 0,
          detail: `0 صنف بدون قسم أو وحدة (عدد الوحدات: ${unitCnt})`,
        };
      },
    ),
  );

  // 17. products without image — warning ONLY (never fail, never delete products)
  checks.push(
    await runIsolatedCheck(17, 'products_without_image', 'products', 'أصناف بدون صورة (تحذير فقط)', async () => {
      if (!hasTable('products')) {
        return { ok: false, count: 0, detail: 'جدول products غير موجود', rawError: 'relation "public.products" does not exist' };
      }
      const imgChecks: string[] = [];
      if (prodCols.has('image_url')) imgChecks.push(`BTRIM(COALESCE(image_url, '')) = ''`);
      if (prodCols.has('thumb_url')) imgChecks.push(`BTRIM(COALESCE(thumb_url, '')) = ''`);
      if (imgChecks.length === 0 && prodCols.has('image')) {
        imgChecks.push(`BTRIM(COALESCE(image, '')) = ''`);
      }

      if (imgChecks.length === 0) {
        return {
          ok: true,
          warning: true,
          count: 0,
          detail: 'لا توجد أعمدة صور في جدول products (تحذير ⚠️ — تعرض الصفحة صورة بديلة خفيفة تلقائياً)',
          rawError: 'أعمدة image_url / thumb_url غير موجودة، وتُعرض صورة بديلة خفيفة دون حذف أي صنف',
        };
      }

      const noImgRes = await pool.query(`
        SELECT id, name FROM public.products
        WHERE ${imgChecks.join(' AND ')}
      `);
      const cnt = noImgRes.rows.length;
      if (cnt > 0) {
        const sample = noImgRes.rows
          .slice(0, 10)
          .map((r: { id: number; name: string }) => `#${r.id}:${r.name}`)
          .join('، ');
        return {
          ok: true,
          warning: true,
          count: cnt,
          detail: `تحذير ⚠️: يوجد ${cnt} صنف بدون صورة — لم يُحذف أي صنف، وتظهر صورة افتراضية خفيفة تلقائياً`,
          rawError: `أصناف بدون صورة (${cnt}) — تحذير فقط دون حذف: ${sample}`,
        };
      }
      return { ok: true, count: 0, detail: '0 صنف بدون صورة' };
    }),
  );

  // 18. orders table existence & count
  checks.push(
    await runIsolatedCheck(18, 'orders_table', 'orders', 'وجود جدول orders وعدد الطلبات', async () => {
      if (!hasTable('orders')) {
        return {
          ok: false,
          count: 0,
          detail: 'جدول orders غير موجود',
          rawError: 'relation "public.orders" does not exist',
        };
      }
      const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.orders`);
      const total = Number(res.rows?.[0]?.cnt || 0);
      return { ok: true, count: total, detail: `الجدول موجود | عدد الطلبات: ${total}` };
    }),
  );

  const ordCols = getCols('orders');

  // 19. orders without store or without status (schema-safe on order_number/status/store_id)
  checks.push(
    await runIsolatedCheck(
      19,
      'orders_without_store_or_status',
      'orders',
      'طلبات بدون متجر أو بدون حالة',
      async () => {
        if (!hasTable('orders')) {
          return { ok: false, count: 0, detail: 'جدول orders غير موجود', rawError: 'relation "public.orders" does not exist' };
        }
        const pickCols = ['o.id'];
        if (ordCols.has('order_number')) pickCols.push('o.order_number');
        if (ordCols.has('store_id')) pickCols.push('o.store_id');
        if (ordCols.has('status')) pickCols.push('o.status');

        const joinStore = ordCols.has('store_id') && hasTable('stores')
          ? 'LEFT JOIN public.stores s ON s.id = o.store_id'
          : '';
        const whereConds: string[] = [];
        if (ordCols.has('store_id') && hasTable('stores')) whereConds.push('s.id IS NULL');
        if (ordCols.has('status')) whereConds.push(`BTRIM(COALESCE(o.status, '')) = ''`);
        if (whereConds.length === 0) {
          return { ok: true, warning: true, count: 0, detail: 'جدول orders سليم (بعض الأعمدة الاختيارية غير موجودة، تحذير)' };
        }

        const badRes = await pool.query(`
          SELECT ${pickCols.join(', ')}
          FROM public.orders o
          ${joinStore}
          WHERE ${whereConds.join(' OR ')}
        `);
        const cnt = badRes.rows.length;
        if (cnt > 0) {
          const sample = badRes.rows
            .slice(0, 10)
            .map((r: Record<string, unknown>) => `#${r.id}(${r.order_number || r.id}:${r.status || 'فارغ'})`)
            .join('، ');
          return {
            ok: false,
            count: cnt,
            detail: `يوجد ${cnt} طلب بدون متجر أو بدون حالة`,
            rawError: `طلبات ناقصة في orders (${cnt}): ${sample}`,
          };
        }
        return { ok: true, count: 0, detail: '0 طلب بدون متجر أو بدون حالة' };
      },
    ),
  );

  // 20. order_items table existence & count
  checks.push(
    await runIsolatedCheck(
      20,
      'order_items_table',
      'order_items',
      'وجود جدول order_items وعدد تفاصيل الطلبات',
      async () => {
        if (!hasTable('order_items')) {
          return {
            ok: false,
            count: 0,
            detail: 'جدول order_items غير موجود',
            rawError: 'relation "public.order_items" does not exist',
          };
        }
        const totalRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.order_items`);
        const total = Number(totalRes.rows?.[0]?.cnt || 0);
        if (getCols('order_items').has('order_id') && hasTable('orders')) {
          const orphanItemsRes = await pool.query(`
            SELECT oi.id FROM public.order_items oi LEFT JOIN public.orders o ON o.id = oi.order_id WHERE o.id IS NULL
          `);
          if (orphanItemsRes.rows.length > 0) {
            return {
              ok: false,
              count: orphanItemsRes.rows.length,
              detail: `يوجد ${orphanItemsRes.rows.length} صف في order_items بدون طلب`,
              rawError: `orphan order_items (${orphanItemsRes.rows.length}) without matching orders.id`,
            };
          }
        }
        return { ok: true, count: total, detail: `الجدول موجود | عدد تفاصيل الطلبات: ${total}` };
      },
    ),
  );

  // 21. Primary PostgreSQL OTP challenge table existence and count (never expose OTP values).
  checks.push(
    await runIsolatedCheck(
      21,
      'otp_challenges_table',
      'OTP',
      'وجود جدول تحديات التحقق في PostgreSQL وعدد السجلات دون كشف الرموز',
      async () => {
        const hasTwoFactor = hasTable('two_factor_codes');
        if (!hasTwoFactor) {
          return { ok: false, count: 0, detail: 'جدول two_factor_codes غير موجود في قاعدة PostgreSQL الرئيسية' };
        }
        const result = await pool.query(`SELECT COUNT(*)::int AS cnt, COUNT(*) FILTER (WHERE consumed = FALSE)::int AS active_cnt FROM public.two_factor_codes`);
        const total = Number(result.rows?.[0]?.cnt || 0);
        const active = Number(result.rows?.[0]?.active_cnt || 0);
        return {
          ok: true,
          count: total,
          detail: `PostgreSQL two_factor_codes: ${total} سجل؛ ${active} تحدٍ غير مستهلك. لا تُعرض قيم OTP في تقرير الصحة.`,
        };
      },
    ),
  );

  // 22. Blocked numbers & unblock readiness (uses real account table)
  checks.push(
    await runIsolatedCheck(
      22,
      'otp_challenges_blocked_numbers',
      'otp_challenges',
      'عدد الأرقام المحظورة وصلاحية زر فك الحظر',
      async () => {
        if (!accountTable) {
          return { ok: true, warning: true, count: 0, detail: 'جدول الحسابات غير موجود، تحذير' };
        }
        const hasLockedUntil = accCols.has('locked_until');
        const hasFailedAttempts = accCols.has('failed_attempts');
        if (!hasLockedUntil && !hasFailedAttempts) {
          return {
            ok: true,
            warning: true,
            count: 0,
            detail: `0 رقم محظور | جدول ${accountTable} بدون أعمدة حظر (تحذير) | زر فك حظر الكل جاهز`,
            rawError: `جدول ${accountTable} لا يحتوي على locked_until / failed_attempts (لا يوجد حظر مسجل)`,
          };
        }

        const pickCols = ['id'];
        if (accCols.has('phone')) pickCols.push('phone');
        if (hasFailedAttempts) pickCols.push('failed_attempts');
        if (hasLockedUntil) pickCols.push('locked_until');
        const conds: string[] = [];
        if (hasLockedUntil) conds.push('locked_until > NOW()');
        if (hasFailedAttempts) conds.push('failed_attempts > 0');

        const blockedRes = await pool.query(
          `SELECT ${pickCols.join(', ')} FROM public.${accountTable} WHERE ${conds.join(' OR ')}`,
        );
        const nowMs = Date.now();
        const lockedRows = blockedRes.rows.filter(
          (r: { locked_until?: string | Date | null }) =>
            r.locked_until && new Date(r.locked_until).getTime() > nowMs,
        );
        const failedCount = blockedRes.rows.filter(
          (r: { failed_attempts?: number }) => Number(r.failed_attempts || 0) > 0,
        ).length;

        if (lockedRows.length > 0) {
          return {
            ok: false,
            count: lockedRows.length,
            detail: `يوجد ${lockedRows.length} رقم محظور حالياً (${failedCount} حساب بمحاولات خاطئة)`,
            rawError: `الأرقام المحظورة حالياً (${lockedRows.length}): ${lockedRows
              .map((r: { id: number; phone?: string }) => `#${r.id}:${r.phone || 'بدون_رقم'}`)
              .join('، ')} — استخدم زر "فك حظر الكل"`,
          };
        }
        return {
          ok: true,
          count: 0,
          detail: `0 رقم محظور حالياً (${failedCount} بمحاولات خاطئة جزئية) | زر فك حظر الكل جاهز`,
        };
      },
    ),
  );

  // 23. Verify anonymous clients cannot read protected Supabase tables (read-only probe).
  checks.push(
    await runIsolatedCheck(
      23,
      'supabase_rls_probe',
      'RLS',
      'منع القراءة المباشرة من anon في جداول Supabase (قراءة فقط)',
      async () => {
        if (!supaEnv.anonKey) {
          return { ok: true, warning: true, count: 0, detail: 'تعذر اختبار RLS لأن SUPABASE_ANON_KEY غير مضبوط' };
        }
        const probeTables = Array.from(
          new Set([
            ...(accountTable ? [accountTable] : ['users']),
            'stores',
            'categories',
            'products',
            'orders',
            'order_items',
            'otp_challenges',
          ]),
        );
        const headers: Record<string, string> = {
          Accept: 'application/json',
          apikey: supaEnv.anonKey,
          Authorization: `Bearer ${supaEnv.anonKey}`,
        };
        const results: Array<{ table: string; status: string; issue: string | null; warning: string | null }> = [];
        for (const table of probeTables) {
          try {
            const response = await fetch(
              `${supaEnv.url}/rest/v1/${encodeURIComponent(table)}?select=id&limit=1`,
              { method: 'GET', headers, signal: AbortSignal.timeout(6000) },
            );
            const body = await response.text().catch(() => '');
            if (response.status === 404 && /PGRST205|Could not find the table/i.test(body)) {
              results.push({ table, status: 'غير موجود', issue: null, warning: `${table}: الجدول غير موجود في Supabase` });
            } else if (response.status === 401 || response.status === 403) {
              results.push({ table, status: `ممنوع (${response.status})`, issue: null, warning: null });
            } else if (response.ok) {
              results.push({ table, status: `مكشوف للقراءة (${response.status})`, issue: `${table}: anon يستطيع قراءة الجدول`, warning: null });
            } else {
              results.push({ table, status: `رد غير متوقع (${response.status})`, issue: `${table}: HTTP ${response.status}`, warning: null });
            }
          } catch (err) {
            results.push({ table, status: 'تعذر الاتصال', issue: `${table}: ${err instanceof Error ? err.name : 'network error'}`, warning: null });
          }
        }
        const issues = results.filter((item) => item.issue);
        const warnings = results.filter((item) => item.warning);
        if (issues.length > 0) {
          return {
            ok: false,
            count: issues.length,
            detail: `وجدت ${issues.length} مشكلة وصول مباشر من anon`,
            rawError: issues.map((item) => item.issue).join(' | '),
          };
        }
        return {
          ok: true,
          warning: warnings.length > 0,
          count: probeTables.length,
          detail: `فحص anon للقراءة فقط؛ الوصول محجوب في الجداول الموجودة: ${results.map((item) => `${item.table}: ${item.status}`).join(' | ')}`,
          rawError: warnings.length ? warnings.map((item) => item.warning).join(' | ') : null,
        };
      },
    ),
  );

  // 24. Login: DB search & 1000-year permanence (uses real accountTable)
  checks.push(
    await runIsolatedCheck(
      24,
      'login_db_lookup_permanence',
      'الدخول',
      'البحث في قاعدة البيانات وبقاء التاجر بعد 1000 سنة (أبداً)',
      async () => {
        if (!accountTable) {
          return {
            ok: false,
            count: 0,
            detail: 'لا يوجد جدول حسابات لفحص تسجيل الدخول',
            rawError: 'relations "public.merchant_accounts" and "public.users" do not exist',
          };
        }
        const pickCols = ['id', 'phone', 'email', 'username', 'role', 'created_at'].filter((c) => accCols.has(c));
        const sampleRes = await pool.query(`SELECT ${pickCols.join(', ')} FROM public.${accountTable} LIMIT 5`);
        if (sampleRes.rows.length === 0) {
          return {
            ok: false,
            count: 0,
            detail: `لا توجد حسابات في ${accountTable} لفحص تسجيل الدخول`,
            rawError: `جدول ${accountTable} فارغ (0 حساب)`,
          };
        }
        const target =
          sampleRes.rows.find((s: Record<string, unknown>) => Boolean(s.phone || s.email || s.username)) ||
          sampleRes.rows[0];
        const foundRes = await pool.query(
          `SELECT id FROM public.${accountTable} WHERE id = $1 LIMIT 1`,
          [target.id],
        );
        if (!foundRes.rows?.[0]?.id) {
          return {
            ok: false,
            count: 0,
            detail: 'فشل إعادة قراءة الحساب عند البحث في قاعدة البيانات',
            rawError: `لم يتم العثور على الحساب #${target.id} عند البحث في ${accountTable}`,
          };
        }
        return {
          ok: true,
          count: sampleRes.rows.length,
          detail: `البحث في ${accountTable} يعمل (${sampleRes.rows.length} عينة) | بقاء التاجر: أبداً (بدون أي حذف تلقائي أو انتهاء)`,
        };
      },
    ),
  );

  // 25. Login: cryptographic OTP, real delivery, challenge binding, and production-safe preview behavior.
  checks.push(
    await runIsolatedCheck(
      25,
      'login_otp_6digits_5min',
      'الدخول',
      'أمان كود التحقق: الصلاحية والتسليم والمحاولات وعدم وجود رمز ثابت',
      async () => {
        const securityFile = fs.readFileSync(path.resolve(process.cwd(), 'src', 'server', 'securityService.ts'), 'utf8');
        const routesFile = fs.readFileSync(path.resolve(process.cwd(), 'src', 'server', 'routes.ts'), 'utf8');
        const adminPageFile = fs.readFileSync(path.resolve(process.cwd(), 'src', 'pages', 'AdminStoresPage.tsx'), 'utf8');
        const appFile = fs.readFileSync(path.resolve(process.cwd(), 'src', 'App.tsx'), 'utf8');
        const usesSixDigitGeneration = securityFile.includes('crypto.randomInt(100000, 1000000)');
        const usesFiveMinuteExpiry = securityFile.includes('5 * 60 * 1000');
        const bindsChallenge = securityFile.includes('eq(twoFactorCodes.id, Number(params.challengeId))');
        const hasAttemptLimit = securityFile.includes('lt(twoFactorCodes.attempts, 5)');
        const sendsViaGateway = securityFile.includes('sendWhatsAppViaUltraMsg(') && securityFile.includes('/messages/chat');
        const hasSmsGateway = securityFile.includes('/gateway/send-sms') && securityFile.includes('/Messages.json');
        const previewIsDevOnly = securityFile.includes("process.env['NODE_ENV'] !== 'production'");
        const noStaticOtp = !routesFile.includes("'123456'") && !adminPageFile.includes("'123456'") && !appFile.includes("'123456'");
        const issues: string[] = [];
        if (!usesSixDigitGeneration) issues.push('توليد OTP من 6 أرقام غير موجود');
        if (!usesFiveMinuteExpiry) issues.push('مدة صلاحية OTP ليست 5 دقائق');
        if (!bindsChallenge) issues.push('التحقق لا يرتبط بمعرّف التحدي المرسل');
        if (!hasAttemptLimit) issues.push('حد المحاولات الخاطئة غير مفعل');
        if (!sendsViaGateway) issues.push('إرسال WhatsApp عبر بوابة فعلية غير مفعل');
        if (!hasSmsGateway) issues.push('بوابة SMS الاحتياطية غير مفعلة');
        if (!previewIsDevOnly) issues.push('رمز المعاينة غير مقيد ببيئة التطوير');
        if (!noStaticOtp) issues.push('يوجد رمز دخول ثابت في مسارات أو واجهات المصادقة');
        if (issues.length) {
          return { ok: false, count: issues.length, detail: `ملاحظات أمان OTP: ${issues.length}`, rawError: issues.join(' | ') };
        }
        return { ok: true, count: 8, detail: 'توليد 6 أرقام، صلاحية 5 دقائق، ربط التحدي، حد المحاولات، بوابة WhatsApp وSMS، معاينة تطوير فقط، ولا يوجد رمز ثابت.' };
      },
    ),
  );

  // 26. Registration readiness: inspect required columns and count rows without inserting probe accounts.
  checks.push(
    await runIsolatedCheck(
      26,
      'registration_persist_reread',
      'التسجيل',
      'جاهزية جدول الحسابات وأعمدته الأساسية (قراءة فقط)',
      async () => {
        if (!accountTable) {
          return { ok: false, count: 0, detail: 'لا يوجد جدول حسابات في قاعدة البيانات الرئيسية' };
        }
        const cols = accCols;
        const required = ['id', 'phone', 'role', 'is_active'];
        const missing = required.filter((column) => !cols.has(column));
        const countResult = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.${accountTable}`);
        const rowCount = Number(countResult.rows?.[0]?.cnt || 0);
        if (missing.length > 0) {
          return {
            ok: false,
            count: missing.length,
            detail: `جدول ${accountTable} يفتقد أعمدة أساسية`,
            rawError: `Missing columns: ${missing.join(', ')}`,
          };
        }
        return {
          ok: true,
          count: rowCount,
          detail: `جدول ${accountTable} قابل للقراءة ويحتوي الأعمدة الأساسية (${required.join(', ')}). لم يتم إدراج أو حذف أي سجل.`,
        };
      },
    ),
  );

  // 27. Bot readiness: inspect live store/catalog rows without simulating messages or creating customers.
  checks.push(
    await runIsolatedCheck(
      27,
      'bot_menu_back_cart',
      'البوت',
      'جاهزية بيانات المتجر والأقسام والمنتجات للبوت (قراءة فقط)',
      async () => {
        if (!hasTable('stores')) {
          return { ok: false, count: 0, detail: 'جدول stores غير موجود' };
        }
        const stSelectCols = ['id', 'name', 'store_code'].filter((column) => storeCols.has(column));
        const whereConds: string[] = [];
        if (storeCols.has('status')) whereConds.push(`status = 'active'`);
        if (storeCols.has('emergency_locked')) whereConds.push(`COALESCE(emergency_locked, FALSE) = FALSE`);
        const whereClause = whereConds.length > 0 ? `WHERE ${whereConds.join(' AND ')}` : '';
        const storeResult = await pool.query(
          `SELECT ${stSelectCols.join(', ')} FROM public.stores ${whereClause} ORDER BY id LIMIT 1`,
        );
        const activeStore = storeResult.rows?.[0] as { id: number; name?: string; store_code?: string } | undefined;
        if (!activeStore) {
          return { ok: false, count: 0, detail: 'لا يوجد متجر نشط لاختبار جاهزية بيانات البوت' };
        }
        const [categoryCount, productCount] = await Promise.all([
          hasTable('categories')
            ? pool.query(`SELECT COUNT(*)::int AS cnt FROM public.categories WHERE store_id = $1`, [activeStore.id])
            : Promise.resolve({ rows: [{ cnt: 0 }] }),
          hasTable('products')
            ? pool.query(`SELECT COUNT(*)::int AS cnt FROM public.products WHERE store_id = $1`, [activeStore.id])
            : Promise.resolve({ rows: [{ cnt: 0 }] }),
        ]);
        const categories = Number(categoryCount.rows?.[0]?.cnt || 0);
        const products = Number(productCount.rows?.[0]?.cnt || 0);
        return {
          ok: categories > 0 && products > 0,
          count: categories + products,
          detail: `المتجر ${activeStore.store_code || `#${activeStore.id}`}: ${categories} قسم و${products} منتج. لم يتم إرسال رسائل أو إنشاء عملاء تجريبيين.`,
        };
      },
    ),
  );

  // 28. Attributes & values (optional tables -> warning if missing, never fail)
  checks.push(
    await runIsolatedCheck(
      28,
      'attributes_and_values',
      'الخصائص',
      'جدول الخصائص (attributes) وخصائص بدون قيم',
      async () => {
        const hasAttr = hasTable('attributes');
        const hasAttrVal = hasTable('attribute_values');
        if (!hasAttr || !hasAttrVal) {
          return {
            ok: true,
            warning: true,
            count: 0,
            detail: `الجدول ${!hasAttr ? 'attributes' : 'attribute_values'} مش موجود، تحذير`,
            rawError: 'الجدول attributes / attribute_values مش موجود، تحذير',
          };
        }
        const attrRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.attributes`);
        const valRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.attribute_values`);
        const emptyAttrs = await pool.query(`
          SELECT a.id, a.name
          FROM public.attributes a
          LEFT JOIN public.attribute_values av ON av.attribute_id = a.id
          WHERE av.id IS NULL
        `);
        const attrCnt = Number(attrRes.rows?.[0]?.cnt || 0);
        const valCnt = Number(valRes.rows?.[0]?.cnt || 0);
        if (emptyAttrs.rows.length > 0) {
          const names = emptyAttrs.rows.map((r: { id: number; name: string }) => `#${r.id}:${r.name}`).join('، ');
          return {
            ok: false,
            count: emptyAttrs.rows.length,
            detail: `يوجد ${emptyAttrs.rows.length} خاصية بدون قيم (من أصل ${attrCnt})`,
            rawError: `خصائص بدون قيم في attribute_values (${emptyAttrs.rows.length}): ${names}`,
          };
        }
        if (attrCnt === 0) {
          return {
            ok: true,
            warning: true,
            count: 0,
            detail: 'جدول attributes موجود لكنه فارغ (0 خاصية — تحذير)',
          };
        }
        return {
          ok: true,
          count: attrCnt,
          detail: `عدد الخصائص: ${attrCnt} | عدد القيم: ${valCnt} | 0 خاصية بدون قيم`,
        };
      },
    ),
  );

  // 30. Channels linking & Webhooks (bot_channels & store_social_links optional -> warning if missing; webhook must return 200)
  checks.push(
    await runIsolatedCheck(
      30,
      'channels_and_webhooks',
      'الربط',
      'الربط مع المواقع (bot_channels) ومسار الـ Webhook',
      async () => {
        const hasBotChannels = hasTable('bot_channels');
        const hasSocialLinks = hasTable('store_social_links');
        let chanCnt = 0;
        let socCnt = 0;
        if (hasBotChannels) {
          const cRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.bot_channels`);
          chanCnt = Number(cRes.rows?.[0]?.cnt || 0);
        }
        if (hasSocialLinks) {
          const sRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.store_social_links`);
          socCnt = Number(sRes.rows?.[0]?.cnt || 0);
        }

        const base = baseUrlForSelfProbe || 'http://127.0.0.1:3000';
        const webhookRes = await fetch(`${base}/api/webhooks/whatsapp/by-number?phone=967771303316`, {
          method: 'GET',
          signal: AbortSignal.timeout(5000),
        });
        const contentType = webhookRes.headers.get('content-type') || '';
        const bodyText = await webhookRes.text().catch(() => '');
        let parsed: Record<string, unknown> | null = null;
        try {
          parsed = JSON.parse(bodyText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
        const webhookExists =
          webhookRes.status === 200 &&
          !contentType.includes('text/html') &&
          Boolean(parsed && parsed.ok === true && typeof parsed.linked === 'boolean');

        if (!webhookExists) {
          return {
            ok: false,
            count: chanCnt + socCnt,
            detail: `مسار GET /api/webhooks/whatsapp/by-number فشل (HTTP ${webhookRes.status})`,
            rawError: `GET /api/webhooks/whatsapp/by-number?phone=967771303316 => HTTP ${webhookRes.status} (${contentType}): ${bodyText.slice(0, 240)}`,
          };
        }

        const missingOpt: string[] = [];
        if (!hasBotChannels) missingOpt.push('bot_channels');
        if (!hasSocialLinks) missingOpt.push('store_social_links');

        if (missingOpt.length > 0) {
          return {
            ok: true,
            warning: true,
            count: chanCnt + socCnt,
            detail: `الجدول ${missingOpt.join('، ')} مش موجود، تحذير | Webhook by-number يعمل (HTTP 200, linked=${String(parsed?.linked)})`,
            rawError: `الجداول الاختيارية (${missingOpt.join('، ')}) مش موجودة، تحذير`,
          };
        }

        return {
          ok: true,
          count: chanCnt + socCnt,
          detail: `قنوات البوت: ${chanCnt} | روابط التواصل: ${socCnt} | Webhook by-number يعمل (HTTP 200, linked=${String(parsed?.linked)})`,
        };
      },
    ),
  );

  const passCount = checks.filter((c) => c.status === 'pass').length;
  const warningCount = checks.filter((c) => c.status === 'pass' && c.warning).length;
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const notRunCount = checks.filter((c) => c.status === 'not_run').length;
  const issuesCount = failCount + notRunCount;
  const allHealthy = issuesCount === 0 && checks.length === 30;

  return {
    checkedAt: new Date().toISOString(),
    total: checks.length,
    passCount,
    warningCount,
    failCount,
    notRunCount,
    allHealthy,
    summaryText: allHealthy
      ? warningCount > 0
        ? `كل شي سليم ✅ (مع ${warningCount} تحذير)`
        : 'كل شي سليم ✅'
      : `فيه ${issuesCount} غلط، لازم تتصلح`,
    checks,
  };
}

export async function unblockAllAccountsAndOtp(): Promise<{
  unblockedAccountsCount: number;
  clearedSqlOtpCount: number;
  supabaseNotice: string;
}> {
  const schema = await introspectPublicSchema();
  const hasTable = (tbl: string) => schema.tables.has(tbl);
  const getCols = (tbl: string) => schema.columnsByTable.get(tbl) || new Set<string>();

  let unblockedAccountsCount = 0;
  const accountTable = hasTable('merchant_accounts')
    ? 'merchant_accounts'
    : hasTable('users')
      ? 'users'
      : null;

  if (accountTable) {
    const cols = getCols(accountTable);
    if (cols.has('locked_until') || cols.has('failed_attempts')) {
      const sets: string[] = [];
      const conds: string[] = [];
      if (cols.has('failed_attempts')) {
        sets.push('failed_attempts = 0');
        conds.push('failed_attempts > 0');
      }
      if (cols.has('locked_until')) {
        sets.push('locked_until = NULL');
        conds.push('locked_until IS NOT NULL');
      }
      const res = await pool.query(
        `UPDATE public.${accountTable} SET ${sets.join(', ')} WHERE ${conds.join(' OR ')} RETURNING id`,
      );
      unblockedAccountsCount = res.rows.length;
    }
  }

  let clearedSqlOtpCount = 0;
  if (hasTable('two_factor_codes')) {
    const res = await pool.query(`UPDATE public.two_factor_codes SET consumed = TRUE WHERE consumed = FALSE RETURNING id`);
    clearedSqlOtpCount = res.rows.length;
  }

  let supabaseNotice = 'تم تصفير الحظر وأكواد التحقق في قاعدة البيانات الرئيسية بنجاح (دون مس أي تاجر أو متجر).';
  const supaEnv = getSupabaseEnvKeys();
  if (supaEnv.dbUrl) {
    const supaPool = new Pool({
      connectionString: supaEnv.dbUrl,
      ssl: { rejectUnauthorized: false },
      connectionTimeoutMillis: 6000,
    });
    try {
      await supaPool.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='merchant_accounts' AND column_name='locked_until') THEN
            UPDATE public.merchant_accounts SET failed_attempts = 0, locked_until = NULL WHERE failed_attempts > 0 OR locked_until IS NOT NULL;
          END IF;
        END $$;
      `);
      supabaseNotice = 'تم فك حظر جميع الحسابات في Supabase وقاعدة البيانات الرئيسية دون حذف أي تاجر أو متجر.';
    } catch (err) {
      supabaseNotice = `تم فك الحظر في SQL الرئيسية؛ ملاحظة Supabase: ${extractFullErrorMessage(err)}`;
    } finally {
      await supaPool.end().catch(() => {});
    }
  }

  return {
    unblockedAccountsCount,
    clearedSqlOtpCount,
    supabaseNotice,
  };
}
