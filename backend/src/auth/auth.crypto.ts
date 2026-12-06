import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { argon2id, hash, needsRehash, verify } from 'argon2';
import { generate, generateSecret, ScureBase32Plugin } from 'otplib';

const passwordOptions = {
  type: argon2id,
  memoryCost: 19 * 1024,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, passwordOptions);
}

export async function verifyPassword(
  encodedHash: string,
  password: string,
): Promise<boolean> {
  if (!encodedHash.startsWith('$argon2id$')) return false;
  return verify(encodedHash, password);
}

export function passwordNeedsRehash(encodedHash: string): boolean {
  return (
    !encodedHash.startsWith('$argon2id$') ||
    needsRehash(encodedHash, passwordOptions)
  );
}

export function parseOpaqueToken(
  value: string,
): { selector: string; verifierHash: Buffer } | null {
  if (!/^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/.test(value)) return null;
  const [selector, verifier] = value.split('.');
  if (
    Buffer.from(selector, 'base64url').toString('base64url') !== selector ||
    Buffer.from(verifier, 'base64url').toString('base64url') !== verifier
  )
    return null;
  return { selector, verifierHash: hashVerifier(verifier) };
}

export function parseOpaqueCredential(value: string): {
  selector: string;
  verifier: string;
  verifierHash: Buffer;
} | null {
  const parsed = parseOpaqueToken(value);
  if (!parsed) return null;
  const [selector, verifier] = value.split('.');
  return { selector, verifier, verifierHash: parsed.verifierHash };
}

export function deriveCsrfToken(
  kind: 'challenge' | 'session',
  credential: string,
  key: Buffer,
): string {
  const parsed = parseOpaqueCredential(credential);
  if (!parsed || key.length !== 32) throw new Error('Invalid CSRF inputs.');
  const context = Buffer.from(`salon-csrf-v1:${kind}`, 'ascii');
  const selector = Buffer.from(parsed.selector, 'ascii');
  const verifier = Buffer.from(parsed.verifier, 'ascii');
  const length = (value: Buffer) => {
    const output = Buffer.allocUnsafe(4);
    output.writeUInt32BE(value.length);
    return output;
  };
  return createHmac('sha256', key)
    .update(length(context))
    .update(context)
    .update(length(selector))
    .update(selector)
    .update(length(verifier))
    .update(verifier)
    .digest('base64url');
}

export function hashVerifier(verifier: string): Buffer {
  return createHash('sha256').update(verifier, 'ascii').digest();
}

export function equalDigest(left: Buffer, right: Buffer): boolean {
  return (
    left.length === 32 && right.length === 32 && timingSafeEqual(left, right)
  );
}

export function createOpaqueToken() {
  const selector = randomBytes(16).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  return {
    token: `${selector}.${verifier}`,
    selector,
    verifierHash: hashVerifier(verifier),
  };
}

export function createTotpSecret(): string {
  return generateSecret();
}

export function generateTotp(
  secret: string | Uint8Array,
  at: Date,
): Promise<string> {
  return generate({
    secret,
    epoch: Math.floor(at.getTime() / 1000),
    algorithm: 'sha1',
    period: 30,
    digits: 6,
  });
}

/** Returns the matching step so the caller can atomically consume it. */
export async function matchTotpStep(
  secret: string | Uint8Array,
  code: string,
  at: Date,
): Promise<number | null> {
  if (!/^[0-9]{6}$/.test(code)) return null;
  const current = Math.floor(at.getTime() / 30_000);
  if (!Number.isSafeInteger(current) || current < 0) return null;
  for (const step of [current, current - 1]) {
    if (step < 0) break;
    const expected = await generateTotp(secret, new Date(step * 30_000));
    if (timingSafeEqual(Buffer.from(code), Buffer.from(expected))) return step;
  }
  return null;
}

export interface TotpKeyring {
  currentKeyId: string;
  keys: ReadonlyMap<string, Buffer>;
}

export interface EncryptedTotpSecret {
  keyId: string;
  iv: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

export function encryptTotpSecret(
  secret: string | Uint8Array,
  identity: string,
  keyring: TotpKeyring,
): EncryptedTotpSecret {
  const keyId = keyring.currentKeyId;
  const key = keyring.keys.get(keyId);
  const bytes =
    typeof secret === 'string' && /^[A-Z2-7]{32}$/.test(secret)
      ? new ScureBase32Plugin().decode(secret)
      : secret;
  if (typeof bytes === 'string' || bytes.length !== 20 || key?.length !== 32)
    throw new Error('Invalid TOTP encryption inputs.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(totpContext(identity, keyId));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return { keyId, iv, ciphertext, authTag: cipher.getAuthTag() };
}

export function decryptTotpSecret(
  value: EncryptedTotpSecret,
  identity: string,
  keyring: TotpKeyring,
): Buffer {
  const key = keyring.keys.get(value.keyId);
  if (
    key?.length !== 32 ||
    value.iv.length !== 12 ||
    value.authTag.length !== 16 ||
    value.ciphertext.length !== 20
  ) {
    throw new Error('Invalid TOTP decryption inputs.');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, value.iv, {
    authTagLength: 16,
  });
  decipher.setAAD(totpContext(identity, value.keyId));
  decipher.setAuthTag(value.authTag);
  return Buffer.concat([decipher.update(value.ciphertext), decipher.final()]);
}

function totpContext(identity: string, keyId: string): Buffer {
  return Buffer.from(JSON.stringify(['salon-totp-v1', identity, keyId]));
}
