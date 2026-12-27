import fs from 'node:fs';

const security = fs.readFileSync('src/server/securityService.ts', 'utf8');
const notifications = fs.readFileSync('src/server/notifications.ts', 'utf8');
const twoFactorStart = security.indexOf('export async function initiateAccountLogin');
const twoFactorEnd = security.indexOf('export async function verifyTwoFactorAndCreateSession', twoFactorStart);
const twoFactor = security.slice(twoFactorStart, twoFactorEnd);
const escalationStart = notifications.indexOf('export async function escalateUnacceptedOrders');
const escalation = notifications.slice(escalationStart);

const checks = [
  ['2FA issuance uses an account-scoped PostgreSQL advisory transaction lock', /pg_advisory_xact_lock\(741852963, \$\{account\.id\}\)/.test(twoFactor)],
  ['2FA request limit is checked inside the locked transaction', /db\.transaction\(async \(tx\)/.test(twoFactor) && /recentChallenges/.test(twoFactor) && twoFactor.indexOf('recentChallenges') < twoFactor.indexOf("throw new Error('تم تجاوز عدد طلبات التحقق المسموح به")],
  ['2FA challenge invalidation and creation share the same transaction', /tx\s*\.update\(twoFactorCodes\)/.test(twoFactor) && /tx\s*\.insert\(twoFactorCodes\)/.test(twoFactor)],
  ['Escalation rechecks current order state before contacting the merchant', /currentOrder\.status !== 'received' \|\| currentOrder\.escalationSent/.test(escalation)],
];
for (const [label, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${label}`);
  if (!ok) process.exitCode = 1;
}
