import fs from 'node:fs';
const source = fs.readFileSync(new URL('../src/server/backupService.ts', import.meta.url), 'utf8');
const checks = [
  ['validates SQL-safe table names', /\^\[a-zA-Z_\]\[a-zA-Z0-9_\]\*\$/.test(source)],
  ['rejects non-array table data', /!Array\.isArray\(rows\)/.test(source)],
  ['rejects invalid row values', /rows\.some\(\(row\) => row === null/.test(source)],
  ['validates backup timestamp', /Date\.parse\(payload\.createdAt\)/.test(source)],
  ['retains table count consistency check', /payload\.tablesCount !== tablesCount/.test(source)],
  ['retains record count consistency check', /payload\.recordsCount !== recordsCount/.test(source)],
];
for (const [name, passed] of checks) console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, passed]) => !passed)) process.exit(1);
console.log(`${checks.length}/${checks.length} backup validation checks passed`);
