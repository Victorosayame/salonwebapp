import { parseBookingKeyring } from '../appointments/booking.crypto';
import { parsePaymentConfig } from '../payments/payment.config';
import mongoose from 'mongoose';
import {
  DAY_MS,
  DEFAULT_AUTH_AUDIT_RETENTION_DAYS,
} from '../auth/audit-retention';
import { isEmail } from 'class-validator';
import {
  parseAuthRatePolicies,
  parseTrustedProxies,
} from '../rate-limit/rate-limit.config';
import type { TotpKeyring } from '../auth/auth.crypto';

export function validateEnvironment(values: Record<string, unknown>) {
  const { NODE_ENV, MONGODB_URI, FRONTEND_ORIGIN, DEFAULT_BUSINESS_SLUG } =
    values;
  const API_PORT = Number(values.API_PORT);
  const timeout = Number(values.MONGODB_SERVER_SELECTION_TIMEOUT_MS ?? 10_000);
  const autoIndex = values.MONGODB_AUTO_INDEX ?? 'false';

  if (
    NODE_ENV !== 'development' &&
    NODE_ENV !== 'test' &&
    NODE_ENV !== 'production'
  ) {
    throw new Error('NODE_ENV must be development, test or production.');
  }
  if (!Number.isInteger(API_PORT) || API_PORT < 1 || API_PORT > 65_535) {
    throw new Error('API_PORT must be an integer from 1 through 65535.');
  }
  try {
    if (typeof FRONTEND_ORIGIN !== 'string') throw new Error();
    const origin = new URL(FRONTEND_ORIGIN);
    if (
      !['http:', 'https:'].includes(origin.protocol) ||
      origin.origin !== FRONTEND_ORIGIN
    ) {
      throw new Error();
    }
  } catch {
    throw new Error('FRONTEND_ORIGIN must be an absolute HTTP(S) origin.');
  }
  if (
    NODE_ENV !== 'test' &&
    (typeof DEFAULT_BUSINESS_SLUG !== 'string' ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(DEFAULT_BUSINESS_SLUG) ||
      DEFAULT_BUSINESS_SLUG.length < 2 ||
      DEFAULT_BUSINESS_SLUG.length > 80)
  ) {
    throw new Error('DEFAULT_BUSINESS_SLUG must be a valid business slug.');
  }
  try {
    if (typeof MONGODB_URI !== 'string') throw new Error();
    new mongoose.mongo.MongoClient(MONGODB_URI);
  } catch {
    throw new Error('MONGODB_URI must be a valid MongoDB connection string.');
  }
  if (
    !Number.isSafeInteger(timeout) ||
    timeout <= 0 ||
    timeout > 2_147_483_647
  ) {
    throw new Error(
      'MONGODB_SERVER_SELECTION_TIMEOUT_MS must be a positive timeout in milliseconds.',
    );
  }
  if (autoIndex !== 'true' && autoIndex !== 'false') {
    throw new Error('MONGODB_AUTO_INDEX must be true or false.');
  }

  return {
    ...values,
    PAYMENT_CONFIG: parsePaymentConfig(values, String(FRONTEND_ORIGIN)),
    BOOKING_KEYRING: parseBookingKeyring(
      values.GUEST_ACCESS_TOKEN_CURRENT_KID,
      values.GUEST_ACCESS_TOKEN_KEYS_JSON,
    ),
    ...validateAuthMail(values, String(FRONTEND_ORIGIN)),
    API_PORT,
    MONGODB_URI,
    FRONTEND_ORIGIN,
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: timeout,
    MONGODB_AUTO_INDEX: NODE_ENV === 'development' && autoIndex === 'true',
    AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(
      values.AUTH_RATE_LIMIT_POLICIES_JSON,
    ),
    AUTH_RATE_LIMIT_HMAC_KEY: requiredAuthKey(
      values.AUTH_RATE_LIMIT_HMAC_KEY,
      'AUTH_RATE_LIMIT_HMAC_KEY',
    ),
    AUTH_CSRF_HMAC_KEY: requiredAuthKey(
      values.AUTH_CSRF_HMAC_KEY,
      'AUTH_CSRF_HMAC_KEY',
    ),
    AUTH_AUDIT_HMAC_KEY: requiredAuthKey(
      values.AUTH_AUDIT_HMAC_KEY,
      'AUTH_AUDIT_HMAC_KEY',
    ),
    AUTH_TOTP_KEYRING: parseTotpKeyring(
      values.AUTH_TOTP_CURRENT_KID,
      values.AUTH_TOTP_KEYS_JSON,
    ),
    AUTH_SESSION_IDLE_MINUTES: positiveInteger(
      values.AUTH_SESSION_IDLE_MINUTES ?? 30,
      'AUTH_SESSION_IDLE_MINUTES',
    ),
    AUTH_SESSION_ABSOLUTE_HOURS: positiveInteger(
      values.AUTH_SESSION_ABSOLUTE_HOURS ?? 12,
      'AUTH_SESSION_ABSOLUTE_HOURS',
    ),
    AUTH_AUDIT_RETENTION_DAYS: positiveInteger(
      values.AUTH_AUDIT_RETENTION_DAYS ?? DEFAULT_AUTH_AUDIT_RETENTION_DAYS,
      'AUTH_AUDIT_RETENTION_DAYS',
      DAY_MS,
    ),
    TRUSTED_PROXY_CIDRS: parseTrustedProxies(values.TRUSTED_PROXY_CIDRS),
  };
}

