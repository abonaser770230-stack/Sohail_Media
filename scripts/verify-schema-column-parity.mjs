import fs from 'node:fs';
import assert from 'node:assert/strict';

const drizzleSource = fs.readFileSync('src/db/schema.ts', 'utf8');
const bootstrapSource = fs.readFileSync('src/server/dbBootstrap.ts', 'utf8');
const sqlSource = fs.readFileSync('schema.sql', 'utf8');

function extractDrizzleTables(source) {
  const tables = new Map();
  const tablePattern = /export const \w+ = pgTable\(\s*['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(tablePattern)) {
    const tableName = match[1];
    const open = source.indexOf('{', match.index + match[0].length);
    if (open < 0) continue;
    let depth = 0;
    let close = -1;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) { close = i; break; }
    }
    if (close < 0) continue;
    const body = source.slice(open + 1, close);
    const columns = new Set();
    for (const line of body.split('\n')) {
      const column = /^\s{2,}\w+\s*:\s*\w+\(\s*['"]([^'"]+)['"]/.exec(line);
      if (column) columns.add(column[1]);
    }
    tables.set(tableName, columns);
  }
  return tables;
}

function extractSqlTables(source) {
  const tables = new Map();
  const createPattern = /CREATE TABLE IF NOT EXISTS\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(([\s\S]*?)\n\s*\);/gi;
  const addColumnPattern = /ALTER TABLE\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+ADD COLUMN(?: IF NOT EXISTS)?\s+([a-z_][a-z0-9_]*)\b/gi;
  const add = (table, column) => {
    if (!tables.has(table)) tables.set(table, new Set());
    tables.get(table).add(column);
  };
  for (const match of source.matchAll(createPattern)) {
    const [, table, body] = match;
    for (const line of body.split('\n')) {
      const column = /^\s*([a-z_][a-z0-9_]*)\s+(?:BIGSERIAL|SERIAL|BIGINT|INTEGER|INT|SMALLINT|TEXT|VARCHAR|BOOLEAN|NUMERIC|DECIMAL|TIMESTAMPTZ|TIMESTAMP|JSONB|DATE|UUID|DOUBLE|REAL|CHAR|BYTEA)\b/i.exec(line);
      if (column) add(table, column[1]);
    }
  }
  for (const match of source.matchAll(addColumnPattern)) add(match[1], match[2]);
  return tables;
}

const drizzleTables = extractDrizzleTables(drizzleSource);
const sqlTables = extractSqlTables(sqlSource);
const bootstrapTables = extractSqlTables(bootstrapSource);
assert.ok(drizzleTables.size > 0, 'No Drizzle tables were parsed');

let failed = false;
let missingSqlColumns = 0;
let missingBootstrapColumns = 0;
for (const [table, columns] of drizzleTables) {
  for (const column of columns) {
    if (!sqlTables.get(table)?.has(column)) {
      console.error(`MISSING schema.sql: ${table}.${column}`);
      missingSqlColumns++;
      failed = true;
    }
    if (!bootstrapTables.get(table)?.has(column)) {
      console.error(`MISSING dbBootstrap: ${table}.${column}`);
      missingBootstrapColumns++;
      failed = true;
    }
  }
}
const sqlExtraTables = [...sqlTables.keys()].filter((table) => !drizzleTables.has(table));
const sqlExtraColumns = [...sqlTables].reduce((sum, [table, columns]) => {
  if (!drizzleTables.has(table)) return sum + columns.size;
  return sum + [...columns].filter((column) => !drizzleTables.get(table).has(column)).length;
}, 0);
console.log(`Drizzle tables parsed: ${drizzleTables.size}`);
console.log(`schema.sql tables parsed: ${sqlTables.size}; bootstrap tables parsed: ${bootstrapTables.size}`);
console.log(`schema.sql-only tables: ${sqlExtraTables.length ? sqlExtraTables.join(', ') : 'none'}`);
console.log(`schema.sql-only columns (legacy/SQL-specific): ${sqlExtraColumns}`);
console.log(`Missing Drizzle columns: schema.sql=${missingSqlColumns}, dbBootstrap=${missingBootstrapColumns}`);
if (failed) process.exit(1);
console.log('PASS: every Drizzle column is represented in schema.sql and dbBootstrap (including parsed ALTER additions).');
