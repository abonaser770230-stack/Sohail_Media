import fs from 'node:fs';
const source = fs.readFileSync('src/server/routes.ts', 'utf8');
const start = source.indexOf("app.post('/api/store/:identifier/ratings'");
const end = source.indexOf("app.post('/api/track/:orderNumber/cancel-request'", start);
if (start < 0 || end < 0) throw new Error('Product rating route not found');
const route = source.slice(start, end);
const checks = [
  ['validates safe product id and integer rating', /Number\.isSafeInteger\(productId\)[\s\S]*Number\.isInteger\(numericRating\)/.test(route)],
  ['scopes order to selected store', /eq\(orders\.storeId, store\.id\)/.test(route)],
  ['uses a database transaction', /db\.transaction\(async \(tx\)/.test(route)],
  ['locks order row before checking status', /FOR UPDATE[\s\S]*lockedOrder\.status !== 'delivered'/.test(route)],
  ['checks product exists in order', /orderItems\.orderId, lockedOrder\.id[\s\S]*orderItems\.productId, productId/.test(route)],
  ['checks duplicate within transaction', /productRatings\.orderId, lockedOrder\.id[\s\S]*productRatings\.productId, productId/.test(route)],
  ['inserts rating through transaction', /tx\.insert\(productRatings\)/.test(route)],
  ['updates aggregate through transaction', /tx\.update\(stores\)/.test(route)],
  ['rejects duplicate with conflict response', /result\.error === 'DUPLICATE'[\s\S]*res\.status\(409\)/.test(route)],
  ['limits comment length', /\.trim\(\)\.slice\(0, 300\)/.test(route)],
];
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
const failed = checks.filter(([, ok]) => !ok).length;
console.log(`${checks.length - failed}/${checks.length} product rating transaction checks passed`);
if (failed) process.exit(1);
