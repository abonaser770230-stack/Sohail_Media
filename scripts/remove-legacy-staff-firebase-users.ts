/**
 * One-time, destructive cleanup for legacy employee Firebase identities.
 * Preview by default. Pass --execute only after a verified database backup.
 * Run this before migrations/004_remove_staff_system.sql so the UIDs are still available.
 */
import { eq, sql } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';
import { merchantAccounts, storeAdmins, users } from '../src/db/schema.ts';

const execute = process.argv.includes('--execute');
const rows = await db.select({ id: users.id, uid: users.uid, email: users.email })
  .from(users).where(eq(users.role, 'staff'));

console.log(`Legacy staff Firebase identities found: ${rows.length}`);
if (!execute) {
  console.log('DRY RUN only. Re-run with --execute after backing up PostgreSQL and verifying Firebase credentials.');
  for (const row of rows) console.log(`- users.id=${row.id}, uid=${row.uid}, email=${row.email || '(none)'}`);
  await pool.end();
  process.exit(0);
}

for (const row of rows) {
  try {
    await adminAuth.deleteUser(row.uid);
    console.log(`Deleted Firebase identity for users.id=${row.id}`);
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    if (code !== 'auth/user-not-found') {
      console.error(`Firebase deletion failed for users.id=${row.id}; database rows were not deleted.`, error);
      await pool.end();
      process.exit(1);
    }
  }
}

await db.transaction(async (tx) => {
  await tx.delete(users).where(eq(users.role, 'staff'));
  await tx.delete(merchantAccounts).where(eq(merchantAccounts.role, 'staff'));
  await tx.delete(storeAdmins).where(eq(storeAdmins.role, 'staff'));
  await tx.execute(sql`DELETE FROM public.system_settings WHERE key LIKE 'staff_perms:%'`);
  await tx.execute(sql`DROP TABLE IF EXISTS public.permissions`);
  await tx.execute(sql`ALTER TABLE public.merchant_accounts DROP COLUMN IF EXISTS permissions_json`);
});
console.log('Legacy employee database records and permission storage removed.');
await pool.end();
