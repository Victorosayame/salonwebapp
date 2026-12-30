import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { authError } from '../auth/auth.errors';

export interface BookingKeyring {
  currentKeyId: string;
  keys: Map<string, Buffer>;
}
export function parseBookingKeyring(
  kid: unknown,
  encoded: unknown,
): BookingKeyring | null {
  if (!kid && !encoded) return null;
  try {
    if (
      typeof kid !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(kid) ||
      typeof encoded !== 'string'
    )
      throw new Error();
    const source: unknown = JSON.parse(encoded);
    if (
      !source ||
      typeof source !== 'object' ||
      Array.isArray(source) ||
      Object.keys(source).length > 8
    )
      throw new Error();
    const keys = new Map<string, Buffer>();
    for (const [id, value] of Object.entries(source)) {
      if (
        !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
        typeof value !== 'string' ||
        !/^[a-zA-Z0-9_-]{43}$/.test(value)
      )
        throw new Error();
      const key = Buffer.from(value, 'base64url');
      if (key.length !== 32 || key.toString('base64url') !== value)
        throw new Error();
      keys.set(id, key);
    }
    if (!keys.has(kid)) throw new Error();
    return { currentKeyId: kid, keys };
  } catch {
    throw new Error(
      'Configure GUEST_ACCESS_TOKEN_CURRENT_KID and GUEST_ACCESS_TOKEN_KEYS_JSON with a valid 32 byte keyring.',
    );
  }
}
export const fingerprint = (values: readonly unknown[]) =>
  createHash('sha256').update(JSON.stringify(values)).digest('hex');
export function bookingKey(
  value: string | undefined,
  businessId: string,
  scope: string,
  operation: string,
) {
  if (!value || value.length > 128 || !/^[A-Za-z0-9_-]+$/.test(value))
    throw authError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Provide a random base64url idempotency key.',
    );
  const decoded = Buffer.from(value, 'base64url');
  if (decoded.length < 16 || decoded.toString('base64url') !== value)
    throw authError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Provide at least 128 random bits.',
    );
  return fingerprint([businessId, scope, operation, value]);
}
export interface BookingProof {
  purpose: 'HOLD' | 'APPOINTMENT';
  businessId: string;
  subject: string;
  version: number;
  expiry: number;
  fingerprint: string | null;
}
export function signBookingProof(proof: BookingProof, ring: BookingKeyring) {
  const payload = Buffer.from(
    JSON.stringify([
      ring.currentKeyId,
      proof.purpose,
      proof.businessId,
      proof.subject,
      proof.version,
      proof.expiry,
      proof.fingerprint,
    ]),
  ).toString('base64url');
  return (
    payload +
    '.' +
    createHmac('sha256', ring.keys.get(ring.currentKeyId)!)
      .update(payload)
      .digest('base64url')
  );
}
export function verifyBookingProof(
  token: string | undefined,
  purpose: BookingProof['purpose'],
  ring: BookingKeyring,
  now = new Date(),
): BookingProof {
  const invalid = () =>
    authError(
      401,
      purpose === 'HOLD' ? 'INVALID_HOLD_TOKEN' : 'INVALID_APPOINTMENT_TOKEN',
      'Invalid access credential.',
    );
  try {
    if (
      !token ||
      token.length > 2048 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)
    )
      throw invalid();
    const [payload, signature] = token.split('.');
    const decoded: unknown = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    );
    if (!Array.isArray(decoded) || decoded.length !== 7) throw invalid();
    const [kid, kind, businessId, subject, version, expiry, hash] =
      decoded as unknown[];
    if (
      typeof kid !== 'string' ||
      kind !== purpose ||
      typeof businessId !== 'string' ||
      !/^[a-f0-9]{24}$/.test(businessId) ||
      typeof subject !== 'string' ||
      !/^[a-f0-9-]{24,64}$/.test(subject) ||
      typeof version !== 'number' ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      typeof expiry !== 'number' ||
      !Number.isSafeInteger(expiry) ||
      expiry <= now.getTime() ||
      (hash !== null &&
        (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)))
    )
      throw invalid();
    const key = ring.keys.get(kid);
    if (!key) throw invalid();
    const expected = createHmac('sha256', key).update(payload).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (
      actual.toString('base64url') !== signature ||
      Buffer.from(payload, 'base64url').toString('base64url') !== payload ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw invalid();
    return {
      purpose,
      businessId,
      subject,
      version,
      expiry,
      fingerprint: hash,
    };
  } catch {
    throw invalid();
  }
}
