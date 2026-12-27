import fs from 'node:fs';
const routes = fs.readFileSync(new URL('../src/server/routes.ts', import.meta.url), 'utf8');
const ui = fs.readFileSync(new URL('../src/pages/StoreAdminPage.tsx', import.meta.url), 'utf8');
const checks = [
  ['expense deletion endpoint issues a store-scoped database delete', /db\.delete\(expenses\)[\s\S]*?eq\(expenses\.storeId, storeId\)/.test(routes)],
  ['coupon deletion endpoint issues a store-scoped database delete', /db\.delete\(coupons\)[\s\S]*?eq\(coupons\.storeId, storeId\)/.test(routes)],
  ['coupon deactivation remains available', /\.update\(coupons\)[\s\S]*?isActive: b\.isActive/.test(routes)],
  ['coupon delete control is enabled', /onClick=\{\(\) => void handleDeleteCoupon\(c\.id\)\}/.test(ui)],
  ['profits panel is removed from merchant UI', !ui.includes("activeTab === 'profits'") && !ui.includes('صافي الأرباح')],
  ['deletions create audit entries', /EXPENSE_DELETED/.test(routes) && /COUPON_DELETED/.test(routes)],
];
for (const [name, passed] of checks) console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, passed]) => !passed)) process.exit(1);
console.log(`${checks.length}/${checks.length} deletion checks passed`);
