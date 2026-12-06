import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';

import { rateLimitModel, type RateLimitBucket } from './rate-limit.schema';
import type { RateLimitAdmission, RateLimitStore } from './rate-limit.store';

@Injectable()
export class MongoRateLimitStore implements RateLimitStore {
  constructor(
    @InjectModel(rateLimitModel)
    private readonly buckets: Model<RateLimitBucket>,
  ) {}

  async admit({
    purpose,
    keyHash,
    windowStartedAt,
    expiresAt,
    now,
    limit,
  }: RateLimitAdmission): Promise<boolean> {
    if (now < windowStartedAt || now >= expiresAt) return false;
    const identity = { purpose, keyHash, windowStartedAt };
    const eligible = {
      ...identity,
      expiresAt: { $eq: expiresAt, $gt: now },
      count: { $lt: limit },
    };
    const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt } };
    try {
      const result = await this.buckets.updateOne(eligible, update, {
        upsert: true,
      });
      return result.modifiedCount === 1 || result.upsertedCount === 1;
    } catch (error) {
      if (!isBucketCollision(error)) throw error;
      // The row was created concurrently or the cap rejected the upsert.
      const result = await this.buckets.updateOne(eligible, {
        $inc: { count: 1 },
      });
      return result.modifiedCount === 1;
    }
  }
}

function isBucketCollision(error: unknown): boolean {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    error.code !== 11000 ||
    !('keyPattern' in error) ||
    typeof error.keyPattern !== 'object' ||
    !error.keyPattern
  )
    return false;
  return (
    Object.keys(error.keyPattern).join(',') ===
    'purpose,keyHash,windowStartedAt'
  );
}
