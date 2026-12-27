import { pool } from '../db/index.ts';

export interface TableColumnInfo {
  name: string;
  dataType: string;
  udtName: string;
  normalizedType: string;
  nullable: boolean;
  defaultValue: string | null;
  isPrimaryKey: boolean;
  foreignKey: {
    targetTable: string;
    targetColumn: string;
    constraintName: string;
  } | null;
}

export interface TableSampleRecord {
  label: string;
  data: Record<string, unknown>;
}

export interface TableAuditFindings {
  missingColumns: string[];
  duplicateColumnGroups: Array<{
    groupLabel: string;
    columns: string[];
  }>;
  unlinkedForeignColumns: string[];
}

export interface DatabaseTableReportItem {
  tableName: string;
  isRequested: boolean;
  rowCount: number;
  countError: string | null;
  columns: TableColumnInfo[];
  primaryKeys: string[];
  foreignKeys: Array<{
    column: string;
    targetTable: string;
    targetColumn: string;
    constraintName: string;
  }>;
  findings: TableAuditFindings;
  latestSample: TableSampleRecord | null;
  notableSamples: TableSampleRecord[];
  sampleError: string | null;
}

export interface RequestedTableStatus {
  tableName: string;
  exists: boolean;
  rowCount: number | null;
  note: string;
}

export interface DatabaseTablesReport {
  checkedAt: string;
  readOnly: true;
  databaseName: string;
  schemaName: string;
  totalTables: number;
  totalRows: number;
  tablesWithMissingColumns: number;
  tablesWithDuplicateColumns: number;
  tablesWithUnlinkedColumns: number;
  requestedTables: RequestedTableStatus[];
  tables: DatabaseTableReportItem[];
}

const REQUESTED_TABLES: string[] = [
  'admins',
  'merchants',
  'merchant_accounts',
  'stores',
  'categories',
  'products',
  'customers',
  'orders',
  'order_items',
];

const EXPECTED_COLUMNS_BY_TABLE: Record<string, string[]> = {
  merchant_accounts: [
    'id',
    'phone',
    'name',
    'role',
    'approval_status',
    'store_id',
    'created_at',
  ],
  stores: [
    'id',
    'store_code',
    'name',
    'store_type',
    'status',
    'owner_phone',
    'whatsapp',
    'created_at',
  ],
  categories: ['id', 'store_id', 'name', 'sort_order', 'is_active', 'created_at'],
  products: [
    'id',
    'store_id',
    'category_id',
    'name',
    'price',
    'unit',
    'is_active',
    'created_at',
  ],
  customers: ['id', 'store_id', 'name', 'phone', 'address', 'created_at'],
  orders: [
    'id',
    'order_number',
    'store_id',
    'customer_id',
    'status',
    'total',
    'client_request_id',
    'created_at',
  ],
  order_items: [
    'id',
    'order_id',
    'product_id',
    'product_name',
    'quantity',
    'unit_price',
  ],
};

const OVERLAPPING_GROUPS: Array<{ groupLabel: string; candidates: string[] }> = [
  { groupLabel: 'حالة التاجر/السجل', candidates: ['status', 'approval_status', 'account_status'] },
  { groupLabel: 'حالة التفعيل', candidates: ['is_active', 'active', 'enabled'] },
  { groupLabel: 'رقم الهاتف/واتساب', candidates: ['phone', 'phone_number', 'owner_phone', 'whatsapp'] },
  { groupLabel: 'الإجمالي المالي', candidates: ['total', 'total_amount', 'grand_total'] },
  { groupLabel: 'القسم (نص + معرف)', candidates: ['category', 'category_name', 'category_id'] },
  { groupLabel: 'الوحدة (نص + معرف)', candidates: ['unit', 'unit_name', 'unit_id'] },
  { groupLabel: 'البريد الإلكتروني', candidates: ['email', 'owner_email'] },
  { groupLabel: 'الاسم الكامل', candidates: ['name', 'full_name', 'merchant_name'] },
  { groupLabel: 'الملاحظات/السبب', candidates: ['notes', 'note', 'cancel_request_note', 'rejection_reason'] },
  { groupLabel: 'معرف المتجر/الطلب الخارجي', candidates: ['client_request_id', 'idempotency_key'] },
];

