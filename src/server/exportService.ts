import fs from 'node:fs';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import { pool } from '../db/index.ts';

export type ExportCategory =
  | 'bot_core'
  | 'adapters'
  | 'orders_auth'
  | 'database_config';

export interface ExportFileSpec {
  key: string;
  relPath: string;
  downloadName: string;
  category: ExportCategory;
  categoryLabel: string;
  title: string;
}

export interface ExportFileMeta extends ExportFileSpec {
  exists: boolean;
  bytes: number;
  lines: number;
}

export const EXPORT_FILE_WHITELIST: ExportFileSpec[] = [
  // 1. Bot Core, Messages, Menu, Back Button, Cart & Config
  {
    key: 'server_ts',
    relPath: 'server.ts',
    downloadName: 'server.ts.txt',
    category: 'bot_core',
    categoryLabel: 'نواة البوت والرسائل والإعدادات',
    title: 'الملف الرئيسي لتشغيل السيرفر والبوت (server.ts)',
  },
  {
    key: 'api_index_ts',
    relPath: 'api/index.ts',
    downloadName: 'api_index.ts.txt',
    category: 'bot_core',
    categoryLabel: 'نواة البوت والرسائل والإعدادات',
    title: 'مدخل Serverless لمسارات الـ API (api/index.ts)',
  },
  {
    key: 'bot_engine_ts',
    relPath: 'src/server/botEngine.ts',
    downloadName: 'botEngine.ts.txt',
    category: 'bot_core',
    categoryLabel: 'نواة البوت والرسائل والإعدادات',
    title: 'محرك البوت الرئيسي: الرسائل، القائمة 10 أزرار، زر الرجوع، السلة',
  },
  {
    key: 'bot_queue_ts',
    relPath: 'src/server/botQueue.ts',
    downloadName: 'botQueue.ts.txt',
    category: 'bot_core',
    categoryLabel: 'نواة البوت والرسائل والإعدادات',
    title: 'طابور معالجة رسائل البوت (botQueue.ts)',
  },
  {
    key: 'yemeni_intent_ts',
    relPath: 'src/server/yemeniIntent.ts',
    downloadName: 'yemeniIntent.ts.txt',
    category: 'bot_core',
    categoryLabel: 'نواة البوت والرسائل والإعدادات',
    title: 'محلل اللهجة اليمنية ونوايا العملاء (yemeniIntent.ts)',
  },
  {
    key: 'bot_config_ts',
    relPath: 'src/shared/botConfig.ts',
    downloadName: 'botConfig.ts.txt',
    category: 'bot_core',
    categoryLabel: 'نواة البوت والرسائل والإعدادات',
    title: 'إعدادات ونصوص البوت المشتركة (botConfig.ts)',
  },
  {
    key: 'whatsapp_config_ts',
    relPath: 'src/shared/whatsappConfig.ts',
    downloadName: 'whatsappConfig.ts.txt',
    category: 'bot_core',
    categoryLabel: 'نواة البوت والرسائل والإعدادات',
    title: 'إعدادات واتساب وتنسيق الأرقام اليمنية وطرق الدفع',
  },

  // 2. Adapters & Webhooks
  {
    key: 'whatsapp_adapter_ts',
    relPath: 'src/server/adapters/whatsappAdapter.ts',
    downloadName: 'whatsappAdapter.ts.txt',
    category: 'adapters',
    categoryLabel: 'القنوات والـ Webhook (واتساب / إنستغرام / ماسنجر / ويب)',
    title: 'محوّل واتساب واستقبال الـ Webhook (whatsappAdapter.ts)',
  },
  {
    key: 'instagram_adapter_ts',
    relPath: 'src/server/adapters/instagramAdapter.ts',
    downloadName: 'instagramAdapter.ts.txt',
    category: 'adapters',
    categoryLabel: 'القنوات والـ Webhook (واتساب / إنستغرام / ماسنجر / ويب)',
    title: 'محوّل رسائل إنستغرام (instagramAdapter.ts)',
  },
  {
    key: 'messenger_adapter_ts',
    relPath: 'src/server/adapters/messengerAdapter.ts',
    downloadName: 'messengerAdapter.ts.txt',
    category: 'adapters',
    categoryLabel: 'القنوات والـ Webhook (واتساب / إنستغرام / ماسنجر / ويب)',
    title: 'محوّل رسائل ماسنجر (messengerAdapter.ts)',
  },
  {
    key: 'web_adapter_ts',
    relPath: 'src/server/adapters/webAdapter.ts',
    downloadName: 'webAdapter.ts.txt',
    category: 'adapters',
    categoryLabel: 'القنوات والـ Webhook (واتساب / إنستغرام / ماسنجر / ويب)',
    title: 'محوّل بوت الموقع الإلكتروني (webAdapter.ts)',
  },

  // 3. Orders, Registration, OTP, Stores, Categories, Products & Routes
  {
    key: 'order_service_ts',
    relPath: 'src/server/orderService.ts',
    downloadName: 'orderService.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'ملف الطلبات: إنشاء، قبول، رفض، وتحديث الحالة',
  },
  {
    key: 'notifications_ts',
    relPath: 'src/server/notifications.ts',
    downloadName: 'notifications.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'إشعارات الطلبات وتصعيد الطلبات غير المقبولة',
  },
  {
    key: 'security_service_ts',
    relPath: 'src/server/securityService.ts',
    downloadName: 'securityService.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'ملف التسجيل، الدخول، OTP، وقبول/رفض التجار',
  },
  {
    key: 'auth_middleware_ts',
    relPath: 'src/middleware/auth.ts',
    downloadName: 'auth_middleware.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'حماية المسارات والتحقق من الجلسات (auth.ts)',
  },
  {
    key: 'routes_ts',
    relPath: 'src/server/routes.ts',
    downloadName: 'routes.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'جميع مسارات الـ API والمتاجر والأقسام والأصناف والـ Webhook',
  },
  {
    key: 'seed_ts',
    relPath: 'src/server/seed.ts',
    downloadName: 'seed.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'تجهيز المتاجر والأقسام والأصناف الافتراضية (seed.ts)',
  },
  {
    key: 'catalog_data_ts',
    relPath: 'src/shared/catalogData.ts',
    downloadName: 'catalogData.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'بيانات القطاعات والأقسام الافتراضية (catalogData.ts)',
  },
  {
    key: 'catalog_templates_3level_ts',
    relPath: 'src/shared/catalogTemplates3Level.ts',
    downloadName: 'catalogTemplates3Level.ts.txt',
    category: 'orders_auth',
    categoryLabel: 'الطلبات والتسجيل و OTP والمتاجر والأقسام والأصناف',
    title: 'قوالب الكتالوج ثلاثية المستويات (catalogTemplates3Level.ts)',
  },

  // 4. Database Connections, Crypto, Backups & Original SQL Files
  {
    key: 'db_index_ts',
    relPath: 'src/db/index.ts',
    downloadName: 'db_index.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'ملف الاتصال بـ PostgreSQL وإعادة المحاولة التلقائية',
  },
  {
    key: 'db_schema_ts',
    relPath: 'src/db/schema.ts',
    downloadName: 'db_schema.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'هيكل الجداول الكامل في المشروع الأصلي (schema.ts)',
  },
  {
    key: 'drizzle_config_ts',
    relPath: 'src/db/drizzle.config.ts',
    downloadName: 'drizzle.config.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'إعدادات Drizzle ORM (drizzle.config.ts)',
  },
  {
    key: 'db_bootstrap_ts',
    relPath: 'src/server/dbBootstrap.ts',
    downloadName: 'dbBootstrap.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'تهيئة الجداول والأعمدة الآمنة دون حذف (dbBootstrap.ts)',
  },
  {
    key: 'supabase_client_ts',
    relPath: 'src/server/supabaseClient.ts',
    downloadName: 'supabaseClient.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'ملف الاتصال بـ Supabase والمزامنة (supabaseClient.ts)',
  },
  {
    key: 'crypto_ts',
    relPath: 'src/server/crypto.ts',
    downloadName: 'crypto.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'ملف التشفير وحماية التوكنات (crypto.ts)',
  },
  {
    key: 'backup_service_ts',
    relPath: 'src/server/backupService.ts',
    downloadName: 'backupService.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'خدمة النسخ الاحتياطي التلقائي اليومي (backupService.ts)',
  },
  {
    key: 'tables_report_service_ts',
    relPath: 'src/server/tablesReportService.ts',
    downloadName: 'tablesReportService.ts.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'خدمة قراءة الجداول والمفاتيح والعلاقات (tablesReportService.ts)',
  },
  {
    key: 'root_schema_sql',
    relPath: 'schema.sql',
    downloadName: 'schema.sql.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'ملف SQL الأصلي الكامل للمشروع (schema.sql)',
  },
  {
    key: 'supabase_schema_sql',
    relPath: 'supabase/schema.sql',
    downloadName: 'supabase_schema.sql.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'ملف SQL الخاص بـ Supabase (otp_challenges و whatsapp_settings)',
  },
  {
    key: 'supabase_fix_rls_sql',
    relPath: 'supabase/fix_rls_and_otp.sql',
    downloadName: 'supabase_fix_rls_and_otp.sql.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'ملف SQL لصلاحيات RLS وقيود otp_challenges',
  },
  {
    key: 'env_example',
    relPath: '.env.example',
    downloadName: 'env_example.txt',
    category: 'database_config',
    categoryLabel: 'الاتصال بقواعد البيانات والتشفير وملفات SQL الأصلية',
    title: 'أسماء متغيرات البيئة المطلوبة (بدون أي أسرار)',
  },
];

