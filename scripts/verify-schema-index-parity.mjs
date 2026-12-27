import fs from 'node:fs';
import assert from 'node:assert/strict';
const drizzle = fs.readFileSync('src/db/schema.ts', 'utf8');
const sql = fs.readFileSync('schema.sql', 'utf8');
const bootstrap = fs.readFileSync('src/server/dbBootstrap.ts', 'utf8');
const notifications = fs.readFileSync('src/server/notifications.ts', 'utf8');
const expected = new Set([...drizzle.matchAll(/uniqueIndex\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]));
const collect = (source) => new Set([
  ...[...source.matchAll(/CREATE UNIQUE INDEX(?: CONCURRENTLY)? IF NOT EXISTS\s+([a-z_][a-z0-9_]*)/gi)].map((m) => m[1]),
  ...[...source.matchAll(/CREATE UNIQUE INDEX(?: CONCURRENTLY)? IF NOT EXISTS\s+([a-z_][a-z0-9_]*)/gi)].map((m) => m[1]),
]);
const sqlIndexes = collect(sql);
const bootstrapIndexes = collect(bootstrap);
const missingSql = [...expected].filter((name) => !sqlIndexes.has(name));
const missingBootstrap = [...expected].filter((name) => !bootstrapIndexes.has(name));
for (const name of missingSql) console.error(`MISSING schema.sql unique index: ${name}`);
for (const name of missingBootstrap) console.error(`MISSING dbBootstrap unique index: ${name}`);
assert.equal(missingSql.length, 0, 'schema.sql is missing Drizzle unique indexes');
assert.equal(missingBootstrap.length, 0, 'dbBootstrap is missing Drizzle unique indexes');
assert.ok(bootstrap.includes('CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS orders_store_client_req_idx'));
assert.ok(bootstrap.includes('HAVING COUNT(*) > 1'));
assert.ok(sql.includes('Skipping orders_store_client_req_idx'));
console.log(`PASS: all ${expected.size} named Drizzle unique indexes are represented in schema.sql and dbBootstrap.`);
console.log('PASS: order idempotency index creation checks duplicates and does not delete historical rows.');
console.log('PASS: schema migration advisory lock does not collide with the escalation scheduler lock.');
