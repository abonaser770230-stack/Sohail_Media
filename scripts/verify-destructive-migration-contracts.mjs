import fs from 'node:fs';

const read = (path) => fs.readFileSync(path, 'utf8').toLowerCase();
const pgStaff = read('migrations/004_remove_staff_system.sql');
const sbStaff = read('supabase/migrations/004_remove_staff_system.sql');
const pgInventory = read('migrations/005_remove_inventory_system.sql');
const sbInventory = read('supabase/migrations/005_remove_inventory_system.sql');
const bootstrap = read('src/server/dbBootstrap.ts');
const checks = [
  ['PostgreSQL staff cleanup is transactional and manually invoked', pgStaff.includes('begin;') && pgStaff.includes('commit;') && pgStaff.includes('delete from public.merchant_accounts')],
  ['PostgreSQL staff cleanup removes legacy permission storage', pgStaff.includes('drop table if exists public.permissions') && pgStaff.includes('drop column if exists permissions_json')],
  ['PostgreSQL staff cleanup removes old store-admin staff mappings', pgStaff.includes('delete from public.store_admins')],
  ['Supabase staff cleanup is guarded for optional legacy tables', sbStaff.includes("to_regclass('public.system_settings')") && sbStaff.includes("to_regclass('public.store_admins')")],
  ['Supabase staff cleanup removes legacy staff account rows', sbStaff.includes("delete from public.users where lower(coalesce(role, '')) = 'staff'") && sbStaff.includes("delete from public.merchant_accounts where lower(coalesce(role, '')) = 'staff'")],
  ['Both inventory migrations remove inventory tables transactionally', pgInventory.includes('begin;') && pgInventory.includes('commit;') && sbInventory.includes('begin;') && sbInventory.includes('commit;') && pgInventory.includes('drop table if exists public.inventory') && sbInventory.includes('drop table if exists public.inventory')],
  ['PostgreSQL migration removes current inventory quantity columns', pgInventory.includes('drop column if exists stock_qty') && pgInventory.includes('drop column if exists low_stock_threshold')],
  ['Supabase migration additionally removes its legacy stock column', sbInventory.includes('drop column if exists stock')],
  ['PostgreSQL migration removes obsolete inventory notifications', pgInventory.includes('delete from public.notifications')],
  ['Application bootstrap does not execute destructive legacy migrations', !bootstrap.includes('004_remove_staff_system.sql') && !bootstrap.includes('005_remove_inventory_system.sql')],
];
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed++;
}
console.log(`${checks.length - failed}/${checks.length} destructive migration contract checks passed`);
if (failed) process.exitCode = 1;