const EXPORT_MAP = new Map<string, ExportFileSpec>(
  EXPORT_FILE_WHITELIST.map((spec) => [spec.key, spec]),
);

const SENSITIVE_COL_REGEX =
  /(password|pass_hash|secret|token|api_key|private_key|otp|code_hash|salt|cipher|encrypted|credential)/i;

function resolveWhitelistedPath(relPath: string): string {
  const root = path.resolve(process.cwd());
  const resolved = path.resolve(root, relPath);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error('مسار غير مسموح');
  }
  return resolved;
}

function quoteIdent(ident: string): string {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

async function safeReadQuery<T>(
  sql: string,
): Promise<{ rows: T[] }> {
  try {
    return (await pool.query(sql)) as unknown as { rows: T[] };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code || '';
    if (/EPIPE|ECONNRESET|Connection terminated|57P01/i.test(`${code} ${msg}`)) {
      return (await pool.query(sql)) as unknown as { rows: T[] };
    }
    throw err;
  }
}

export async function listExportFilesManifest(): Promise<{
  checkedAt: string;
  databaseName: string;
  totalTables: number;
  totalRows: number;
  sourceFilesCount: number;
  databaseExportsCount: number;
  totalIndividualTxtCount: number;
  files: ExportFileMeta[];
}> {
  let databaseName = 'unknown';
  let totalTables = 0;
  let totalRows = 0;

  try {
    const dbRes = await safeReadQuery<{ db_name: string }>(
      `SELECT current_database() AS db_name`,
    );
    databaseName = dbRes.rows[0]?.db_name || 'unknown';

    const tblRes = await safeReadQuery<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name ASC`,
    );
    totalTables = tblRes.rows.length;

    for (const row of tblRes.rows) {
      try {
        const cntRes = await safeReadQuery<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt FROM "public".${quoteIdent(row.table_name)}`,
        );
        totalRows += Number(cntRes.rows[0]?.cnt || 0);
      } catch {
        // skip single unreadable table count
      }
    }
  } catch {
    // keep safe defaults if DB momentarily unreachable
  }

  const files: ExportFileMeta[] = EXPORT_FILE_WHITELIST.map((spec) => {
    try {
      const fullPath = resolveWhitelistedPath(spec.relPath);
      if (!fs.existsSync(fullPath)) {
        return { ...spec, exists: false, bytes: 0, lines: 0 };
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      return {
        ...spec,
        exists: true,
        bytes: Buffer.byteLength(content, 'utf8'),
        lines: content.split('\n').length,
      };
    } catch {
      return { ...spec, exists: false, bytes: 0, lines: 0 };
    }
  });

  const existingFilesCount = files.filter((f) => f.exists).length;
  const databaseExportsCount = 3;

  return {
    checkedAt: new Date().toISOString(),
    databaseName,
    totalTables,
    totalRows,
    sourceFilesCount: existingFilesCount,
    databaseExportsCount,
    totalIndividualTxtCount: existingFilesCount + databaseExportsCount,
    files,
  };
}

