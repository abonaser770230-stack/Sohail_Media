import fs from 'node:fs';
const source = fs.readFileSync(new URL('../src/server/routes.ts', import.meta.url), 'utf8');
const start = source.indexOf("'/api/store/:identifier/category/:categoryId/attributes'");
const end = source.indexOf('// Lazy load variants & relevant attributes', start);
const block = source.slice(start, end);
const checks = [
  ['validates category ID as positive safe integer', /Number\.isSafeInteger\(categoryId\)[\s\S]*categoryId <= 0/.test(block)],
  ['joins category attributes to categories', /innerJoin\(categories,\s*eq\(categoryAttributes\.categoryId, categories\.id\)\)/.test(block)],
  ['filters category by requested store ID', /eq\(categories\.storeId, store\.id\)/.test(block)],
  ['filters exact requested category ID', /eq\(categoryAttributes\.categoryId, categoryId\)/.test(block)],
];
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, ok]) => !ok)) process.exit(1);
console.log(`${checks.length}/${checks.length} category tenant-boundary checks passed`);
