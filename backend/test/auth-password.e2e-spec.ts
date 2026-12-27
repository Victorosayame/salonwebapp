import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { createOpaqueToken, deriveCsrfToken } from '../src/auth/auth.crypto';
import { authError, authenticationRequired } from '../src/auth/auth.errors';
import { AuthService } from '../src/auth/auth.service';
import { CsrfService } from '../src/auth/csrf.service';
import { PasswordAudit } from '../src/auth/password-audit';
import {
  PasswordController,
  PasswordExceptionFilter,
} from '../src/auth/password.controller';
import { PasswordService } from '../src/auth/password.service';
import { configureHttpApplication } from '../src/http/application-setup';
import { parseAuthRatePolicies } from '../src/rate-limit/rate-limit.config';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../src/rate-limit/rate-limit.store';

describe('Phase 4 HTTP boundary', () => {
  const origin = 'https://salon.example';
  const key = Buffer.alloc(32, 11);
  const issued = createOpaqueToken();
  const config = new ConfigService({
    NODE_ENV: 'production',
    FRONTEND_ORIGIN: origin,
    TRUSTED_PROXY_CIDRS: [],
    AUTH_CSRF_HMAC_KEY: key,
    AUTH_PASSWORD_RECOVERY_ENABLED: true,
    AUTH_RATE_LIMIT_HMAC_KEY: key,
    AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(undefined),
  });
  const service = {
    forgot: jest.fn<PasswordService['forgot']>(),
    verify: jest.fn<PasswordService['verify']>(),
    reset: jest.fn<PasswordService['reset']>(),
    change: jest.fn<PasswordService['change']>(),
  };
  const audit = {
    capture: jest.fn(),
    record: jest.fn<PasswordAudit['record']>(),
  };
  const admit = jest.fn<RateLimitStore['admit']>();
  const authenticateSession = jest.fn((credential: string) => {
    if (credential !== issued.token)
      return Promise.reject(authenticationRequired());
    return Promise.resolve({ userId: new Types.ObjectId() });
  });
  const base = '/api/v1/auth';
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PasswordController],
      providers: [
        PasswordExceptionFilter,
        AuthCookieService,
        CsrfService,
        RateLimitService,
        { provide: ConfigService, useValue: config },
        { provide: AuthService, useValue: { authenticateSession } },
        { provide: PasswordService, useValue: service },
        { provide: PasswordAudit, useValue: audit },
        { provide: RATE_LIMIT_STORE, useValue: { admit } },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    configureHttpApplication(app, config);
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    admit.mockResolvedValue(true);
    audit.record.mockResolvedValue(undefined);
    config.set('AUTH_PASSWORD_RECOVERY_ENABLED', true);
  });
  afterAll(async () => app.close());

  it('returns the exact generic forgot response for valid addresses (P4-1)', async () => {
    for (const email of ['KNOWN@example.test', 'absent@example.test']) {
      await http()
        .post(base + '/forgot-password')
        .send({ email })
        .expect('Cache-Control', 'no-store')
        .expect(202, {
          message: 'If password reset is available, you will receive an email.',
        });
    }
    expect(service.forgot).toHaveBeenCalledWith(
      'known@example.test',
      undefined,
    );
  });

  it('does not accept recovery link visits as proof operations (P4-5)', async () => {
    await http().get('/reset-password').expect(404);
    await http()
      .head(base + '/reset-password/verify')
      .expect(404);
    expect(admit).not.toHaveBeenCalled();
    expect(service.verify).not.toHaveBeenCalled();
    expect(service.reset).not.toHaveBeenCalled();
  });

  it('shares verify and reset quotas and charges network before selector (P4-5, P4-12)', async () => {
    const token = issued.token;
    await http()
      .post(base + '/reset-password/verify')
      .send({ token })
      .expect(204);
    await http()
      .post(base + '/reset-password')
      .send({ token, newPassword: 'a valid new password' })
      .expect(204);
    const buckets = admit.mock.calls.map(([value]) => value);
    expect(buckets.map(({ purpose, limit }) => [purpose, limit])).toEqual([
      ['passwordResetTokenAttempt:ip:900', 30],
      ['passwordResetTokenAttempt:account:900', 5],
      ['passwordResetTokenAttempt:ip:900', 30],
      ['passwordResetTokenAttempt:account:900', 5],
    ]);
    expect(buckets[1].keyHash).toEqual(buckets[3].keyHash);
    admit.mockResolvedValue(false);
    await http()
      .post(base + '/reset-password')
      .send({ token, newPassword: 'a valid new password' })
      .expect('Retry-After', /^\d+$/)
      .expect(429);
    expect(service.reset).toHaveBeenCalledTimes(1);
  });

  it('charges malformed proof shapes to the network alone and fails closed on outage (P4-12)', async () => {
    await http()
      .post(base + '/reset-password/verify')
      .send({ token: null })
      .expect(400);
    expect(admit).toHaveBeenCalledTimes(1);
    admit.mockRejectedValueOnce(new Error('private store error'));
    const response = await http()
      .post(base + '/reset-password/verify')
      .send({ token: issued.token })
      .expect(503);
    expect(response.body).toMatchObject({
      code: 'AUTH_DEPENDENCY_UNAVAILABLE',
    });
    expect(response.text).not.toContain('private store error');
  });

  it('validates session, Origin and CSRF and clears both cookies only after success (P4-9, P4-10)', async () => {
    const payload = {
      currentPassword: 'original fixture password',
      newPassword: 'a valid new password',
    };
    const cookie = '__Host-salon_session=' + issued.token;
    const csrf = deriveCsrfToken('session', issued.token, key);
    await http()
      .post(base + '/change-password')
      .send(payload)
      .expect(401);
    await http()
      .post(base + '/change-password')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send(payload)
      .expect(403);
    await http()
      .post(base + '/change-password')
      .set('Origin', 'https://foreign.example')
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send(payload)
      .expect(403);
    const change = () =>
      http()
        .post(base + '/change-password')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .send(payload);
    service.change.mockRejectedValueOnce(
      authError(
        401,
        'REAUTHENTICATION_FAILED',
        'Could not verify your current credentials.',
      ),
    );
    const failure = await change().expect(401);
    expect(failure.headers['set-cookie']).toBeUndefined();
    const success = await change().expect(204);
    expect(success.text).toBe('');
    expect(success.headers['set-cookie']).toEqual([
      expect.stringMatching(
        /^__Host-salon_session=; Path=\/; Expires=.*HttpOnly; Secure; SameSite=Lax$/,
      ),
      expect.stringMatching(
        /^__Host-salon_auth_challenge=; Path=\/; Expires=.*HttpOnly; Secure; SameSite=Lax$/,
      ),
    ]);
  });

  it('keeps public recovery unavailable until explicitly enabled in production', async () => {
    config.set('AUTH_PASSWORD_RECOVERY_ENABLED', false);
    await http()
      .post(base + '/forgot-password')
      .send({ email: 'known@example.test' })
      .expect(404);
    expect(service.forgot).not.toHaveBeenCalled();
  });
});
