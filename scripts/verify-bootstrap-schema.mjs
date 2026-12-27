import fs from 'node:fs';
import path from 'node:path';

const schema = fs.readFileSync(path.resolve('src/db/schema.ts'), 'utf8');
const bootstrap = fs.readFileSync(path.resolve('src/server/dbBootstrap.ts'), 'utf8');
const sqlSchema = fs.readFileSync(path.resolve('schema.sql'), 'utf8');
const declaredTables = new Set(
  [...schema.matchAll(/pgTable\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
);
const collectCreatedTables = (source) => new Set(
  [...source.matchAll(/CREATE TABLE IF NOT EXISTS\s+(?:public\.)?([a-z_]+)/gi)].map((m) => m[1]),
);
const bootstrapTables = collectCreatedTables(bootstrap);
const sqlTables = collectCreatedTables(sqlSchema);
const missingBootstrap = [...declaredTables].filter((table) => !bootstrapTables.has(table));
const missingSqlSchema = [...declaredTables].filter((table) => !sqlTables.has(table));
let failed = false;
if (missingBootstrap.length) {
  console.error(`Missing dbBootstrap tables (${missingBootstrap.length}): ${missingBootstrap.join(', ')}`);
  failed = true;
}
if (missingSqlSchema.length) {
  console.error(`Missing schema.sql tables (${missingSqlSchema.length}): ${missingSqlSchema.join(', ')}`);
  failed = true;
}
if (failed) process.exit(1);
console.log(`PASS: all ${declaredTables.size} Drizzle tables exist in both dbBootstrap and schema.sql.`);
console.log(`INFO: schema.sql has ${sqlTables.size - declaredTables.size} additional legacy/documented table(s).`);
