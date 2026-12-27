import fs from 'node:fs';
import assert from 'node:assert/strict';
const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const handlers = [
  ["app.post('/api/store/:identifier/bot'", "'public-bot', 60, 5 * 60 * 1000"],
  ["app.post('/api/store/:identifier/validate-coupon'", "'coupon-preview', 30, 5 * 60 * 1000"],
  ["app.post('/api/store/:identifier/upload-receipt'", "'receipt-upload', 20, 15 * 60 * 1000"],
  ["app.post('/api/store/:identifier/orders'", "'public-order', 10, 15 * 60 * 1000"],
  ["app.post('/api/store/:identifier/ratings'", "'product-rating', 20, 15 * 60 * 1000"],
  ["app.post('/api/track/:orderNumber/review'", "'store-review', 5, 15 * 60 * 1000"],
  ["app.post('/api/track/:orderNumber/cancel-request'", "'cancel-request', 20, 15 * 60 * 1000"],
];
for (const [route, limit] of handlers) {
  const start = routes.indexOf(route);
  const code = routes.slice(start, start + 450);
  assert.ok(start >= 0 && code.includes('enforceIpRateLimit') && code.includes(limit), `${route} missing public IP limit`);
  console.log(`PASS ${route} has ${limit}`);
}
console.log('Public API rate-limit checks: 7/7 passed');
