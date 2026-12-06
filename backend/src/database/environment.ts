import mongoose from 'mongoose';
import {
  parseAuthRatePolicies,
  parseTrustedProxies,
} from '../rate-limit/rate-limit.config';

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
    API_PORT,
    MONGODB_URI,
    FRONTEND_ORIGIN,
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: timeout,
    MONGODB_AUTO_INDEX: NODE_ENV === 'development' && autoIndex === 'true',
    AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(
      values.AUTH_RATE_LIMIT_POLICIES_JSON,
    ),
    AUTH_RATE_LIMIT_HMAC_KEY: optionalAuthKey(values.AUTH_RATE_LIMIT_HMAC_KEY),
    TRUSTED_PROXY_CIDRS: parseTrustedProxies(values.TRUSTED_PROXY_CIDRS),
  };
}

function optionalAuthKey(raw: unknown): Buffer | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw === 'string' && /^[A-Za-z0-9_-]{43}$/.test(raw)) {
    const key = Buffer.from(raw, 'base64url');
    if (key.length === 32 && key.toString('base64url') === raw) return key;
  }
  throw new Error(
    'AUTH_RATE_LIMIT_HMAC_KEY must be a base64url encoded 32 byte key.',
  );
}