export function readWhitelistedExportFile(key: string): {
  spec: ExportFileSpec;
  content: string;
} {
  const spec = EXPORT_MAP.get(key);
  if (!spec) {
    throw new Error('الملف المطلوب غير موجود في قائمة التصدير المسموحة');
  }
  const fullPath = resolveWhitelistedPath(spec.relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`الملف غير موجود على السيرفر: ${spec.relPath}`);
  }
  const content = fs.readFileSync(fullPath, 'utf8');
  return { spec, content };
}

export function buildAllBotFilesBundleText(): string {
  const header = [
    '====================================================================',
    'تصدير كامل لجميع ملفات بوت وسيرفر وقاعدة بيانات مشروع سنوكيتا',
    `تاريخ التصدير: ${new Date().toISOString()}`,
    `عدد الملفات المضمنة: ${EXPORT_FILE_WHITELIST.length}`,
    'ملاحظة: تصدير قراءة فقط بدون أي تعديل أو حذف في المشروع، وبدون أي أسرار.',
    '====================================================================',
    '',
  ];

  const parts: string[] = [...header];
  for (let i = 0; i < EXPORT_FILE_WHITELIST.length; i++) {
    const spec = EXPORT_FILE_WHITELIST[i];
    try {
      const fullPath = resolveWhitelistedPath(spec.relPath);
      if (!fs.existsSync(fullPath)) {
        parts.push(
          `\n\n==================== [${i + 1}] ${spec.relPath} (غير موجود) ====================\n`,
        );
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      parts.push(
        `\n\n==================== [${i + 1}] ${spec.relPath} (${spec.downloadName}) ====================\n` +
          `-- ${spec.title}\n\n` +
          content,
      );
    } catch (err) {
      parts.push(
        `\n\n==================== [${i + 1}] ${spec.relPath} (تعذر القراءة: ${
          err instanceof Error ? err.message : String(err)
        }) ====================\n`,
      );
    }
  }
  return parts.join('');
}

interface LiveColumnRow {
  table_name: string;
  column_name: string;
  data_type: string;
  udt_name: string;
  formatted_type: string;
  is_nullable: string;
  column_default: string | null;
  ordinal_position: number;
}

interface LiveConstraintRow {
  table_name: string;
  conname: string;
  contype: string;
  def: string;
}

interface LiveFkRow {
  table_name: string;
  column_name: string;
  target_table: string;
  target_column: string;
  constraint_name: string;
}

async function introspectAllTablesForExport() {
  const dbRes = await safeReadQuery<{ db_name: string }>(
    `SELECT current_database() AS db_name`,
  );
  const databaseName = dbRes.rows[0]?.db_name || 'unknown';

  const tablesRes = await safeReadQuery<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name ASC`,
  );
  const tableNames = tablesRes.rows.map((r) => r.table_name);

  const colsRes = await safeReadQuery<LiveColumnRow>(
    `SELECT
       c.table_name,
       c.column_name,
       c.data_type,
       c.udt_name,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS formatted_type,
       c.is_nullable,
       c.column_default,
       c.ordinal_position
     FROM information_schema.columns c
     JOIN pg_class cl ON cl.relname = c.table_name
     JOIN pg_namespace ns ON ns.oid = cl.relnamespace AND ns.nspname = c.table_schema
     JOIN pg_attribute a ON a.attrelid = cl.oid AND a.attname = c.column_name
     WHERE c.table_schema = 'public'
     ORDER BY c.table_name ASC, c.ordinal_position ASC`,
  );

  const constraintsRes = await safeReadQuery<LiveConstraintRow>(
    `SELECT
       cl.relname AS table_name,
       con.conname,
       con.contype::text AS contype,
       pg_get_constraintdef(con.oid) AS def
     FROM pg_constraint con
     JOIN pg_class cl ON cl.oid = con.conrelid
     JOIN pg_namespace ns ON ns.oid = cl.relnamespace
     WHERE ns.nspname = 'public'
     ORDER BY cl.relname ASC, con.contype ASC, con.conname ASC`,
  );

  const fkRes = await safeReadQuery<LiveFkRow>(
    `SELECT
       src_tbl.relname AS table_name,
       src_col.attname AS column_name,
       tgt_tbl.relname AS target_table,
       tgt_col.attname AS target_column,
       con.conname AS constraint_name
     FROM pg_constraint con
     JOIN pg_class src_tbl ON src_tbl.oid = con.conrelid
     JOIN pg_namespace src_ns ON src_ns.oid = src_tbl.relnamespace
     JOIN pg_class tgt_tbl ON tgt_tbl.oid = con.confrelid
     JOIN unnest(con.conkey, con.confkey) AS cols(src_attnum, tgt_attnum) ON true
     JOIN pg_attribute src_col ON src_col.attrelid = con.conrelid AND src_col.attnum = cols.src_attnum
     JOIN pg_attribute tgt_col ON tgt_col.attrelid = con.confrelid AND tgt_col.attnum = cols.tgt_attnum
     WHERE src_ns.nspname = 'public' AND con.contype = 'f'
     ORDER BY src_tbl.relname ASC, src_col.attname ASC`,
  );

  const pkRes = await safeReadQuery<{ table_name: string; column_name: string }>(
    `SELECT
       cl.relname AS table_name,
       a.attname AS column_name
     FROM pg_constraint con
     JOIN pg_class cl ON cl.oid = con.conrelid
     JOIN pg_namespace ns ON ns.oid = cl.relnamespace
     JOIN unnest(con.conkey) AS cols(attnum) ON true
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = cols.attnum
     WHERE ns.nspname = 'public' AND con.contype = 'p'`,
  );

  const uniqueRes = await safeReadQuery<{ table_name: string; column_name: string }>(
    `SELECT
       cl.relname AS table_name,
       a.attname AS column_name
     FROM pg_constraint con
     JOIN pg_class cl ON cl.oid = con.conrelid
     JOIN pg_namespace ns ON ns.oid = cl.relnamespace
     JOIN unnest(con.conkey) AS cols(attnum) ON true
     JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = cols.attnum
     WHERE ns.nspname = 'public' AND con.contype = 'u'`,
  );

  const colsByTable = new Map<string, LiveColumnRow[]>();
  for (const col of colsRes.rows) {
    if (!colsByTable.has(col.table_name)) colsByTable.set(col.table_name, []);
    colsByTable.get(col.table_name)!.push(col);
  }

  const consByTable = new Map<string, LiveConstraintRow[]>();
  for (const con of constraintsRes.rows) {
    if (!consByTable.has(con.table_name)) consByTable.set(con.table_name, []);
    consByTable.get(con.table_name)!.push(con);
  }

  const fkByTableCol = new Map<string, LiveFkRow>();
  for (const fk of fkRes.rows) {
    fkByTableCol.set(`${fk.table_name}.${fk.column_name}`, fk);
  }

  const pkByTable = new Map<string, Set<string>>();
  for (const pk of pkRes.rows) {
    if (!pkByTable.has(pk.table_name)) pkByTable.set(pk.table_name, new Set());
    pkByTable.get(pk.table_name)!.add(pk.column_name);
  }

  const uniqByTable = new Map<string, Set<string>>();
  for (const u of uniqueRes.rows) {
    if (!uniqByTable.has(u.table_name)) uniqByTable.set(u.table_name, new Set());
    uniqByTable.get(u.table_name)!.add(u.column_name);
  }

  return {
    databaseName,
    tableNames,
    colsByTable,
    consByTable,
    fkRows: fkRes.rows,
    fkByTableCol,
    pkByTable,
    uniqByTable,
  };
}

function sqlLiteral(val: unknown, columnName: string, udtName: string): string {
  if (val === null || val === undefined) return 'NULL';
  if (SENSITIVE_COL_REGEX.test(columnName)) {
    return val === '' ? "''" : "'***REDACTED***'";
  }
  if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : 'NULL';
  }
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Date) {
    return `'${val.toISOString().replace(/'/g, "''")}'`;
  }
  if (udtName === 'jsonb' || udtName === 'json') {
    const jsonStr = typeof val === 'string' ? val : JSON.stringify(val);
    return `'${jsonStr.replace(/'/g, "''")}'::${udtName}`;
  }
  if (Array.isArray(val) && udtName.startsWith('_')) {
    const arrStr = JSON.stringify(val).replace(/^\[/, '{').replace(/\]$/, '}');
    return `'${arrStr.replace(/'/g, "''")}'`;
  }
  if (typeof val === 'object') {
    return `'${JSON.stringify(val).replace(/'/g, "''")}'::jsonb`;
  }
  const str = String(val).replace(/\r/g, '');
  return `'${str.replace(/'/g, "''")}'`;
}

