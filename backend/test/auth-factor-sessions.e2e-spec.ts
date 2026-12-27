import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import { AuthController } from '../src/auth/auth.controller';
import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { createOpaqueToken, deriveCsrfToken } from '../src/auth/auth.crypto';
import {
  AuthBootstrapGuard,
  CsrfGuard,
  SessionAuthGuard,
} from '../src/auth/auth.guards';
import { AuthService } from '../src/auth/auth.service';
import { CsrfService } from '../src/auth/csrf.service';
import { PasswordAudit } from '../src/auth/password-audit';
import {
  SessionAdministrationController,
  SessionAdministrationFilter,
} from '../src/auth/session-administration.controller';
import { SessionAdministrationService } from '../src/auth/session-administration.service';
import { configureHttpApplication } from '../src/http/application-setup';
import { parseAuthRatePolicies } from '../src/rate-limit/rate-limit.config';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../src/rate-limit/rate-limit.store';

describe('Phase 5 HTTP boundary', () => {
  const origin = 'https://salon.example';
  const key = Buffer.alloc(32, 21);
  const userId = new Types.ObjectId();
  const caller = createOpaqueToken();
  const proof = createOpaqueToken();
  const replacement = createOpaqueToken();
  const expiresAt = new Date(Date.now() + 300_000);
  const sessionCookie = '__Host-salon_session=' + caller.token;
  const challengeCookie = '__Host-salon_auth_challenge=' + proof.token;
  const sessionCsrf = deriveCsrfToken('session', caller.token, key);
  const challengeCsrf = deriveCsrfToken('challenge', proof.token, key);
  const config = new ConfigService({
    NODE_ENV: 'production',
    FRONTEND_ORIGIN: origin,
    TRUSTED_PROXY_CIDRS: [],
    AUTH_CSRF_HMAC_KEY: key,
    AUTH_RATE_LIMIT_HMAC_KEY: key,
    AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(undefined),
  });
  const auth = {
    authenticateSession: jest.fn(),
    totpRateLimitSubject: jest.fn(),
    redeemRecoveryCode: jest.fn<AuthService['redeemRecoveryCode']>(),
    getCsrfForCredential: jest.fn<AuthService['getCsrfForCredential']>(),
  };
  const service = {
    list: jest.fn<SessionAdministrationService['list']>(),
    regenerate: jest.fn<SessionAdministrationService['regenerate']>(),
    revoke: jest.fn<SessionAdministrationService['revoke']>(),
    reauthenticate: jest.fn<SessionAdministrationService['reauthenticate']>(),
  };
  const admit = jest.fn<RateLimitStore['admit']>();
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());
  const post = (
    path: string,
    body: object,
    cookie = sessionCookie,
    csrf = sessionCsrf,
  ) =>
    http()
      .post('/api/v1/auth' + path)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .send(body);
  const revoke = (path: string) =>
    http()
      .delete('/api/v1' + path)
      .set('Cookie', sessionCookie)
      .set('Origin', origin)
      .set('X-CSRF-Token', sessionCsrf)
      .send({});

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController, SessionAdministrationController],
      providers: [
        AuthCookieService,
        CsrfService,
        AuthBootstrapGuard,
        CsrfGuard,
        SessionAuthGuard,
        RateLimitService,
        SessionAdministrationFilter,
        { provide: ConfigService, useValue: config },
        { provide: AuthService, useValue: auth },
        {
          provide: PasswordAudit,
          useValue: { capture: jest.fn(), record: () => Promise.resolve() },
        },
        { provide: SessionAdministrationService, useValue: service },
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
    auth.authenticateSession.mockReturnValue(Promise.resolve({ userId }));
    auth.totpRateLimitSubject.mockReturnValue(
      Promise.resolve(userId.toHexString()),
    );
  });

  afterAll(async () => app.close());

  it('exchanges only the challenge credential and selects CSRF explicitly with both cookies (P5-01, P5-02, P5-13)', async () => {
    auth.redeemRecoveryCode.mockResolvedValue({
      token: replacement.token,
      expiresAt,
      csrfToken: 'replacement-csrf',
    });
    auth.getCsrfForCredential.mockResolvedValue({
      csrfToken: challengeCsrf,
      expiresAt,
    });
    const both = sessionCookie + '; ' + challengeCookie;
    await post(
      '/2fa/recovery',
      { recoveryCode: 'fictional' },
      both,
      sessionCsrf,
    ).expect(403);
    const result = await post(
      '/2fa/recovery',
      { recoveryCode: 'fictional' },
      both,
      challengeCsrf,
    ).expect(202, {
      next: 'REPLACE_TOTP',
      challengeExpiresAt: expiresAt.toISOString(),
      csrfToken: 'replacement-csrf',
    });
    expect(result.headers['set-cookie']).toEqual([
      expect.stringContaining('__Host-salon_auth_challenge='),
    ]);
    await http()
      .get('/api/v1/auth/csrf?kind=challenge')
      .set('Cookie', both)
      .expect(200);
    expect(auth.getCsrfForCredential).toHaveBeenLastCalledWith(
      'challenge',
      proof.token,
    );
    await http().get('/api/v1/auth/csrf').set('Cookie', both).expect(200);
    expect(auth.getCsrfForCredential).toHaveBeenLastCalledWith(
      'session',
      caller.token,
    );
    await http()
      .get('/api/v1/auth/csrf?kind=session')
      .set('Cookie', both)
      .expect(400);
  });

  it('retains empty revocation responses and clears cookies only for the caller (P5-08, P5-09)', async () => {
    const id = new Types.ObjectId().toHexString();
    service.revoke
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    const other = await revoke('/auth/sessions/' + id).expect(204, '');
    expect(other.headers['set-cookie']).toBeUndefined();
    const current = await revoke('/auth/sessions/' + id).expect(204, '');
    expect(current.headers['set-cookie']).toEqual([
      expect.stringContaining('__Host-salon_session=;'),
      expect.stringContaining('__Host-salon_auth_challenge=;'),
    ]);
    await revoke('/admin/sessions/' + id).expect(204, '');
    await revoke('/admin/memberships/' + id + '/sessions').expect(204, '');
    await post('/sessions/revoke-others', {}).expect(204, '');
  });

  it('bounds the inventory and does not touch the caller idle clock (P5-07)', async () => {
    service.list.mockResolvedValue({
      items: [],
      currentSessionId: 'fixture',
      nextCursor: null,
    });
    await http()
      .get('/api/v1/auth/sessions?limit=101')
      .set('Cookie', sessionCookie)
      .expect(400);
    await http()
      .get('/api/v1/auth/sessions?limit=1')
      .set('Cookie', sessionCookie)
      .expect('Cache-Control', 'no-store')
      .expect(200, {
        items: [],
        currentSessionId: 'fixture',
        nextCursor: null,
      });
    expect(auth.authenticateSession).toHaveBeenCalledWith(caller.token, false);
    expect(service.list).toHaveBeenCalledWith(
      { userId },
      caller.token,
      1,
      undefined,
    );
  });

  it('rejects malformed, cross-origin and limited writes without invoking the mutation (P5-11)', async () => {
    await post('/reauthenticate', { password: 'fixture', code: 123456 }).expect(
      400,
    );
    await post('/2fa/recovery-codes/regenerate', { extra: true }).expect(400);
    await post('/sessions/revoke-others', {})
      .set('Origin', 'https://foreign.example')
      .expect(403);
    await revoke('/admin/sessions/' + userId.toHexString())
      .send({ oversized: 'x'.repeat(8192) })
      .expect(413);
    admit.mockResolvedValue(false);
    await post('/reauthenticate', { password: 'fixture' })
      .expect('Retry-After', /^\d+$/)
      .expect(429);
    expect(service.reauthenticate).not.toHaveBeenCalled();
    expect(service.revoke).not.toHaveBeenCalled();
  });
});
