import fs from 'node:fs';
import assert from 'node:assert/strict';
const drizzle = fs.readFileSync('src/db/schema.ts', 'utf8');
const sql = fs.readFileSync('schema.sql', 'utf8');
const bootstrap = fs.readFileSync('src/server/dbBootstrap.ts', 'utf8');

function drizzleTypes(source) {
  const result = new Map();
  const pattern = /export const \w+ = pgTable\(\s*['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) {
    const table = match[1];
    const open = source.indexOf('{', match.index + match[0].length);
    let depth = 0; let close = -1;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) { close = i; break; }
    }
    if (close < 0) continue;
    for (const line of source.slice(open + 1, close).split('\n')) {
      const column = /^\s{2,}\w+\s*:\s*(\w+)\(\s*['"]([^'"]+)['"]/.exec(line);
      if (column) result.set(`${table}.${column[2]}`, column[1].toLowerCase());
    }
  }
  return result;
}

function sqlTypes(source) {
  const result = new Map();
  const typePattern = '(BIGSERIAL|SERIAL|BIGINT|INTEGER|INT|SMALLINT|TEXT|VARCHAR|BOOLEAN|NUMERIC|DECIMAL|TIMESTAMPTZ|TIMESTAMP|JSONB|DATE|UUID|DOUBLE PRECISION|DOUBLE|REAL|CHAR|BYTEA)';
  const createPattern = /CREATE TABLE IF NOT EXISTS\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi;
  for (const match of source.matchAll(createPattern)) {
    const table = match[1]; const open = match.index + match[0].lastIndexOf('(');
    let depth = 0; let quote = null; let close = -1;
    for (let i = open; i < source.length; i++) {
      const char = source[i];
      if (quote) {
        if (char === quote) {
          if (quote === "'" && source[i + 1] === "'") i++;
          else quote = null;
        }
      } else if (char === "'" || char === '"') quote = char;
      else if (char === '(') depth++;
      else if (char === ')' && --depth === 0) { close = i; break; }
    }
    if (close < 0) continue;
    for (const line of source.slice(open + 1, close).split('\n')) {
      const column = new RegExp(`^\\s*([a-z_][a-z0-9_]*)\\s+${typePattern}\\b`, 'i').exec(line);
      if (column) result.set(`${table}.${column[1]}`, column[2].toLowerCase());
    }
  }
  const alterPattern = new RegExp(`ALTER TABLE\\s+(?:public\\.)?([a-z_][a-z0-9_]*)\\s+ADD COLUMN(?: IF NOT EXISTS)?\\s+([a-z_][a-z0-9_]*)\\s+${typePattern}\\b`, 'gi');
  for (const match of source.matchAll(alterPattern)) result.set(`${match[1]}.${match[2]}`, match[3].toLowerCase());
  return result;
}

const expected = drizzleTypes(drizzle);
const normalize = (type) => ({ int: 'integer', smallint: 'integer', decimal: 'numeric', varchar: 'text' })[type] || type;
const sqlTypesMap = sqlTypes(sql);
const bootstrapTypesMap = sqlTypes(bootstrap);
const mismatches = [];
for (const [column, type] of expected) {
  const expectedType = normalize(type);
  for (const [label, actualMap] of [['schema.sql', sqlTypesMap], ['dbBootstrap', bootstrapTypesMap]]) {
    const actual = actualMap.get(column);
    if (!actual) continue; // Column-presence parity is checked separately.
    if (normalize(actual) !== expectedType) mismatches.push(`${label}: ${column} Drizzle=${expectedType}, SQL=${normalize(actual)}`);
  }
}
for (const mismatch of mismatches) console.error(`TYPE MISMATCH ${mismatch}`);
assert.equal(mismatches.length, 0, 'Drizzle column types differ from schema.sql or dbBootstrap');
console.log(`PASS: all ${expected.size} Drizzle column types match schema.sql and dbBootstrap.`);
console.log('INFO: the SQL-only legacy otp_challenges table retains its independent TIMESTAMPTZ columns.');
