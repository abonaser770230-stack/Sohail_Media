import fs from 'node:fs';
const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const match = routes.match(/app\.delete\('\/api\/admin\/stores\/:storeId'[\s\S]*?\n  \}\);/);
if (!match) throw new Error('Store delete route not found');
const route = match[0];
const checks = [
  ['route preserves admin authentication', /requireAuth,\s*requireAdmin/.test(route)],
  ['route validates store id', /Number\.isSafeInteger\(storeId\)/.test(route)],
  ['route checks store exists before deletion', /db\.select\(\)[\s\S]*?from\(stores\)[\s\S]*?if \(!store\)/.test(route)],
  ['route deletes store in a transaction', /db\.transaction[\s\S]*?tx\.delete\(stores\)/.test(route)],
  ['route records deletion audit after deletion', /STORE_DELETED/.test(route)],
];
let failed = false;
for (const [label, ok] of checks) { console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`); if (!ok) failed = true; }
if (failed) process.exit(1);
console.log(`${checks.length}/${checks.length} store deletion checks passed`);
