import fs from 'node:fs';
import assert from 'node:assert/strict';
const pairs = [
  ['migrations/004_remove_staff_system.sql', 'supabase/migrations/004_remove_staff_system.sql'],
  ['migrations/005_remove_inventory_system.sql', 'supabase/migrations/005_remove_inventory_system.sql'],
];
for (const [a, b] of pairs) {
  const normalize = (s) => s.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim().toLowerCase();
  assert.equal(normalize(fs.readFileSync(a, 'utf8')), normalize(fs.readFileSync(b, 'utf8')), `${a} and ${b} must stay behaviorally identical`);
  console.log(`PASS: ${a} matches ${b}`);
}
const migration = fs.readFileSync('migrations/005_remove_inventory_system.sql', 'utf8').toLowerCase();
assert.match(migration, /drop column if exists public\.products?\.stock|drop column if exists stock/);
assert.match(migration, /drop column if exists stock_qty/);
console.log('PASS: legacy stock and stock_qty columns are covered');
