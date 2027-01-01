import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import {
  PaymentsController,
  PaymentRateGuard,
  PaymentWebhookController,
} from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { OptionalBookingSessionGuard } from '../src/appointments/booking.controller';
import { AuthService } from '../src/auth/auth.service';
import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { CsrfService } from '../src/auth/csrf.service';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';
import { configureHttpApplication } from '../src/http/application-setup';
import { createOpaqueToken } from '../src/auth/auth.crypto';
import { authError } from '../src/auth/auth.errors';

describe('deposit payment HTTP boundary', () => {
  let app: NestExpressApplication;
  const initialize = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValue({ status: 'PENDING' });
  const status = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValue({ paidKobo: 0 });
  const webhook = jest
    .fn<(raw: Buffer, signature?: string) => Promise<void>>()
    .mockImplementation((_raw, signature) => {
      if (signature !== 'fixture-signature')
        return Promise.reject(
          authError(401, 'INVALID_PAYMENT_SIGNATURE', 'Invalid signature.'),
        );
      return Promise.resolve();
    });
  const enforce = jest.fn<() => Promise<void>>().mockResolvedValue();
  const config = new ConfigService({
    TRUSTED_PROXY_CIDRS: [],
    FRONTEND_ORIGIN: 'https://salon.example.test',
    AUTH_CSRF_HMAC_KEY: Buffer.alloc(32, 7),
  });
  const csrf = new CsrfService(config);
  const credential = createOpaqueToken().token;
  const body = {
    appointmentReference: 'a'.repeat(32),
    depositSelection: 'REQUIRED',
  };
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [PaymentsController, PaymentWebhookController],
      providers: [
        PaymentRateGuard,
        OptionalBookingSessionGuard,
        { provide: ConfigService, useValue: config },
        { provide: PaymentsService, useValue: { initialize, status, webhook } },
        { provide: CsrfService, useValue: csrf },
        {
          provide: AuthService,
          useValue: { authenticateSession: () => ({ fixture: true }) },
        },
        { provide: AuthCookieService, useValue: { sessionName: 'fixture' } },
        { provide: RateLimitService, useValue: { enforce } },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    configureHttpApplication(app, config);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
  });
  const post = () =>
    request(app.getHttpServer())
      .post('/api/v1/payments/provider/initialize')
      .set('Origin', 'https://salon.example.test')
      .set('Idempotency-Key', 'a'.repeat(32))
      .set('X-Appointment-Access-Token', 'guest-proof');
  it('passes only validated server contract and guest proof, returns 202 without caching', async () => {
    const response = await post().send(body).expect(202);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(initialize).toHaveBeenLastCalledWith(
      body,
      'a'.repeat(32),
      'guest-proof',
      undefined,
    );
  });
  it.each([
    { amountKobo: 1 },
    { businessId: 'a'.repeat(24) },
    { currency: 'USD' },
    { depositSelection: 'FULL' },
  ])('rejects client controlled payment fields %j', async (change) => {
    await post()
      .send({ ...body, ...change })
      .expect(400);
  });
  it('enforces guest origin and cookie CSRF', async () => {
    await post()
      .set('Origin', 'https://foreign.example.test')
      .send(body)
      .expect(403);
    await post()
      .set('Cookie', 'fixture=' + credential)
      .send(body)
      .expect(403);
    await post()
      .set('Cookie', 'fixture=' + credential)
      .set('X-CSRF-Token', csrf.token('session', credential))
      .send(body)
      .expect(202);
  });
  it('rejects malformed and oversized initialization JSON using shared error envelope', async () => {
    const response = await post()
      .set('Content-Type', 'application/json')
      .send('{')
      .expect(400);
    expect(response.body).toMatchObject({
      code: 'INVALID_PAYMENT_INPUT',
      requestId: expect.any(String) as unknown,
    });
    await post()
      .send({ ...body, padding: 'a'.repeat(9000) })
      .expect(413);
  });
  it('provides protected status without provider verification or caching', async () => {
    const response = await request(app.getHttpServer())
      .get(
        '/api/v1/public/appointments/' +
          body.appointmentReference +
          '/payment-status',
      )
      .set('X-Appointment-Access-Token', 'guest-proof')
      .expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(status).toHaveBeenLastCalledWith(
      body.appointmentReference,
      'guest-proof',
      undefined,
    );
  });
  it('captures original webhook bytes separately from ordinary JSON parsing', async () => {
    const raw =
      '{  "event" : "charge.success", "data": {"id":18446744073709551615} }';
    await request(app.getHttpServer())
      .post('/api/v1/payments/provider/webhook')
      .set('Content-Type', 'application/json')
      .set('Paystack-Signature', 'fixture-signature')
      .send(raw)
      .expect(200);
    expect(webhook).toHaveBeenLastCalledWith(
      Buffer.from(raw),
      'fixture-signature',
    );
  });
  it('rejects missing signature, wrong content type, compression and oversized webhooks', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/payments/provider/webhook')
      .send({ event: 'charge.success' })
      .expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/payments/provider/webhook')
      .set('Content-Type', 'text/plain')
      .send('{}')
      .expect(400);
    await request(app.getHttpServer())
      .post('/api/v1/payments/provider/webhook')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .send('{}')
      .expect(415);
    await request(app.getHttpServer())
      .post('/api/v1/payments/provider/webhook')
      .send({ padding: 'a'.repeat(270000) })
      .expect(413);
  });
  it('does not acknowledge receipt when persistence rejects', async () => {
    webhook.mockRejectedValueOnce(
      authError(503, 'PAYMENT_STORAGE_UNAVAILABLE', 'Retry later.'),
    );
    await request(app.getHttpServer())
      .post('/api/v1/payments/provider/webhook')
      .set('Paystack-Signature', 'fixture-signature')
      .send({})
      .expect(503);
  });
});
