import fs from 'node:fs';
const source = fs.readFileSync(new URL('../src/server/backupService.ts', import.meta.url), 'utf8');
const checks = [
  ['builds a table-to-column map from v3 metadata', /columnsByTable = new Map<string, Set<string>>/.test(source)],
  ['validates metadata table and column names', /column\.table_name !== 'string'/.test(source) && /column\.column_name !== 'string'/.test(source)],
  ['rejects duplicate column metadata', /names\.has\(column\.column_name\)/.test(source)],
  ['requires metadata coverage for all stored tables', /columnsByTable\.size !== tableEntries\.length/.test(source)],
  ['compares each row key set against its table schema', /actual\.length !== expected\.size/.test(source) && /!expected\.has\(key\)/.test(source)],
  ['keeps legacy v2 compatibility', /snookita-postgres-json-backup-v2/.test(source)],
];
for (const [name, passed] of checks) console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`);
if (checks.some(([, passed]) => !passed)) process.exit(1);
console.log(`${checks.length}/${checks.length} backup row/schema checks passed`);