/** Topological sort so INSERT statements respect Foreign Key order */
function sortTablesByFkOrder(tableNames: string[], fkRows: LiveFkRow[]): string[] {
  const inSet = new Set(tableNames);
  const deps = new Map<string, Set<string>>();
  for (const t of tableNames) deps.set(t, new Set());
  for (const fk of fkRows) {
    if (inSet.has(fk.table_name) && inSet.has(fk.target_table) && fk.table_name !== fk.target_table) {
      deps.get(fk.table_name)!.add(fk.target_table);
    }
  }
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: string[] = [];

  const visit = (node: string) => {
    if (visited.has(node) || visiting.has(node)) return;
    visiting.add(node);
    for (const parent of deps.get(node) || []) {
      visit(parent);
    }
    visiting.delete(node);
    visited.add(node);
    ordered.push(node);
  };

  for (const t of tableNames) visit(t);
  return ordered;
}

export async function buildDatabaseSchemaReportText(): Promise<{
  filename: string;
  content: string;
}> {
  const info = await introspectAllTablesForExport();
  const lines: string[] = [
    '====================================================================',
    'تقرير هيكل قاعدة بيانات مشروع سنوكيتا الكامل (Read-Only)',
    `القاعدة المتصلة فعلياً: ${info.databaseName}`,
    `المخطط (Schema): public`,
    `تاريخ التصدير: ${new Date().toISOString()}`,
    `عدد الجداول الفعلية: ${info.tableNames.length}`,
    `عدد علاقات المفتاح الأجنبي (FK): ${info.fkRows.length}`,
    '====================================================================',
    '',
    '--- ملخص عدد الصفوف في كل جدول ---',
  ];

  const rowCounts = new Map<string, number>();
  for (const t of info.tableNames) {
    try {
      const cntRes = await safeReadQuery<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM "public".${quoteIdent(t)}`,
      );
      const cnt = Number(cntRes.rows[0]?.cnt || 0);
      rowCounts.set(t, cnt);
      lines.push(`- ${t}: ${cnt} صف`);
    } catch (err) {
      rowCounts.set(t, -1);
      lines.push(`- ${t}: تعذر العد (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  lines.push('');
  lines.push('--- خريطة كل علاقات الربط (Foreign Keys) ---');
  for (const fk of info.fkRows) {
    lines.push(
      `- ${fk.table_name}.${fk.column_name} -> ${fk.target_table}.${fk.target_column} (${fk.constraint_name})`,
    );
  }

  lines.push('');
  lines.push('--- تفاصيل كل جدول بجميع أعمدته وأنواعه وقيوده ---');
  for (const t of info.tableNames) {
    const cols = info.colsByTable.get(t) || [];
    const pks = info.pkByTable.get(t) || new Set<string>();
    const uniqs = info.uniqByTable.get(t) || new Set<string>();
    lines.push('');
    lines.push(`====================================================================`);
    lines.push(`الجدول: public.${t} | عدد الصفوف: ${rowCounts.get(t) ?? 0} | عدد الأعمدة: ${cols.length}`);
    lines.push(`====================================================================`);
    for (const c of cols) {
      const flags: string[] = [];
      if (pks.has(c.column_name)) flags.push('PK');
      const fk = info.fkByTableCol.get(`${t}.${c.column_name}`);
      if (fk) flags.push(`FK -> ${fk.target_table}.${fk.target_column}`);
      if (uniqs.has(c.column_name)) flags.push('UNIQUE');
      flags.push(c.is_nullable === 'YES' ? 'NULL' : 'NOT NULL');
      if (c.column_default) flags.push(`DEFAULT ${c.column_default}`);
      lines.push(`  - ${c.column_name} : ${c.formatted_type} [${flags.join(' | ')}]`);
    }
  }

  return {
    filename: `${info.databaseName}_schema_report.txt`,
    content: lines.join('\n'),
  };
}

export async function buildCreateTablesSqlText(): Promise<{
  filename: string;
  content: string;
}> {
  const info = await introspectAllTablesForExport();
  const ordered = sortTablesByFkOrder(info.tableNames, info.fkRows);
  const existingSet = new Set(info.tableNames);

  const lines: string[] = [
    '-- ====================================================================',
    `-- ملف CREATE TABLE الكامل لمشروع سنوكيتا (مولّد من الهيكل الفعلي للقاعدة)`,
    `-- القاعدة المصدر: ${info.databaseName}`,
    `-- تاريخ التصدير: ${new Date().toISOString()}`,
    `-- عدد الجداول: ${ordered.length}`,
    '-- ملاحظة: هذا الملف للقراءة/النسخ فقط — لا يحذف ولا يعدّل أي بيانات قائمة.',
    '-- ====================================================================',
    '',
  ];

  // Phase 1: Create tables with columns, PK, UNIQUE, CHECK (FKs added cleanly in Phase 2 to avoid circular order issues)
  const fkAlters: string[] = [];
  for (const t of ordered) {
    const cols = info.colsByTable.get(t) || [];
    const cons = info.consByTable.get(t) || [];
    const colLines: string[] = [];

    for (const c of cols) {
      let typeSql = c.formatted_type;
      let defSql = c.column_default ? ` DEFAULT ${c.column_default}` : '';
      // Convert nextval(...) integer sequence defaults cleanly to SERIAL/BIGSERIAL comment-preserving form
      if (c.column_default && /nextval\(/i.test(c.column_default)) {
        if (c.udt_name === 'int8') {
          typeSql = 'BIGSERIAL';
          defSql = '';
        } else if (c.udt_name === 'int4') {
          typeSql = 'SERIAL';
          defSql = '';
        }
      }
      const nullSql = c.is_nullable === 'YES' ? '' : ' NOT NULL';
      colLines.push(`  ${quoteIdent(c.column_name)} ${typeSql}${nullSql}${defSql}`);
    }

    for (const con of cons) {
      if (con.contype === 'p' || con.contype === 'u' || con.contype === 'c') {
        colLines.push(`  CONSTRAINT ${quoteIdent(con.conname)} ${con.def}`);
      } else if (con.contype === 'f') {
        fkAlters.push(
          `ALTER TABLE "public".${quoteIdent(t)} ADD CONSTRAINT ${quoteIdent(con.conname)} ${con.def};`,
        );
      }
    }

    lines.push(`CREATE TABLE IF NOT EXISTS "public".${quoteIdent(t)} (`);
    lines.push(colLines.join(',\n'));
    lines.push(`);`);
    lines.push('');
  }

  lines.push('-- ====================================================================');
  lines.push('-- علاقات المفتاح الأجنبي (Foreign Keys)');
  lines.push('-- ====================================================================');
  lines.push(...fkAlters);

  // Append original Supabase-only tables if not present in this PostgreSQL DB (strictly from repo's original schema.sql)
  const missingOriginal: string[] = [];
  if (!existingSet.has('otp_challenges')) {
    missingOriginal.push(
      '',
      '-- جدول otp_challenges الأصلي (من schema.sql / supabase/schema.sql للمشروع الأصلي):',
      `CREATE TABLE IF NOT EXISTS public.otp_challenges (`,
      `  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,`,
      `  account_id BIGINT NULL REFERENCES public.merchant_accounts(id) ON DELETE CASCADE,`,
      `  phone TEXT NOT NULL,`,
      `  code TEXT NOT NULL CONSTRAINT otp_challenges_code_check CHECK (code ~ '^([0-9]{4}|[0-9]{6})$'),`,
      `  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '5 minutes'),`,
      `  is_consumed BOOLEAN NOT NULL DEFAULT FALSE,`,
      `  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `);`,
    );
  }
  if (!existingSet.has('whatsapp_settings')) {
    missingOriginal.push(
      '',
      '-- جدول whatsapp_settings الأصلي (من supabase/schema.sql للمشروع الأصلي):',
      `CREATE TABLE IF NOT EXISTS public.whatsapp_settings (`,
      `  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,`,
      `  store_id BIGINT NULL REFERENCES public.stores(id) ON DELETE CASCADE,`,
      `  provider TEXT NOT NULL DEFAULT 'cloud_api' CHECK (provider IN ('cloud_api', 'ultramsg')),`,
      `  phone_number_id TEXT NOT NULL DEFAULT '',`,
      `  verify_token TEXT NOT NULL DEFAULT '',`,
      `  access_token_encrypted TEXT NOT NULL DEFAULT '',`,
      `  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
      `);`,
    );
  }
  if (missingOriginal.length > 0) {
    lines.push('');
    lines.push('-- ====================================================================');
    lines.push('-- جداول إضافية من ملف schema.sql الأصلي (موجودة في Supabase وغير منشأة هنا):');
    lines.push('-- ====================================================================');
    lines.push(...missingOriginal);
  }

  return {
    filename: `${info.databaseName}_create_tables.sql.txt`,
    content: lines.join('\n'),
  };
}

export async function buildDataInsertsSqlText(): Promise<{
  filename: string;
  content: string;
}> {
  const info = await introspectAllTablesForExport();
  const ordered = sortTablesByFkOrder(info.tableNames, info.fkRows);

  const lines: string[] = [
    '-- ====================================================================',
    `-- ملف INSERT للبيانات الحقيقية الكاملة لمشروع سنوكيتا`,
    `-- القاعدة المصدر: ${info.databaseName}`,
    `-- تاريخ التصدير: ${new Date().toISOString()}`,
    '-- ملاحظة أمنية: تم حجب القيم الحساسة (password_hash / tokens / secrets) كـ ***REDACTED***.',
    '-- لا يتم حذف أو تعديل أي سجل في القاعدة أثناء التصدير.',
    '-- ====================================================================',
    '',
  ];

  let totalExportedRows = 0;

  for (const t of ordered) {
    const cols = info.colsByTable.get(t) || [];
    if (cols.length === 0) continue;
    const colListSql = cols.map((c) => quoteIdent(c.column_name)).join(', ');
    const orderBy = cols.some((c) => c.column_name === 'id') ? ' ORDER BY "id" ASC' : '';

    try {
      const dataRes = await safeReadQuery<Record<string, unknown>>(
        `SELECT ${colListSql} FROM "public".${quoteIdent(t)}${orderBy}`,
      );
      if (dataRes.rows.length === 0) {
        lines.push(`-- جدول ${t}: فارغ (0 صف)`);
        continue;
      }
      totalExportedRows += dataRes.rows.length;
      lines.push('');
      lines.push(`-- === ${t} (${dataRes.rows.length} صف) ===`);
      for (const row of dataRes.rows) {
        const vals = cols.map((c) => sqlLiteral(row[c.column_name], c.column_name, c.udt_name));
        lines.push(
          `INSERT INTO "public".${quoteIdent(t)} (${colListSql}) VALUES (${vals.join(', ')}) ON CONFLICT DO NOTHING;`,
        );
      }
    } catch (err) {
      lines.push(
        `-- تعذر تصدير بيانات جدول ${t}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Safely include read-only count/note for Supabase otp_challenges if configured
  const supaUrl = String(process.env['SUPABASE_URL'] || process.env['VITE_SUPABASE_URL'] || '').trim();
  const supaKey = String(
    process.env['SUPABASE_SERVICE_ROLE_KEY'] ||
      process.env['SUPABASE_ANON_KEY'] ||
      process.env['VITE_SUPABASE_ANON_KEY'] ||
      '',
  ).trim();
  if (supaUrl && supaKey) {
    try {
      const r = await fetch(`${supaUrl.replace(/\/+$/, '')}/rest/v1/otp_challenges?select=id,account_id,phone,expires_at,is_consumed,created_at&order=id.asc`, {
        headers: {
          apikey: supaKey,
          Authorization: `Bearer ${supaKey}`,
        },
      });
      if (r.ok) {
        const rows = (await r.json()) as Array<Record<string, unknown>>;
        lines.push('');
        lines.push(`-- === Supabase: public.otp_challenges (${rows.length} صف — تم حجب code للأمان) ===`);
        for (const row of rows) {
          lines.push(
            `INSERT INTO "public"."otp_challenges" ("id", "account_id", "phone", "code", "expires_at", "is_consumed", "created_at") VALUES (${sqlLiteral(
              row.id,
              'id',
              'int8',
            )}, ${sqlLiteral(row.account_id, 'account_id', 'int8')}, ${sqlLiteral(
              row.phone,
              'phone',
              'text',
            )}, '***REDACTED***', ${sqlLiteral(row.expires_at, 'expires_at', 'timestamptz')}, ${sqlLiteral(
              row.is_consumed,
              'is_consumed',
              'bool',
            )}, ${sqlLiteral(row.created_at, 'created_at', 'timestamptz')}) ON CONFLICT DO NOTHING;`,
          );
        }
      }
    } catch {
      // ignore if Supabase REST unreachable
    }
  }

  lines.push('');
  lines.push(`-- إجمالي الصفوف المصدّرة من PostgreSQL: ${totalExportedRows}`);

  return {
    filename: `${info.databaseName}_data_inserts.sql.txt`,
    content: lines.join('\n'),
  };
}

export async function buildFullDatabaseDumpSqlText(): Promise<{
  filename: string;
  content: string;
}> {
  const schemaReport = await buildDatabaseSchemaReportText();
  const createSql = await buildCreateTablesSqlText();
  const insertsSql = await buildDataInsertsSqlText();

  const dbPrefix = createSql.filename.replace('_create_tables.sql.txt', '');
  const content = [
    '/*\n' + schemaReport.content + '\n*/\n',
    '\n\n-- ###################### CREATE TABLES & RELATIONS ######################\n\n',
    createSql.content,
    '\n\n-- ###################### DATA INSERTS ######################\n\n',
    insertsSql.content,
  ].join('');

  return {
    filename: `${dbPrefix}_full_database_dump.sql.txt`,
    content,
  };
}

export interface ProjectFileEntry {
  relPath: string;
  folder: string;
  name: string;
  bytes: number;
  ext: string;
}

const ZIP_EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dev-dist',
  '.aistudio',
  '.ssh',
  '.secrets',
  'secrets',
  'credentials',
  'certificates',
  'certs',
  'backups',
]);

function isExcludedSecretFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower === '.env.example') return false;
  if (lower === '.env' || lower.startsWith('.env.')) return true;
  if (['.npmrc', '.pypirc', '.netrc', 'id_rsa', 'id_ed25519', 'credentials.json', 'secrets.json', 'token.json', 'service-account.json'].includes(lower)) return true;
  if (/^(firebase-adminsdk|client_secret|oauth-token).*\.json$/i.test(lower)) return true;
  if (/\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|mobileprovision|gpg|asc|sqlite|sqlite3|db|dump|bak|backup)$/i.test(lower)) return true;
  return false;
}

export function listAllProjectFiles(): {
  rootName: string;
  totalFiles: number;
  totalBytes: number;
  excludedDirs: string[];
  files: ProjectFileEntry[];
} {
  const root = path.resolve(process.cwd());
  const files: ProjectFileEntry[] = [];
  let totalBytes = 0;

  const walk = (dir: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.resolve(dir, entry.name);
      if (!fullPath.startsWith(root + path.sep)) continue;

      if (entry.isDirectory()) {
        if (ZIP_EXCLUDED_DIRS.has(entry.name)) continue;
        walk(fullPath);
        continue;
      }

      if (!entry.isFile()) continue;
      if (isExcludedSecretFile(entry.name)) continue;

      try {
        const stat = fs.statSync(fullPath);
        const relPath = path.relative(root, fullPath).split(path.sep).join('/');
        const folder = path.posix.dirname(relPath);
        const ext = path.posix.extname(entry.name).toLowerCase() || '(no ext)';
        files.push({
          relPath,
          folder: folder === '.' ? '/' : folder,
          name: entry.name,
          bytes: stat.size,
          ext,
        });
        totalBytes += stat.size;
      } catch {
        // skip unreadable file safely
      }
    }
  };

  walk(root);

  return {
    rootName: path.basename(root),
    totalFiles: files.length,
    totalBytes,
    excludedDirs: Array.from(ZIP_EXCLUDED_DIRS),
    files,
  };
}

export async function streamFullProjectZip(
  output: NodeJS.WritableStream,
  options?: { includeDbDump?: boolean },
): Promise<{ filesCount: number; includedDbDump: boolean }> {
  const root = path.resolve(process.cwd());
  const { files } = listAllProjectFiles();
  const includeDbDump = options?.includeDbDump !== false;

  // Build DB dump before finalizing stream so errors never corrupt ZIP headers
  let dbDump: { filename: string; content: string } | null = null;
  if (includeDbDump) {
    try {
      dbDump = await buildFullDatabaseDumpSqlText();
    } catch {
      dbDump = null;
    }
  }

  const archive = new ZipArchive({ zlib: { level: 6 } });

  const done = new Promise<{ filesCount: number; includedDbDump: boolean }>((resolve, reject) => {
    archive.on('error', reject);
    output.on('error', reject);
    output.on('close', () => {
      resolve({ filesCount: files.length, includedDbDump: Boolean(dbDump) });
    });
    output.on('finish', () => {
      resolve({ filesCount: files.length, includedDbDump: Boolean(dbDump) });
    });
  });

  archive.pipe(output);

  for (const f of files) {
    const absPath = path.resolve(root, f.relPath);
    if (!absPath.startsWith(root + path.sep) || !fs.existsSync(absPath)) continue;
    archive.file(absPath, { name: `snookita-project/${f.relPath}` });
  }

  if (dbDump) {
    const safeSqlName = dbDump.filename.replace(/\.txt$/i, '');
    archive.append(dbDump.content, {
      name: `snookita-project/database_export/${safeSqlName}`,
    });
  }

  const readmeText = [
    'Snookita Media — Full Project Backup',
    `Exported at: ${new Date().toISOString()}`,
    `Total source/asset files: ${files.length}`,
    `Database dump included: ${dbDump ? 'Yes (database_export/, secrets redacted)' : 'No'}`,
    '',
    'Excluded for safety/size:',
    '- node_modules, .git, dist, dev-dist, .aistudio, backups',
    '- .env secrets (.env.example is included)',
    '',
    'How to run locally:',
    '1. Copy .env.example to .env and fill your own keys/DATABASE_URL.',
    '2. Run: npm install',
    '3. Run: npm run dev',
  ].join('\n');
  archive.append(readmeText, { name: 'snookita-project/BACKUP_INFO.txt' });

  await archive.finalize();
  return done;
}

