import { jest } from '@jest/globals';
import { inspect } from 'node:util';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';

import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { AuthController } from '../src/auth/auth.controller';
import { createOpaqueToken, deriveCsrfToken } from '../src/auth/auth.crypto';
import { invalidCredentials } from '../src/auth/auth.errors';
import {
  AuthBootstrapGuard,
  CsrfGuard,
  SessionAuthGuard,
} from '../src/auth/auth.guards';
import { AuthService } from '../src/auth/auth.service';
import type { AuthenticatedContext } from '../src/auth/auth.types';
import { CsrfService } from '../src/auth/csrf.service';
import { configureHttpApplication } from '../src/http/application-setup';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';

describe('Phase 2 authentication HTTP contracts', () => {
  const origin = 'https://salon.example';
  const csrfKey = Buffer.alloc(32, 21);
  const challenge = createOpaqueToken();
  const session = createOpaqueToken();
  const now = new Date('2026-12-06T12:00:00.000Z');
  const expiresAt = new Date('2026-12-06T12:30:00.000Z');
  const context: AuthenticatedContext = {
    userId: new Types.ObjectId('64b000000000000000000001'),
    businessId: new Types.ObjectId('64b000000000000000000002'),
    membershipId: new Types.ObjectId('64b000000000000000000003'),
    roles: [],
    user: {
      id: '64b000000000000000000001',
      displayName: 'Fictional Owner',
      email: 'owner@example.test',
      emailVerifiedAt: now.toISOString(),
    },
    currentMembership: {
      id: '64b000000000000000000003',
      businessId: '64b000000000000000000002',
      businessName: 'Fictional Salon',
      businessSlug: 'fictional-salon',
      roles: [],
      status: 'ACTIVE' as never,
    },
    activeMemberships: [],
    session: {
      id: '64b000000000000000000004',
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    },
  };
  context.activeMemberships = [context.currentMembership];

  const auth = {
    createPreAuthChallenge: jest.fn(() =>
      Promise.resolve({
        token: challenge.token,
        expiresAt,
        csrfToken: deriveCsrfToken('challenge', challenge.token, csrfKey),
      }),
    ),
    getCsrfForCredential: jest.fn(() =>
      Promise.resolve({
        csrfToken: deriveCsrfToken('session', session.token, csrfKey),
        expiresAt,
      }),
    ),
    login: jest.fn(() =>
      Promise.resolve({
        token: session.token,
        expiresAt,
        csrfToken: deriveCsrfToken('session', session.token, csrfKey),
        context,
      }),
    ),
    verifyTotp: jest.fn(),
    authenticateSession: jest.fn(() => Promise.resolve(context)),
    logout: jest.fn(() => Promise.resolve()),
  };
  const limiter = {
    enforce: jest.fn(() => Promise.resolve()),
  };
  const captureLog = jest.fn<(...values: unknown[]) => void>();
  let app: NestExpressApplication;

  beforeAll(async () => {
    const config = new ConfigService({
      NODE_ENV: 'production',
      FRONTEND_ORIGIN: origin,
      AUTH_CSRF_HMAC_KEY: csrfKey,
      TRUSTED_PROXY_CIDRS: [],
    });
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: AuthService, useValue: auth },
        { provide: RateLimitService, useValue: limiter },
        AuthCookieService,
        CsrfService,
        AuthBootstrapGuard,
        CsrfGuard,
        SessionAuthGuard,
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.useLogger({ log: captureLog, error: captureLog, warn: captureLog });
    configureHttpApplication(app, config);
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    auth.createPreAuthChallenge.mockResolvedValue({
      token: challenge.token,
      expiresAt,
      csrfToken: deriveCsrfToken('challenge', challenge.token, csrfKey),
    });
    auth.login.mockResolvedValue({
      token: session.token,
      expiresAt,
      csrfToken: deriveCsrfToken('session', session.token, csrfKey),
      context,
    });
    auth.authenticateSession.mockResolvedValue(context);
    auth.logout.mockResolvedValue();
    limiter.enforce.mockResolvedValue();
  });

  afterAll(async () => app.close());

  it('bootstraps CSRF with a production secure HTTP only challenge cookie', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/csrf')
      .set('Origin', origin)
      .send({})
      .expect(200);

    expect(response.body).toEqual({
      csrfToken: deriveCsrfToken('challenge', challenge.token, csrfKey),
      expiresAt: expiresAt.toISOString(),
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']?.[0]).toContain(
      '__Host-salon_auth_challenge=',
    );
    expect(response.headers['set-cookie']?.[0]).toContain('HttpOnly');
    expect(response.headers['set-cookie']?.[0]).toContain('Secure');
    expect(response.headers['set-cookie']?.[0]).toContain('SameSite=Lax');
  });

  it('rejects CSRF bootstrap from a cross origin caller', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/csrf')
      .set('Origin', 'https://attacker.example')
      .send({})
      .expect(403);

    expect(response.body).toMatchObject({ code: 'CSRF_INVALID' });
    expect(response.headers).not.toHaveProperty('access-control-allow-origin');
    expect(auth.createPreAuthChallenge).not.toHaveBeenCalled();
  });

  it('rejects an oversized authentication JSON body before inspecting credentials', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/csrf')
      .set('Origin', origin)
      .send({ oversized: 'x'.repeat(8192) })
      .expect(413);
    expect(auth.createPreAuthChallenge).not.toHaveBeenCalled();
  });

  it('logs in with a matching cookie and request token without exposing the session token', async () => {
    const csrf = deriveCsrfToken('challenge', challenge.token, csrfKey);
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('Cookie', `__Host-salon_auth_challenge=${challenge.token}`)
      .send({ email: '  OWNER@EXAMPLE.TEST ', password: 'valid password' })
      .expect(200);

    expect(auth.login).toHaveBeenCalledWith(
      'owner@example.test',
      'valid password',
      challenge.token,
      expect.anything(),
    );
    expect(response.body).toMatchObject({
      user: context.user,
      currentMembership: context.currentMembership,
      session: context.session,
    });
    expect(response.text).not.toContain(session.token);
    expect(String(response.headers['set-cookie'])).toContain(
      '__Host-salon_session=',
    );
  });

  it.each([
    ['missing token', undefined],
    ['invalid token', Buffer.alloc(32, 4).toString('base64url')],
  ])('rejects login with a %s', async (_caseName, token) => {
    let call = request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .set('Cookie', `__Host-salon_auth_challenge=${challenge.token}`);
    if (token) call = call.set('X-CSRF-Token', token);
    const response = await call
      .send({ email: 'owner@example.test', password: 'valid password' })
      .expect(403);
    expect(response.body).toMatchObject({ code: 'CSRF_INVALID' });
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('returns the same generic authentication failure for invalid credentials', async () => {
    auth.login.mockRejectedValueOnce(invalidCredentials());
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .set(
        'X-CSRF-Token',
        deriveCsrfToken('challenge', challenge.token, csrfKey),
      )
      .set('Cookie', `__Host-salon_auth_challenge=${challenge.token}`)
      .send({ email: 'unknown@example.test', password: 'wrong password' })
      .expect(401);
    expect(response.body).toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email or password.',
    });
    expect(response.body).toHaveProperty('requestId');
  });

  it('maps an internal login error without logging or returning fixture credentials', async () => {
    const password = 'Fictional private login password';
    const csrf = deriveCsrfToken('challenge', challenge.token, csrfKey);
    const secrets = [password, csrf, challenge.token, session.token];
    auth.login.mockRejectedValueOnce(new Error(secrets.join(' ')));

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', origin)
      .set('X-CSRF-Token', csrf)
      .set('Cookie', `__Host-salon_auth_challenge=${challenge.token}`)
      .send({ email: 'owner@example.test', password })
      .expect(503);

    expect(response.body).toMatchObject({
      code: 'AUTH_DEPENDENCY_UNAVAILABLE',
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie']).toBeUndefined();
    const output =
      response.text + inspect(captureLog.mock.calls, { depth: null });
    expect(secrets.some((value) => output.includes(value))).toBe(false);
  });

  it('uses the session guard for current authentication and excludes persistence secrets', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `__Host-salon_session=${session.token}`)
      .expect(200);
    expect(response.body).toEqual({
      user: context.user,
      currentMembership: context.currentMembership,
      activeMemberships: context.activeMemberships,
      session: context.session,
    });
    expect(response.text).not.toMatch(/passwordHash|verifierHash|token/i);
  });

  it('revokes the session on logout and clears its cookie', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .set('Origin', origin)
      .set('X-CSRF-Token', deriveCsrfToken('session', session.token, csrfKey))
      .set('Cookie', `__Host-salon_session=${session.token}`)
      .send({})
      .expect(204);
    expect(auth.logout).toHaveBeenCalledWith(session.token, expect.anything());
    expect(String(response.headers['set-cookie'])).toContain(
      '__Host-salon_session=;',
    );
  });

  it('rejects an unauthenticated current-session request', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .expect(401);
    expect(response.body).toMatchObject({ code: 'AUTHENTICATION_REQUIRED' });
  });
});
