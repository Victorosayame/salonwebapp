import { Schema, type InferSchemaType } from 'mongoose';

export const rateLimitModel = 'RateLimitBucket';
export const rateLimitBucketIndex = 'auth_rate_limit_window_unique';
export const RateLimitSchema = new Schema(
  {
    purpose: { type: String, required: true, maxlength: 100 },
    keyHash: {
      type: Buffer,
      required: true,
      select: false,
      validate: (hash: Buffer) => hash.length === 32,
    },
    windowStartedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    count: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    schemaVersion: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
      validate: Number.isSafeInteger,
    },
  },
  {
    collection: 'authRateLimits',
    strict: 'throw',
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
  },
);
RateLimitSchema.index(
  { purpose: 1, keyHash: 1, windowStartedAt: 1 },
  { unique: true, name: rateLimitBucketIndex },
);
RateLimitSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, name: 'auth_rate_limit_expiry_ttl' },
);

export type RateLimitBucket = InferSchemaType<typeof RateLimitSchema>;
