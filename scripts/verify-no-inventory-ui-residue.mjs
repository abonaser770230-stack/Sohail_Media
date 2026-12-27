import fs from 'node:fs';
import path from 'node:path';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const storefront = read('src/pages/StorefrontPage.tsx');
const catalog = read('src/components/MerchantCatalogQuickViews.tsx');
const routes = read('src/server/routes.ts');
const readme = read('README.md');
const checks = [
  ['storefront no longer references inventory availability variables', !/firstInStock|inStock|stockQty|stock_qty/.test(storefront)],
  ['variant editor no longer initializes inventory quantity state', !/newVarStock|setNewVarStock|stockQty|stock_qty/.test(catalog)],
  ['merchant catalog title no longer mentions warehouses/inventory', !/المخازن|المخزون|المخزون/.test(catalog)],
  ['customer cancellation message no longer claims inventory restoration', !/إرجاع الكمية للمخزون|تم إرجاع الكمية للمخزون/.test(routes)],
  ['README no longer advertises inventory management', !/المخزون/.test(readme)],
];
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed++;
}
console.log(`No-inventory UI residue checks: ${checks.length - failed}/${checks.length} passed`);
if (failed) process.exitCode = 1;
