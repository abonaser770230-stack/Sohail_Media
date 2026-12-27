import fs from 'node:fs';
const source = fs.readFileSync(new URL('../src/server/routes.ts', import.meta.url), 'utf8');
const start = source.indexOf("app.delete('/api/admin/sectors/:key'");
if (start < 0) throw new Error('sector delete route missing');
const end = source.indexOf('\n  });', start);
if (end < 0) throw new Error('sector delete route end missing');
const route = source.slice(start, end);
const checks = [
  ['keeps admin authentication', route.includes('requireAuth, requireAdmin')],
  ['deletes only if no store references the sector', /NOT EXISTS\s*\(\s*SELECT 1 FROM public\.stores AS store\s+WHERE store\.store_type = sector\.key/s.test(route)],
  ['reference check is part of atomic DELETE', /DELETE FROM public\.global_sectors AS sector[\s\S]*NOT EXISTS/.test(route)],
  ['returns conflict for in-use sector', route.includes("res.status(409)") && route.includes("SECTOR_IN_USE")],
  ['returns not found for missing sector', route.includes("res.status(404)")],
  ['protects built-in sectors', route.includes('STORE_TYPES.some')],
];
for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, ok]) => !ok)) process.exit(1);
console.log(`${checks.length}/${checks.length} sector deletion checks passed`);
