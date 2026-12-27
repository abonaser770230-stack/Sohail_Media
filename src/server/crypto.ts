import crypto from 'node:crypto';

function deriveKey(raw: string): Buffer {
  return crypto.createHash('sha256').update(raw).digest();
}

function getKey(): Buffer {
  let raw = String(process.env['TOKEN_ENCRYPTION_KEY'] || '').trim();
  if (raw.length < 32) {
    raw = crypto.randomBytes(32).toString('hex');
    process.env['TOKEN_ENCRYPTION_KEY'] = raw;
  }
  return deriveKey(raw);
}

function decryptWithKey(payload: string, key: Buffer): string {
  const parts = payload.split(':');
  if (parts.length !== 3) return '';
  const iv = Buffer.from(parts[0], 'hex');
  const tag = Buffer.from(parts[1], 'hex');
  const encrypted = Buffer.from(parts[2], 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

export function encryptToken(plainText: string): string {
  if (!plainText) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptToken(payload: string): string {
  if (!payload || !payload.includes(':')) return '';

  const keys: Buffer[] = [];
  try {
    keys.push(getKey());
  } catch {
    // New encryption is disabled without TOKEN_ENCRYPTION_KEY; legacy decryption may still be possible.
  }

  // Compatibility-only keys for ciphertext written by older releases. Never use these for new encryption.
  const legacyTokenKey = String(process.env['TOKEN_ENCRYPTION_KEY'] || '').trim();
  if (legacyTokenKey.length >= 8) keys.push(deriveKey(legacyTokenKey));
  const legacySqlPassword = String(process.env['SQL_PASSWORD'] || '').trim();
  if (legacySqlPassword) keys.push(deriveKey(`wasel-token-key:${legacySqlPassword}`));

  for (const key of keys) {
    try {
      const plain = decryptWithKey(payload, key);
      if (plain) return plain;
    } catch {
      // Try the next compatibility key without exposing ciphertext or key material.
    }
  }
  return '';
}

export function maskEncryptedToken(payload: string): string {
  if (!payload) return '';
  const plain = decryptToken(payload);
  if (!plain) return '••••••••';
  if (plain.length <= 6) return '••••••';
  return `${plain.slice(0, 4)}••••${plain.slice(-4)}`;
}