const NON_FK_ID_COLUMNS = new Set([
  'id',
  'client_request_id',
  'external_id',
  'message_id',
  'provider_id',
  'chat_id',
  'wa_id',
  'webhook_id',
  'session_id',
  'payment_ref_id',
  'firebase_uid',
  'phone_number_id',
  'waba_id',
  'page_id',
  'instagram_id',
  'ig_user_id',
  'target_id',
  'actor_id',
  'notify_telegram_chat_id',
  'phone_number_or_page_id',
]);

const SENSITIVE_KEY_PATTERN =
  /(password|pass_hash|secret|token|api_key|private_key|otp|code_hash|salt|cipher|encrypted|credential|phone|email|address|username|external.?id|customer.?name|owner.?name|recipient.?name|full.?name|actor.?identifier|chat.?id|webhook.?id|firebase.?uid|waba.?id|page.?id|instagram.?id|ig.?user.?id)/i;

function quoteIdent(ident: string): string {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

function normalizeColumnType(dataType: string, udtName: string): string {
  const dt = String(dataType || '').toLowerCase();
  const udt = String(udtName || '').toLowerCase();
  if (udt === 'int8' || dt === 'bigint') return 'bigint';
  if (udt === 'int4' || dt === 'integer') return 'integer';
  if (udt === 'int2' || dt === 'smallint') return 'smallint';
  if (udt === 'bool' || dt === 'boolean') return 'boolean';
  if (dt.includes('timestamp')) return 'timestamp';
  if (dt === 'date') return 'date';
  if (dt === 'numeric' || dt === 'decimal' || udt === 'numeric') return 'numeric';
  if (dt === 'double precision' || udt === 'float8' || dt === 'real' || udt === 'float4') {
    return 'float';
  }
  if (udt === 'jsonb' || dt === 'jsonb') return 'jsonb';
  if (udt === 'json' || dt === 'json') return 'json';
  if (udt === 'uuid' || dt === 'uuid') return 'uuid';
  if (dt.includes('character varying') || dt === 'text' || dt === 'character' || udt === 'text' || udt === 'varchar') {
    return 'text';
  }
  if (dt === 'ARRAY' || udt.startsWith('_')) return 'array';
  return dt || udt || 'unknown';
}

function sanitizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = value === null || value === undefined || value === '' ? null : '***محمي***';
      continue;
    }
    if (value instanceof Date) {
      clean[key] = value.toISOString();
      continue;
    }
    if (typeof value === 'string' && value.length > 260) {
      clean[key] = `${value.slice(0, 260)}…`;
      continue;
    }
    if (value && typeof value === 'object') {
      try {
        const serialized = JSON.stringify(value);
        clean[key] = serialized.length > 320 ? `${serialized.slice(0, 320)}…` : value;
      } catch {
        clean[key] = String(value);
      }
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

async function safeReadQuery<T extends Record<string, unknown>>(sql: string): Promise<{ rows: T[] }> {
  try {
    return await pool.query<T>(sql);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const code = (err as { code?: string })?.code || '';
    if (/EPIPE|ECONNRESET|Connection terminated|57P01/i.test(`${code} ${msg}`)) {
      return await pool.query<T>(sql);
    }
    throw err;
  }
}

/**
 * Strictly READ-ONLY database schema & row report.
 * Executes SELECT queries ONLY — never creates, modifies, or deletes any table or row.
 */
export async function runDatabaseTablesReport(): Promise<DatabaseTablesReport> {
  const metaRes = await safeReadQuery<{ db_name: string; schema_name: string }>(
    `SELECT current_database() AS db_name, current_schema() AS schema_name`,
  );
  const databaseName = metaRes.rows[0]?.db_name || 'unknown';
  const schemaName = 'public';

  const tablesRes = await safeReadQuery<{ table_name: string }>(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name ASC`,
  );
  const allTableNames = tablesRes.rows.map((r) => r.table_name);

  const colsRes = await safeReadQuery<{
    table_name: string;
    column_name: string;
    data_type: string;
    udt_name: string;
    is_nullable: string;
    column_default: string | null;
    ordinal_position: number;
  }>(
    `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default, ordinal_position
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name ASC, ordinal_position ASC`,
  );

    const pkRes = await safeReadQuery<{
      table_name: string;
      column_name: string;
    }>(
      `SELECT
         c.relname AS table_name,
         a.attname AS column_name
       FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       JOIN unnest(con.conkey) AS cols(attnum) ON true
       JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = cols.attnum
       WHERE n.nspname = 'public' AND con.contype = 'p'`,
    );

    const fkRes = await safeReadQuery<{
      table_name: string;
      column_name: string;
      target_table: string;
      target_column: string;
      constraint_name: string;
    }>(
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

    const pkByTable = new Map<string, Set<string>>();
    for (const row of pkRes.rows) {
      if (!pkByTable.has(row.table_name)) pkByTable.set(row.table_name, new Set());
      pkByTable.get(row.table_name)!.add(row.column_name);
    }

    const fkByTableCol = new Map<
      string,
      { targetTable: string; targetColumn: string; constraintName: string }
    >();
    const fksByTable = new Map<
      string,
      Array<{ column: string; targetTable: string; targetColumn: string; constraintName: string }>
    >();
    for (const row of fkRes.rows) {
      const ref = {
        targetTable: row.target_table,
        targetColumn: row.target_column,
        constraintName: row.constraint_name,
      };
      fkByTableCol.set(`${row.table_name}.${row.column_name}`, ref);
      if (!fksByTable.has(row.table_name)) fksByTable.set(row.table_name, []);
      fksByTable.get(row.table_name)!.push({ column: row.column_name, ...ref });
    }

    const rawColsByTable = new Map<string, typeof colsRes.rows>();
    for (const col of colsRes.rows) {
      if (!rawColsByTable.has(col.table_name)) rawColsByTable.set(col.table_name, []);
      rawColsByTable.get(col.table_name)!.push(col);
    }

    const requestedSet = new Set(REQUESTED_TABLES);
    const tableReports: DatabaseTableReportItem[] = [];
    const existingSet = new Set(allTableNames);

    // Order requested existing tables first, then all remaining tables alphabetically
    const orderedNames = [
      ...REQUESTED_TABLES.filter((t) => existingSet.has(t)),
      ...allTableNames.filter((t) => !requestedSet.has(t)),
    ];

    let totalRows = 0;
    let tablesWithMissingColumns = 0;
    let tablesWithDuplicateColumns = 0;
    let tablesWithUnlinkedColumns = 0;

    for (const tableName of orderedNames) {
      const pkSet = pkByTable.get(tableName) || new Set<string>();
      const rawCols = rawColsByTable.get(tableName) || [];
      const columns: TableColumnInfo[] = rawCols.map((c) => ({
        name: c.column_name,
        dataType: c.data_type,
        udtName: c.udt_name,
        normalizedType: normalizeColumnType(c.data_type, c.udt_name),
        nullable: c.is_nullable === 'YES',
        defaultValue: c.column_default,
        isPrimaryKey: pkSet.has(c.column_name),
        foreignKey: fkByTableCol.get(`${tableName}.${c.column_name}`) || null,
      }));
      const colNames = new Set(columns.map((c) => c.name));

      // Audit findings (read-only analysis)
      const expectedCols = EXPECTED_COLUMNS_BY_TABLE[tableName] || [];
      const missingColumns = expectedCols.filter((c) => !colNames.has(c));

      const duplicateColumnGroups: Array<{ groupLabel: string; columns: string[] }> = [];
      for (const grp of OVERLAPPING_GROUPS) {
        const matched = grp.candidates.filter((c) => colNames.has(c));
        if (matched.length >= 2) {
          duplicateColumnGroups.push({ groupLabel: grp.groupLabel, columns: matched });
        }
      }

      const unlinkedForeignColumns = columns
        .filter((c) => {
          if (c.isPrimaryKey || c.foreignKey) return false;
          if (!c.name.endsWith('_id')) return false;
          if (NON_FK_ID_COLUMNS.has(c.name)) return false;
          return true;
        })
        .map((c) => c.name);

      if (missingColumns.length > 0) tablesWithMissingColumns += 1;
      if (duplicateColumnGroups.length > 0) tablesWithDuplicateColumns += 1;
      if (unlinkedForeignColumns.length > 0) tablesWithUnlinkedColumns += 1;

      const qt = `${quoteIdent('public')}.${quoteIdent(tableName)}`;

      // Exact row count
      let rowCount = 0;
      let countError: string | null = null;
      try {
        const cntRes = await safeReadQuery<{ cnt: number }>(`SELECT COUNT(*)::int AS cnt FROM ${qt}`);
        rowCount = Number(cntRes.rows[0]?.cnt || 0);
        totalRows += rowCount;
      } catch (err) {
        countError = err instanceof Error ? err.message : String(err);
      }

      // Sample latest row + notable requested records
      let latestSample: TableSampleRecord | null = null;
      const notableSamples: TableSampleRecord[] = [];
      let sampleError: string | null = null;

      if (rowCount > 0 && !countError) {
        try {
          const orderExpr = colNames.has('id')
            ? `${quoteIdent('id')} DESC`
            : colNames.has('created_at')
              ? `${quoteIdent('created_at')} DESC`
              : colNames.has('updated_at')
                ? `${quoteIdent('updated_at')} DESC`
                : null;
          const sampleSql = orderExpr
            ? `SELECT * FROM ${qt} ORDER BY ${orderExpr} LIMIT 1`
            : `SELECT * FROM ${qt} LIMIT 1`;
          const sRes = await safeReadQuery<Record<string, unknown>>(sampleSql);
          if (sRes.rows[0]) {
            latestSample = {
              label: orderExpr ? 'آخر سجل' : 'مثال سجل',
              data: sanitizeRow(sRes.rows[0]),
            };
          }

          // Targeted examples requested by the user (only SELECT)
          if (tableName === 'orders' && colNames.has('order_number')) {
            const wsRes = await safeReadQuery<Record<string, unknown>>(
              `SELECT * FROM ${qt} WHERE order_number = 'WS-1001' LIMIT 1`,
            );
            if (wsRes.rows[0]) {
              notableSamples.push({ label: 'طلب WS-1001', data: sanitizeRow(wsRes.rows[0]) });
            }
          }

          if (tableName === 'merchant_accounts' || tableName === 'merchants') {
            if (colNames.has('id')) {
              const id9Res = await safeReadQuery<Record<string, unknown>>(
                `SELECT * FROM ${qt} WHERE id = 9 LIMIT 1`,
              );
              if (id9Res.rows[0]) {
                notableSamples.push({ label: 'سجل #9', data: sanitizeRow(id9Res.rows[0]) });
              }
            }
          }

          if (tableName === 'stores' && colNames.has('store_code')) {
            const stRes = await safeReadQuery<Record<string, unknown>>(
              `SELECT * FROM ${qt} WHERE store_code IN ('STR-001', 'STR-002') ORDER BY store_code ASC`,
            );
            for (const row of stRes.rows) {
              notableSamples.push({
                label: `متجر ${String(row.store_code || '')}`,
                data: sanitizeRow(row),
              });
            }
          }
        } catch (err) {
          sampleError = err instanceof Error ? err.message : String(err);
        }
      }

      tableReports.push({
        tableName,
        isRequested: requestedSet.has(tableName),
        rowCount,
        countError,
        columns,
        primaryKeys: Array.from(pkSet),
        foreignKeys: fksByTable.get(tableName) || [],
        findings: {
          missingColumns,
          duplicateColumnGroups,
          unlinkedForeignColumns,
        },
        latestSample,
        notableSamples,
        sampleError,
      });
    }

    const rowMap = new Map(tableReports.map((t) => [t.tableName, t.rowCount]));
    const requestedTables: RequestedTableStatus[] = REQUESTED_TABLES.map((name) => {
      const exists = existingSet.has(name);
      let note = exists ? 'موجود في القاعدة' : 'غير موجود في القاعدة';
      if (!exists && name === 'admins') {
        note = existingSet.has('merchant_accounts')
          ? 'غير موجود كجدول مستقل — الأدمن داخل merchant_accounts بدور super_admin'
          : 'غير موجود كجدول مستقل';
      }
      if (!exists && name === 'merchants') {
        note = existingSet.has('merchant_accounts')
          ? 'غير موجود كجدول مستقل — موحّد بالكامل في merchant_accounts'
          : 'غير موجود كجدول مستقل';
      }
      return {
        tableName: name,
        exists,
        rowCount: exists ? (rowMap.get(name) ?? 0) : null,
        note,
      };
    });

    return {
      checkedAt: new Date().toISOString(),
      readOnly: true,
      databaseName,
      schemaName,
      totalTables: tableReports.length,
      totalRows,
      tablesWithMissingColumns,
      tablesWithDuplicateColumns,
      tablesWithUnlinkedColumns,
      requestedTables,
      tables: tableReports,
    };
}
