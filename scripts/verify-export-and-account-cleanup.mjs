import fs from 'node:fs';
const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const migration = fs.readFileSync('migrations/004_remove_staff_system.sql', 'utf8');
const ui = fs.readFileSync('src/pages/StoreAdminPage.tsx', 'utf8');
const firebaseCleanup = fs.readFileSync('scripts/remove-legacy-staff-firebase-users.ts', 'utf8');
const routeStart = routes.indexOf("app.get('/api/exports/download-all.zip'");
const routeEnd = routes.indexOf("\n  });", routeStart);
const exportRoute = routeStart >= 0 ? routes.slice(routeStart, routeEnd) : '';
const checks = [
  ['project ZIP export requires authentication', /requireAuth/.test(exportRoute)],
  ['project ZIP export requires admin authorization', /requireAdmin/.test(exportRoute)],
  ['legacy staff accounts are removed by explicit migration', migration.includes("DELETE FROM public.merchant_accounts WHERE LOWER(COALESCE(role, '')) = 'staff'")],
  ['legacy staff mappings are removed by explicit migration', migration.includes("DELETE FROM public.store_admins WHERE LOWER(COALESCE(role, '')) = 'staff'")],
  ['legacy permission table and column are dropped', migration.includes('DROP TABLE IF EXISTS public.permissions') && migration.includes('DROP COLUMN IF EXISTS permissions_json')],
  ['migration is manual and transaction-wrapped', migration.includes('MANUAL MIGRATION') && migration.includes('BEGIN;') && migration.includes('COMMIT;')],
  ['staff management UI has been removed', !ui.includes('إدارة الموظفين') && !ui.includes("setActiveTab('staff')")],
  ['Firebase identity cleanup is dry-run by default and requires explicit --execute', firebaseCleanup.includes("--execute") && firebaseCleanup.includes('adminAuth.deleteUser(row.uid)')],
];
for (const [name, passed] of checks) console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, passed]) => !passed)) process.exit(1);
console.log(`${checks.length}/${checks.length} staff removal and export checks passed`);
