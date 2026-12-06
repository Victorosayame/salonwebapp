export const RATE_LIMIT_STORE = Symbol('RATE_LIMIT_STORE');

export interface RateLimitAdmission {
  purpose: string;
  keyHash: Buffer;
  windowStartedAt: Date;
  expiresAt: Date;
  now: Date;
  limit: number;
}

export interface RateLimitStore {
  /** Takes one slot atomically. False means no slot was taken. */
  admit(bucket: RateLimitAdmission): Promise<boolean>;
}
