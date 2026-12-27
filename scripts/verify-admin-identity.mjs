import fs from 'node:fs';

const routes = fs.readFileSync('src/server/routes.ts', 'utf8');
const meStart = routes.indexOf("app.get('/api/me'");
const meEnd = routes.indexOf("app.get('/api/", meStart + 20);
const meRoute = routes.slice(meStart, meEnd > meStart ? meEnd : undefined);
const usesSessionAccountId = /id:\s*req\.merchantSession\.accountId/.test(meRoute);
const avoidsHardcodedId = !/id:\s*STATIC_SUPER_ADMIN_ACCOUNT\.id/.test(meRoute);

for (const [label, passed] of [
  ['super-admin /api/me returns the authenticated database account ID', usesSessionAccountId],
  ['super-admin /api/me does not substitute a hardcoded account ID', avoidsHardcodedId],
]) {
  console.log(`${passed ? 'PASS' : 'FAIL'}: ${label}`);
  if (!passed) process.exitCode = 1;
}
