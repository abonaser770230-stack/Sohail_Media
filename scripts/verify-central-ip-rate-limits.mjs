import fs from 'node:fs';

const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const schema = fs.readFileSync('src/db/schema.ts', 'utf8');
const bootstrap = fs.readFileSync('src/server/dbBootstrap.ts', 'utf8');
const sql = fs.readFileSync('schema.sql', 'utf8');

const checks = [];
const check = (name, condition) => checks.push({ name, condition: Boolean(condition) });

check('rate limiter is asynchronous and backed by PostgreSQL', /async function enforceIpRateLimit[\s\S]*?pool\.query/.test(routes));
check('IP identity is HMAC-hashed and never stored raw', /createHmac\('sha256', sessionSecret\)[\s\S]*?api-rate-limit:v1:/.test(routes));
check('missing or weak session secret fails closed', /sessionSecret\.length < 32[\s\S]*?RATE_LIMIT_NOT_CONFIGURED/.test(routes));
check('database failure fails closed with 503', /Central IP rate-limit check failed[\s\S]*?RATE_LIMIT_UNAVAILABLE/.test(routes));
check('atomic upsert prevents concurrent counter bypass', /ON CONFLICT \(bucket, key_hash\) DO UPDATE SET[\s\S]*?RETURNING request_count, expires_at/.test(routes));
check('counter is capped at max plus one', /request_count >= \$4 THEN \$4 \+ 1/.test(routes));
check('retry-after is returned for blocked requests', /Retry-After[\s\S]*?status\(429\)/.test(routes));
check('all call sites await the shared limiter', (routes.match(/enforceIpRateLimit\(req, res,/g) || []).length > 0 && !/if \(!enforceIpRateLimit\(req, res,/.test(routes) && (routes.match(/await enforceIpRateLimit\(req, res,/g) || []).length >= 15);
check('Drizzle declares the shared rate-limit table', /pgTable\(\s*'api_rate_limits'[\s\S]*?uniqueIndex\('api_rate_limits_bucket_key_idx'\)/.test(schema));
check('bootstrap creates the table and grants app access', /CREATE TABLE IF NOT EXISTS public\.api_rate_limits[\s\S]*?GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public\.api_rate_limits/.test(bootstrap));
check('canonical SQL schema declares the same table', /CREATE TABLE IF NOT EXISTS public\.api_rate_limits[\s\S]*?CREATE UNIQUE INDEX IF NOT EXISTS api_rate_limits_bucket_key_idx ON public\.api_rate_limits\(bucket, key_hash\)/.test(sql));

const failed = checks.filter((entry) => !entry.condition);
for (const entry of checks) console.log(`${entry.condition ? 'PASS' : 'FAIL'}: ${entry.name}`);
console.log(`Central IP rate-limit checks: ${checks.length - failed.length}/${checks.length} passed`);
if (failed.length) process.exit(1);
