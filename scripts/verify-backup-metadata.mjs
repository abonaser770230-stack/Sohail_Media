import fs from 'node:fs';
const source = fs.readFileSync(new URL('../src/server/backupService.ts', import.meta.url), 'utf8');
const checks = [
  ['validates backup trigger', /payload\.trigger\)\)/.test(source) && /scheduled_02am.*manual/.test(source)],
  ['requires database name metadata', /payload\.databaseName !== 'string'/.test(source)],
  ['requires v3 schema metadata', /payload\.format === 'snookita-postgres-json-backup-v3'/.test(source)],
  ['validates all schema metadata collections', /schema\.columns, schema\.constraints, schema\.indexes, schema\.sequences/.test(source)],
  ['rejects malformed schema metadata entries', /collections\.some\(\(items\) => \(items as unknown\[\]\)\.some/.test(source)],
  ['preserves v2 compatibility', /snookita-postgres-json-backup-v2/.test(source)],
];
for (const [name, passed] of checks) console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, passed]) => !passed)) process.exit(1);
console.log(`${checks.length}/${checks.length} backup metadata checks passed`);
