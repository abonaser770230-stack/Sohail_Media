import fs from 'node:fs';

const source = fs.readFileSync('src/server/routes.ts', 'utf8');
const start = source.indexOf("app.post('/api/track/:orderNumber/review'");
const end = source.indexOf('// ---------------------------------------------------------------------------', start);
if (start < 0 || end < 0) throw new Error('Review route not found');
const route = source.slice(start, end);
const checks = [
  ['validates numeric rating bounds', /Number\.isFinite\(numericRating\)[\s\S]*numericRating < 1[\s\S]*numericRating > 5/.test(route)],
  ['requires delivered order', /order\.status !== 'delivered'/.test(route)],
  ['uses transaction for submission', /db\.transaction\(async \(tx\)/.test(route)],
  ['locks order row before duplicate check', /FOR UPDATE[\s\S]*reviews\.orderId/.test(route)],
  ['rejects duplicate review', /REVIEW_ALREADY_SUBMITTED/.test(route)],
  ['updates store rating inside transaction', /tx\.update\(stores\)/.test(route)],
  ['limits and trims comment', /\.trim\(\)\.slice\(0, 300\)/.test(route)],
];
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
const failed = checks.filter(([, ok]) => !ok).length;
console.log(`${checks.length - failed}/${checks.length} review safety checks passed`);
if (failed) process.exit(1);
