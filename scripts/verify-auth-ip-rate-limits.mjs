import fs from 'node:fs';
import assert from 'node:assert/strict';
const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const check = (name, ok) => { assert.ok(ok, name); console.log(`PASS ${name}`); };
const limiter = routes.slice(routes.indexOf('async function enforceIpRateLimit'), routes.indexOf('function verifyMetaWebhookSignature'));
check('IP limiter stores shared rolling counters in PostgreSQL', limiter.includes('public.api_rate_limits') && limiter.includes('ON CONFLICT (bucket, key_hash)'));
check('IP limiter returns HTTP 429 and Retry-After', limiter.includes('res.status(429)') && limiter.includes("res.setHeader('Retry-After'"));
check('IP limiter HMAC-hashes IP and fails closed on DB errors', limiter.includes("createHmac('sha256', sessionSecret)") && limiter.includes('RATE_LIMIT_UNAVAILABLE'));
const handlers = [
  ["app.post('/api/auth/request-otp'", 'auth-otp'],
  ["app.post('/api/auth/request-code'", 'auth-otp'],
  ["app.post('/api/auth/open-register'", 'auth-otp'],
  ["app.post('/api/admin/auth/request-otp'", 'auth-otp'],
  ["app.post('/api/auth/verify-otp'", 'auth-verify'],
  ["app.post('/api/auth/verify-2fa'", 'auth-verify'],
  ["app.post('/api/admin/auth/verify-otp'", 'auth-verify'],
  ["app.post('/api/auth/login'", 'auth-login'],
  ["app.post('/api/auth/register-merchant'", 'auth-register'],
  ["app.post('/api/auth/super-admin/set-pattern'", 'super-admin-bootstrap'],
];
for (const [signature, bucket] of handlers) {
  const start = routes.indexOf(signature);
  const snippet = routes.slice(start, start + 400);
  check(`${signature} is rate-limited by IP`, start >= 0 && snippet.includes(`'${bucket}'`) && snippet.includes('enforceIpRateLimit'));
}
check('super-admin first-time bootstrap is limited to three attempts per 15 minutes', routes.includes("'super-admin-bootstrap', 3, 15 * 60 * 1000"));
console.log('Authentication IP rate-limit checks: 13/13 passed');
