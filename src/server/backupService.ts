import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { and, desc, eq, gte } from 'drizzle-orm';
import { db, pool } from '../db/index.ts';
import { backupLogs } from '../db/schema.ts';
import { decryptToken, encryptToken } from './crypto.ts';

export const BACKUPS_DIR = path.resolve(process.cwd(), 'backups');

function quoteIdentifier(value: string): string {
  return `"${String(value).replace(/"/g, '""')}"`;
}

export async function runDatabaseBackup(trigger: 'scheduled_02am' | 'manual') {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(BACKUPS_DIR, 0o700);

  const client = await pool.connect();
  let transactionOpen = false;
  try {
    // One repeatable-read snapshot prevents different tables being backed up at different moments.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;

    const tableResult = await client.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name ASC`,
    );

    const tables: Record<string, unknown[]> = {};
    let recordsCount = 0;
    for (const row of tableResult.rows) {
      const tableName = row.table_name;
      const result = await client.query(
        `SELECT * FROM public.${quoteIdentifier(tableName)}`,
      );
      tables[tableName] = result.rows;
      recordsCount += result.rows.length;
    }

    // Capture structural metadata alongside row data. This still is not a full
    // pg_dump (roles, extensions, large objects and external schemas are excluded),
    // but it makes the snapshot auditable and supports a future staged restore.
    const [columnsResult, constraintsResult, indexesResult, sequencesResult] = await Promise.all([
      client.query(
        `SELECT table_name, column_name, ordinal_position, column_default, is_nullable,
                data_type, udt_name, character_maximum_length, numeric_precision, numeric_scale
         FROM information_schema.columns
         WHERE table_schema = 'public'
         ORDER BY table_name, ordinal_position`,
      ),
      client.query(
        `SELECT tc.table_name, tc.constraint_name, tc.constraint_type,
                kcu.column_name, ccu.table_name AS foreign_table_name,
                ccu.column_name AS foreign_column_name
         FROM information_schema.table_constraints tc
         LEFT JOIN information_schema.key_column_usage kcu
           ON tc.constraint_catalog = kcu.constraint_catalog
          AND tc.constraint_schema = kcu.constraint_schema
          AND tc.constraint_name = kcu.constraint_name
          AND tc.table_name = kcu.table_name
         LEFT JOIN information_schema.constraint_column_usage ccu
           ON tc.constraint_catalog = ccu.constraint_catalog
          AND tc.constraint_schema = ccu.constraint_schema
          AND tc.constraint_name = ccu.constraint_name
         WHERE tc.table_schema = 'public'
         ORDER BY tc.table_name, tc.constraint_name, kcu.ordinal_position`,
      ),
      client.query(
        `SELECT tablename, indexname, indexdef
         FROM pg_indexes WHERE schemaname = 'public'
         ORDER BY tablename, indexname`,
      ),
      client.query(
        `SELECT schemaname, sequencename, data_type, start_value, min_value,
                max_value, increment_by, cycle, cache_size, last_value
         FROM pg_sequences WHERE schemaname = 'public'
         ORDER BY sequencename`,
      ),
    ]);

    const payload = {
      format: 'snookita-postgres-json-backup-v3',
      createdAt: new Date().toISOString(),
      trigger,
      databaseName: String((await client.query('SELECT current_database() AS name')).rows[0]?.name || ''),
      schemaName: 'public',
      tablesCount: tableResult.rows.length,
      recordsCount,
      tables,
      schema: {
        columns: columnsResult.rows,
        constraints: constraintsResult.rows,
        indexes: indexesResult.rows,
        sequences: sequencesResult.rows,
      },
    };

    // Encrypt the complete snapshot before it touches disk; TOKEN_ENCRYPTION_KEY is mandatory.
    const encryptedPayload = encryptToken(JSON.stringify(payload));
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `suhail-backup-${trigger}-${stamp}.json.enc`;
    const targetPath = path.resolve(BACKUPS_DIR, fileName);
    const tempPath = `${targetPath}.tmp`;
    if (!targetPath.startsWith(BACKUPS_DIR + path.sep)) {
      throw new Error('مسار النسخة الاحتياطية غير صالح');
    }

    fs.writeFileSync(tempPath, encryptedPayload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(tempPath, targetPath);

    await client.query('COMMIT');
    transactionOpen = false;

    const [logRow] = await db
      .insert(backupLogs)
      .values({
        fileName,
        trigger,
        status: 'completed',
        tablesCount: payload.tablesCount,
        recordsCount: payload.recordsCount,
      })
      .returning();

    return logRow;
  } catch (err) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}


export function verifyDatabaseBackup(fileName: string): {
  fileName: string;
  createdAt: string;
  tablesCount: number;
  recordsCount: number;
  tableRows: Record<string, number>;
  schemaMetadata: { columns: number; constraints: number; indexes: number; sequences: number } | null;
} {
  const safeName = path.basename(String(fileName || ''));
  if (!/^suhail-backup-(scheduled_02am|manual)-[0-9TZ-]+\.json\.enc$/.test(safeName)) {
    throw new Error('اسم ملف النسخة الاحتياطية غير صالح');
  }
  const filePath = path.resolve(BACKUPS_DIR, safeName);
  if (!filePath.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(filePath)) {
    throw new Error('ملف النسخة الاحتياطية غير موجود');
  }
  const encrypted = fs.readFileSync(filePath, 'utf8');
  const plain = decryptToken(encrypted);
  if (!plain) throw new Error('تعذر فك تشفير النسخة؛ تحقق من TOKEN_ENCRYPTION_KEY');

  const payload = JSON.parse(plain) as {
    format?: string;
    createdAt?: string;
    trigger?: string;
    databaseName?: string;
    tables?: Record<string, unknown[]>;
    tablesCount?: number;
    recordsCount?: number;
    schema?: {
      columns?: unknown[];
      constraints?: unknown[];
      indexes?: unknown[];
      sequences?: unknown[];
    };
  };
  if (!['snookita-postgres-json-backup-v2', 'snookita-postgres-json-backup-v3'].includes(String(payload.format)) || !payload.tables || typeof payload.tables !== 'object') {
    throw new Error('صيغة النسخة الاحتياطية غير معروفة أو الملف غير مكتمل');
  }
  // Validate the decrypted document's structure before reporting it as usable.
  // A matching row count alone is insufficient: malformed table names or row
  // values could otherwise make a corrupt snapshot appear healthy.
  const tableEntries = Object.entries(payload.tables);
  for (const [tableName, rows] of tableEntries) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
      throw new Error('تحتوي النسخة على اسم جدول غير صالح');
    }
    if (!Array.isArray(rows) || rows.some((row) => row === null || typeof row !== 'object' || Array.isArray(row))) {
      throw new Error(`بيانات الجدول ${tableName} غير مكتملة أو غير صالحة`);
    }
  }
  if (!payload.createdAt || !Number.isFinite(Date.parse(payload.createdAt))) {
    throw new Error('تاريخ إنشاء النسخة غير صالح');
  }
  if (!['scheduled_02am', 'manual'].includes(String(payload.trigger))) {
    throw new Error('مصدر إنشاء النسخة الاحتياطية غير صالح');
  }
  if (typeof payload.databaseName !== 'string' || !payload.databaseName.trim()) {
    throw new Error('اسم قاعدة البيانات غير موجود في بيانات النسخة');
  }
  // v3 snapshots promise schema metadata; do not report them as verified if
  // any metadata collection is missing or malformed. v2 remains readable.
  if (payload.format === 'snookita-postgres-json-backup-v3') {
    const schema = payload.schema;
    const collections = schema && [schema.columns, schema.constraints, schema.indexes, schema.sequences];
    if (!collections || collections.some((items) => !Array.isArray(items))) {
      throw new Error('بيانات مخطط قاعدة البيانات في النسخة غير مكتملة');
    }
    if (collections.some((items) => (items as unknown[]).some(
      (item) => item === null || typeof item !== 'object' || Array.isArray(item),
    ))) {
      throw new Error('تحتوي بيانات مخطط قاعدة البيانات على عناصر غير صالحة');
    }

    // A v3 snapshot must describe every table and every row using the same
    // column set. Counts alone cannot detect a structurally inconsistent dump.
    const columnRows = schema!.columns as Array<{ table_name?: unknown; column_name?: unknown }>;
    const columnsByTable = new Map<string, Set<string>>();
    for (const column of columnRows) {
      if (typeof column.table_name !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(column.table_name)
        || typeof column.column_name !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(column.column_name)) {
        throw new Error('تحتوي بيانات أعمدة المخطط على أسماء غير صالحة');
      }
      const names = columnsByTable.get(column.table_name) || new Set<string>();
      if (names.has(column.column_name)) throw new Error('تحتوي بيانات المخطط على عمود مكرر');
      names.add(column.column_name);
      columnsByTable.set(column.table_name, names);
    }
    if (columnsByTable.size !== tableEntries.length
      || tableEntries.some(([tableName]) => !columnsByTable.has(tableName))) {
      throw new Error('الجداول المحفوظة لا تتطابق مع جداول بيانات المخطط');
    }
    for (const [tableName, rows] of tableEntries) {
      const expected = columnsByTable.get(tableName)!;
      for (const row of rows as Record<string, unknown>[]) {
        const actual = Object.keys(row);
        if (actual.length !== expected.size || actual.some((key) => !expected.has(key))) {
          throw new Error(`أعمدة سجلات الجدول ${tableName} لا تطابق المخطط المحفوظ`);
        }
      }
    }
  }
  const tableRows = Object.fromEntries(
    tableEntries.map(([tableName, rows]) => [tableName, rows.length]),
  );
  const tablesCount = Object.keys(tableRows).length;
  const recordsCount = Object.values(tableRows).reduce((sum, count) => sum + count, 0);
  if (payload.tablesCount !== tablesCount || payload.recordsCount !== recordsCount) {
    throw new Error('فشل التحقق من أعداد الجداول والسجلات في النسخة');
  }
  return {
    fileName: safeName,
    createdAt: String(payload.createdAt || ''),
    tablesCount,
    recordsCount,
    tableRows,
    schemaMetadata: payload.schema ? {
      columns: payload.schema.columns?.length || 0,
      constraints: payload.schema.constraints?.length || 0,
      indexes: payload.schema.indexes?.length || 0,
      sequences: payload.schema.sequences?.length || 0,
    } : null,
  };
}

let lastAutoBackupDate = '';
let backupCheckRunning = false;

export function startDailyBackupScheduler(): void {
  // A database advisory lock prevents duplicate scheduled backups across server replicas.
  setInterval(async () => {
    if (backupCheckRunning) return;
    backupCheckRunning = true;
    let lockClient: PoolClient | null = null;
    let lockAcquired = false;
    try {
      const now = new Date();
      const todayKey = now.toISOString().slice(0, 10);
      const todayStartUtc = new Date(`${todayKey}T00:00:00.000Z`);
      // Catch up after a restart or a delayed timer instead of requiring the
      // process to wake during one exact minute at 02:00 UTC.
      if (now.getUTCHours() < 2 || lastAutoBackupDate === todayKey) return;

      lockClient = await pool.connect();
      const lockResult = await lockClient.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [741852963],
      );
      lockAcquired = Boolean(lockResult.rows[0]?.locked);
      if (!lockAcquired) return;

      // The advisory lock only prevents simultaneous runs. A persistent log
      // check is also required because each server replica has its own memory.
      const existingToday = await db
        .select({ id: backupLogs.id })
        .from(backupLogs)
        .where(and(
          eq(backupLogs.trigger, 'scheduled_02am'),
          eq(backupLogs.status, 'completed'),
          gte(backupLogs.createdAt, todayStartUtc),
        ))
        .limit(1);
      if (existingToday.length > 0) {
        lastAutoBackupDate = todayKey;
        return;
      }

      await runDatabaseBackup('scheduled_02am');
      lastAutoBackupDate = todayKey;
    } catch (err) {
      console.error('Scheduled 02:00 AM backup failed:', err);
    } finally {
      if (lockClient && lockAcquired) {
        await lockClient.query('SELECT pg_advisory_unlock($1)', [741852963]).catch(() => undefined);
      }
      lockClient?.release();
      backupCheckRunning = false;
    }
  }, 60 * 1000);
}

export async function getRecentBackupLogs() {
  return db.select().from(backupLogs).orderBy(desc(backupLogs.createdAt)).limit(30);
}
