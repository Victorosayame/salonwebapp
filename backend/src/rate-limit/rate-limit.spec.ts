import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { MongoRateLimitStore } from './mongo-rate-limit.store';
import {
  networkSubject,
  parseAuthRatePolicies,
  parseTrustedProxies,
} from './rate-limit.config';
import { RateLimitService } from './rate-limit.service';
import type { RateLimitAdmission, RateLimitStore } from './rate-limit.store';

const config = new ConfigService({
  AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(undefined),
  AUTH_RATE_LIMIT_HMAC_KEY: Buffer.alloc(32, 6),
});

describe('rate limit policies (covers AC-12, AC-13)', () => {
  afterEach(() => jest.useRealTimers());

  it('configures separate endpoint, account and IP budgets', () => {
    const policies = parseAuthRatePolicies(
      '{"login":{"ipLimit":20,"windowSeconds":120}}',
    );
    expect(policies.login).toEqual({
      ipLimit: 20,
      accountLimit: 5,
      windowSeconds: 120,
    });
    expect(policies.registration.ipLimit).toBe(3);
    expect(policies.passwordRecovery.windowSeconds).toBe(900);
    expect(policies.emailVerificationResend.windowSeconds).toBe(900);
    expect(policies.totpVerification.accountLimit).toBe(5);
    expect(policies.recoveryCodeVerification.accountLimit).toBe(5);
    expect(policies.invitationCreation.windowSeconds).toBe(3600);
    expect(() => parseAuthRatePolicies('{"login":{"ipLimit":0}}')).toThrow();
  });

  it('normalizes address prefixes and rejects blanket proxy trust', () => {
    expect(networkSubject('192.0.2.20')).toBe(
      networkSubject('::ffff:192.0.2.99'),
    );
    expect(networkSubject('2001:db8::a')).toBe(
      networkSubject('2001:0db8:0:0:0:0:0:b'),
    );
    expect(networkSubject('2001:db8::a')).not.toBe(
      networkSubject('2001:db8:0:1::a'),
    );
    expect(parseTrustedProxies('')).toEqual([]);
    expect(parseTrustedProxies('192.0.2.2,2001:db8::/64')).toEqual([
      '192.0.2.2',
      '2001:db8::/64',
    ]);
    expect(() => parseTrustedProxies('0.0.0.0/0')).toThrow();
  });

  it('charges IP first and denies a saturated account with the remaining seconds', async () => {
    jest.useFakeTimers({ now: new Date('2026-01-01T00:00:10.250Z') });
    const admit = jest
      .fn<RateLimitStore['admit']>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const limiter = new RateLimitService({ admit }, config);
    const setHeader = jest.fn();
    const request = { ip: '192.0.2.5', socket: {} } as Parameters<
      typeof limiter.enforce
    >[1];
    const result = limiter.enforce(
      'login',
      request,
      { setHeader },
      ' Owner@Example.test ',
    );
    await expect(result).rejects.toMatchObject({
      status: 429,
      response: { code: 'AUTH_RATE_LIMITED' },
    });
    expect(setHeader).toHaveBeenCalledWith('Retry-After', 50);
    expect(admit.mock.calls.map(([value]) => value.purpose)).toEqual([
      'login:ip:60',
      'login:account:60',
    ]);
    expect(admit.mock.calls[1][0].keyHash.length).toBe(32);
    expect(JSON.stringify(admit.mock.calls)).not.toContain('example.test');
  });

  it('skips account admission on an IP rejection and fails closed if the store throws', async () => {
    const admit = jest
      .fn<RateLimitStore['admit']>()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('database details'));
    const limiter = new RateLimitService({ admit }, config);
    const request = { ip: '192.0.2.5', socket: {} } as Parameters<
      typeof limiter.enforce
    >[1];
    await expect(
      limiter.enforce('login', request, { setHeader: jest.fn() }, 'user'),
    ).rejects.toMatchObject({ status: 429 });
    expect(admit).toHaveBeenCalledTimes(1);
    await expect(
      limiter.enforce('login', request, { setHeader: jest.fn() }),
    ).rejects.toMatchObject({
      status: 503,
      response: { code: 'AUTH_DEPENDENCY_UNAVAILABLE' },
    });
  });
});

describe('MongoDB counter commands (covers AC-12)', () => {
  it('admits the first insert, bounds duplicate retry and refuses expired buckets', async () => {
    const updateOne = jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValueOnce({ upsertedCount: 1 })
      .mockRejectedValueOnce({
        code: 11000,
        keyPattern: { purpose: 1, keyHash: 1, windowStartedAt: 1 },
      })
      .mockResolvedValueOnce({ modifiedCount: 0 });
    const store = new MongoRateLimitStore({ updateOne } as never);
    const input: RateLimitAdmission = {
      purpose: 'login:ip:60',
      keyHash: Buffer.alloc(32),
      limit: 2,
      windowStartedAt: new Date(0),
      now: new Date(1000),
      expiresAt: new Date(60_000),
    };
    await expect(store.admit(input)).resolves.toBe(true);
    await expect(store.admit(input)).resolves.toBe(false);
    await expect(store.admit({ ...input, now: input.expiresAt })).resolves.toBe(
      false,
    );
    expect(updateOne).toHaveBeenCalledTimes(3);
    expect(updateOne.mock.calls[0][0]).toMatchObject({
      count: { $lt: 2 },
      expiresAt: { $gt: input.now },
    });
    expect(updateOne.mock.calls[2]).toHaveLength(2);
  });
});
