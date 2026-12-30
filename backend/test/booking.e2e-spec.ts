import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import {
  AssistedBookingController,
  BookingRateGuard,
  OptionalBookingSessionGuard,
  PublicBookingController,
} from '../src/appointments/booking.controller';
import { BookingService } from '../src/appointments/booking.service';
import { AuthService } from '../src/auth/auth.service';
import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { CsrfService } from '../src/auth/csrf.service';
import { createOpaqueToken } from '../src/auth/auth.crypto';
import { authError } from '../src/auth/auth.errors';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';
import { configureHttpApplication } from '../src/http/application-setup';

describe('transactional booking HTTP boundary', () => {
  let app: NestExpressApplication;
  const credential = createOpaqueToken().token;
  const source = {
    userId: new Types.ObjectId(),
    businessId: new Types.ObjectId(),
    membershipId: new Types.ObjectId(),
    roles: ['OWNER'],
  };
  const create = jest.fn<() => Promise<unknown>>().mockResolvedValue({
    reference: 'fixture',
    status: 'PENDING_PAYMENT',
    depositRequiredKobo: 5000,
  });
  const hold = jest.fn<() => Promise<unknown>>().mockResolvedValue({
    reservationId: '00000000-0000-4000-8000-000000000000',
  });
  const enforce = jest.fn<() => Promise<void>>().mockResolvedValue();
  const intent = {
    serviceIds: [new Types.ObjectId().toHexString()],
    staffSelection: 'ANY',
    startAt: '2030-01-01T10:00:00+01:00',
  };
  const customer = { name: 'Fictional guest', phone: '+2348012345678' };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PublicBookingController, AssistedBookingController],
      providers: [
        BookingRateGuard,
        OptionalBookingSessionGuard,
        {
          provide: BookingService,
          useValue: {
            create,
            hold,
            lookup: () => ({ status: 'PENDING' }),
            release: () => ({ released: true }),
          },
        },
        {
          provide: AuthService,
          useValue: { authenticateSession: () => source },
        },
        { provide: AuthCookieService, useValue: { sessionName: 'fixture' } },
        {
          provide: CsrfService,
          useValue: {
            assertToken: (req: { headers: Record<string, string> }) => {
              if (
                req.headers['x-csrf-token'] !== 'proof' ||
                req.headers.origin !== 'https://salon.example'
              )
                throw authError(403, 'CSRF_INVALID', 'Verification failed.');
            },
          },
        },
        { provide: RateLimitService, useValue: { enforce } },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    configureHttpApplication(
      app,
      new ConfigService({
        TRUSTED_PROXY_CIDRS: [],
        FRONTEND_ORIGIN: 'https://salon.example',
      }),
    );
    await app.init();
  });
  beforeEach(() => {
    create.mockClear();
    hold.mockClear();
    enforce.mockReset().mockResolvedValue();
  });
  afterAll(async () => {
    await app?.close();
  });
  it('allows guest create and hold with strict DTOs and no mandatory account', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/public/appointment-holds')
      .set('Idempotency-Key', 'fixture-key')
      .send(intent)
      .expect(201);
    const result = await request(app.getHttpServer())
      .post('/api/v1/public/appointments')
      .set('Idempotency-Key', 'fixture-key')
      .send({ customer, intent })
      .expect(201);
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.body).toMatchObject({
      status: 'PENDING_PAYMENT',
      depositRequiredKobo: 5000,
    });
    expect(create).toHaveBeenCalledTimes(1);
  });
  it.each([
    { priceKobo: 1 },
    { status: 'CONFIRMED' },
    { businessId: 'foreign' },
    { customerUserId: new Types.ObjectId().toHexString() },
    { customer: { ...customer, secret: 'hidden' } },
    { intent: { ...intent, durationMinutes: 1 } },
  ])('rejects authoritative input manipulation %j', async (change) => {
    await request(app.getHttpServer())
      .post('/api/v1/public/appointments')
      .send({ customer, intent, ...change })
      .expect(400);
    expect(create).not.toHaveBeenCalled();
  });
  it('requires a session and CSRF for assisted creation', async () => {
    const input = { customer, intent, source: 'STAFF' };
    await request(app.getHttpServer())
      .post('/api/v1/admin/appointments')
      .send(input)
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/admin/appointments')
      .set('Cookie', 'fixture=' + credential)
      .send(input)
      .expect(403);
    await request(app.getHttpServer())
      .post('/api/v1/admin/appointments')
      .set('Cookie', 'fixture=' + credential)
      .set('Origin', 'https://salon.example')
      .set('X-CSRF-Token', 'proof')
      .send(input)
      .expect(201);
  });
  it('requires CSRF for cookie authenticated public writes and rejects malformed session cookies', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/public/appointments')
      .set('Cookie', 'fixture=invalid')
      .send({ customer, intent })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/public/appointments')
      .set('Cookie', 'fixture=' + credential)
      .send({ customer, intent })
      .expect(403);
    expect(create).not.toHaveBeenCalled();
  });
  it('sanitizes malformed JSON and rejects oversized bodies without reflecting private input', async () => {
    const bad = await request(app.getHttpServer())
      .post('/api/v1/public/appointments')
      .set('Content-Type', 'application/json')
      .send('{"private":"do-not-echo",')
      .expect(400);
    expect(JSON.stringify(bad.body)).not.toContain('do-not-echo');
    await request(app.getHttpServer())
      .post('/api/v1/public/appointments')
      .send({ customer, intent, padding: 'x'.repeat(9000) })
      .expect(413);
    expect(create).not.toHaveBeenCalled();
  });
  it('allows trusted CORS booking proof headers and refuses untrusted origins', async () => {
    const allowed = await request(app.getHttpServer())
      .options('/api/v1/public/appointments')
      .set('Origin', 'https://salon.example')
      .set('Access-Control-Request-Method', 'POST')
      .set(
        'Access-Control-Request-Headers',
        'Idempotency-Key,X-Booking-Hold-Token,X-Appointment-Access-Token',
      )
      .expect(204);
    expect(allowed.headers['access-control-allow-headers']).toContain(
      'X-Booking-Hold-Token',
    );
    const denied = await request(app.getHttpServer())
      .options('/api/v1/public/appointments')
      .set('Origin', 'https://foreign.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('runs public admission before booking services', async () => {
    enforce.mockRejectedValueOnce(
      authError(429, 'AUTH_RATE_LIMITED', 'Too many attempts.'),
    );
    await request(app.getHttpServer())
      .post('/api/v1/public/appointments')
      .send({ customer, intent })
      .expect(429);
    expect(create).not.toHaveBeenCalled();
  });
});
