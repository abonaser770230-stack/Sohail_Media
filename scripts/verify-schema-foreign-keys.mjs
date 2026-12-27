import fs from 'node:fs';
import assert from 'node:assert/strict';
const drizzle = fs.readFileSync('src/db/schema.ts', 'utf8');
const sql = fs.readFileSync('schema.sql', 'utf8');
const bootstrap = fs.readFileSync('src/server/dbBootstrap.ts', 'utf8');

function parseDrizzleReferences(source) {
  const variableToTable = new Map();
  const tables = [...source.matchAll(/export const (\w+) = pgTable\(\s*['"]([^'"]+)['"]/g)];
  for (const item of tables) variableToTable.set(item[1], item[2]);
  const refs = new Set();
  for (const item of tables) {
    const table = item[2];
    const open = source.indexOf('{', item.index + item[0].length);
    let depth = 0; let close = -1;
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++;
      else if (source[i] === '}' && --depth === 0) { close = i; break; }
    }
    if (close < 0) continue;
    const lines = source.slice(open + 1, close).split('\n');
    let column = null; let columnLines = [];
    const flush = () => {
      if (!column) return;
      const ref = /references\(\(\)\s*=>\s*(\w+)\.(\w+)/.exec(columnLines.join('\n'));
      if (ref && variableToTable.has(ref[1])) refs.add(`${table}.${column}->${variableToTable.get(ref[1])}.${ref[2]}`);
    };
    for (const line of lines) {
      const col = /^\s{2,}\w+\s*:\s*\w+\(\s*['"]([^'"]+)['"]/.exec(line);
      if (col) { flush(); column = col[1]; columnLines = [line]; }
      else if (column) columnLines.push(line);
    }
    flush();
  }
  return refs;
}

function findCreateTableBlocks(source) {
  const blocks = [];
  const pattern = /CREATE TABLE IF NOT EXISTS\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi;
  for (const match of source.matchAll(pattern)) {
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
    if (close >= 0) blocks.push({ table, body: source.slice(open + 1, close) });
  }
  return blocks;
}

function parseSqlReferences(source) {
  const refs = new Set();
  for (const { table, body } of findCreateTableBlocks(source)) {
    for (const line of body.split('\n')) {
      const inline = /^\s*([a-z_][a-z0-9_]*)\s+.*?REFERENCES\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(\s*([a-z_][a-z0-9_]*)\s*\)/i.exec(line);
      if (inline) refs.add(`${table}.${inline[1]}->${inline[2]}.${inline[3]}`);
      const constraint = /^\s*FOREIGN KEY\s*\(\s*([a-z_][a-z0-9_]*)\s*\)\s*REFERENCES\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(\s*([a-z_][a-z0-9_]*)\s*\)/i.exec(line);
      if (constraint) refs.add(`${table}.${constraint[1]}->${constraint[2]}.${constraint[3]}`);
    }
  }
  const alterColumn = /ALTER TABLE\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+ADD COLUMN(?: IF NOT EXISTS)?\s+([a-z_][a-z0-9_]*)\s+[^`\n]*?REFERENCES\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(\s*([a-z_][a-z0-9_]*)\s*\)/gi;
  for (const m of source.matchAll(alterColumn)) refs.add(`${m[1]}.${m[2]}->${m[3]}.${m[4]}`);
  const alterConstraint = /ALTER TABLE\s+(?:public\.)?([a-z_][a-z0-9_]*)\s+ADD CONSTRAINT\s+\w+\s+FOREIGN KEY\s*\(\s*([a-z_][a-z0-9_]*)\s*\)\s+REFERENCES\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(\s*([a-z_][a-z0-9_]*)\s*\)/gi;
  for (const m of source.matchAll(alterConstraint)) refs.add(`${m[1]}.${m[2]}->${m[3]}.${m[4]}`);
  return refs;
}

const expected = parseDrizzleReferences(drizzle);
const sqlRefs = parseSqlReferences(sql);
const bootstrapRefs = parseSqlReferences(bootstrap);
const missingSql = [...expected].filter((ref) => !sqlRefs.has(ref));
const missingBootstrap = [...expected].filter((ref) => !bootstrapRefs.has(ref));
for (const ref of missingSql) console.error(`MISSING schema.sql FK: ${ref}`);
for (const ref of missingBootstrap) console.error(`MISSING dbBootstrap FK: ${ref}`);
assert.ok(expected.size > 0, 'No Drizzle foreign keys were parsed');
assert.equal(missingSql.length, 0, 'schema.sql is missing Drizzle foreign keys');
assert.equal(missingBootstrap.length, 0, 'dbBootstrap is missing Drizzle foreign keys');
console.log(`PASS: all ${expected.size} Drizzle foreign keys are represented in schema.sql and dbBootstrap.`);
console.log(`INFO: schema.sql has ${sqlRefs.size - expected.size} additional legacy FK(s).`);