function validateAuthMail(
  values: Record<string, unknown>,
  frontendOrigin: string,
) {
  const provider = values.AUTH_EMAIL_PROVIDER ?? 'disabled';
  const enableRecovery = values.AUTH_PASSWORD_RECOVERY_ENABLED ?? 'false';
  const production = values.NODE_ENV === 'production';
  if (provider !== 'disabled' && provider !== 'resend')
    throw new Error('AUTH_EMAIL_PROVIDER must be disabled or resend.');
  if (enableRecovery !== 'true' && enableRecovery !== 'false')
    throw new Error('AUTH_PASSWORD_RECOVERY_ENABLED must be true or false.');
  const linkOrigin = values.AUTH_PUBLIC_FRONTEND_URL || frontendOrigin;
  const recoveryResponseMs = Number(
    values.AUTH_PASSWORD_RECOVERY_RESPONSE_MS ?? 1800,
  );
  if (
    !Number.isSafeInteger(recoveryResponseMs) ||
    recoveryResponseMs < 100 ||
    recoveryResponseMs > 5_000
  )
    throw new Error(
      'AUTH_PASSWORD_RECOVERY_RESPONSE_MS must be between 100 and 5000.',
    );
  if (
    typeof linkOrigin !== 'string' ||
    (linkOrigin !== frontendOrigin && linkOrigin !== frontendOrigin + '/') ||
    (production &&
      (provider === 'resend' || enableRecovery === 'true') &&
      !linkOrigin.startsWith('https://'))
  )
    throw new Error(
      'AUTH_PUBLIC_FRONTEND_URL must match the approved frontend origin.',
    );
  if (production && enableRecovery === 'true' && provider !== 'resend')
    throw new Error(
      'Production password recovery requires configured auth mail.',
    );
  if (provider === 'resend') {
    const from = values.AUTH_EMAIL_FROM;
    const key = values.RESEND_API_KEY;
    const sender =
      typeof from === 'string' && /^[^<>\r\n]+ <([^<>]+)>$/.exec(from);
    if (
      typeof from !== 'string' ||
      from.length > 254 ||
      /[\r\n]/.test(from) ||
      !isEmail(sender ? sender[1] : from)
    )
      throw new Error('AUTH_EMAIL_FROM must be a valid sender.');
    if (typeof key !== 'string' || !/^re_[A-Za-z0-9_-]+$/.test(key))
      throw new Error('RESEND_API_KEY must be a valid sending key.');
  }
  return {
    AUTH_EMAIL_PROVIDER: provider,
    AUTH_PUBLIC_FRONTEND_URL: new URL(linkOrigin).origin,
    AUTH_PASSWORD_RECOVERY_RESPONSE_MS: recoveryResponseMs,
    AUTH_PASSWORD_RECOVERY_ENABLED: production
      ? enableRecovery === 'true'
      : enableRecovery === 'true' || values.NODE_ENV === 'test',
  };
}

function requiredAuthKey(raw: unknown, name: string): Buffer {
  if (typeof raw === 'string' && /^[A-Za-z0-9_-]{43}$/.test(raw)) {
    const key = Buffer.from(raw, 'base64url');
    if (key.length === 32 && key.toString('base64url') === raw) return key;
  }
  throw new Error(`${name} must be a base64url encoded 32 byte key.`);
}

function positiveInteger(
  raw: unknown,
  name: string,
  unitMs = 3_600_000,
): number {
  const value = Number(raw);
  if (
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value * unitMs > Number.MAX_SAFE_INTEGER / 2
  )
    throw new Error(`${name} must be a positive integer.`);
  return value;
}

function parseTotpKeyring(current: unknown, encoded: unknown): TotpKeyring {
  if (typeof current !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(current))
    throw new Error('AUTH_TOTP_CURRENT_KID must be a valid key identifier.');
  let source: unknown;
  try {
    source = typeof encoded === 'string' ? JSON.parse(encoded) : undefined;
  } catch {
    throw new Error('AUTH_TOTP_KEYS_JSON must be valid JSON.');
  }
  if (!source || Array.isArray(source) || typeof source !== 'object')
    throw new Error('AUTH_TOTP_KEYS_JSON must be a JSON object.');
  const keys = new Map<string, Buffer>();
  for (const [keyId, raw] of Object.entries(source)) {
    keys.set(keyId, requiredAuthKey(raw, `AUTH_TOTP_KEYS_JSON.${keyId}`));
  }
  if (!keys.has(current))
    throw new Error('AUTH_TOTP_CURRENT_KID must exist in AUTH_TOTP_KEYS_JSON.');
  return { currentKeyId: current, keys };
}
