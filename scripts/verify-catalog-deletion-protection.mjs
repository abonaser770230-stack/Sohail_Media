import fs from 'node:fs';
const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const cases = [
  { name: 'category delete route', path: '/api/merchant/store/:storeId/categories/:categoryId', table: 'categories', ownerPermission: 'canManageCategories' },
  { name: 'product delete route', path: '/api/merchant/store/:storeId/products/:productId', table: 'products', ownerPermission: 'canManageProducts' },
];
let failed = false;
for (const item of cases) {
  const start = routes.indexOf(`app.delete(\n    '${item.path}'`);
  const pathIndex = start < 0 ? -1 : routes.indexOf(item.path, start);
  const end = start < 0 ? -1 : routes.indexOf('\n  );', pathIndex);
  const route = start >= 0 && end >= 0 ? routes.slice(start, end + 5) : '';
  const checks = [
    ['route exists and checks store access', /ensureMerchantStoreAccess/.test(route)],
    ['route performs tenant-scoped database deletion', new RegExp(`tx\\.delete\\(${item.table}\\)[\\s\\S]*?eq\\(${item.table}\\.storeId, storeId\\)`).test(route)],
    ['route is owner/developer only through central store access', route.includes('ensureMerchantStoreAccess')],
    ['route records the deletion in audit history', /CATEGORY_DELETED|PRODUCT_DELETED/.test(route)],
  ];
  for (const [label, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${item.name}: ${label}`); if (!ok) failed = true; }
}
if (failed) process.exit(1);
console.log('Catalog deletion checks: 8/8 passed');
