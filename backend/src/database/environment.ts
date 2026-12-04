import mongoose from 'mongoose';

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
  };
}
