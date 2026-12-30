import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import { AppointmentManagementController } from '../src/appointments/appointment-management.controller';
import { AppointmentManagementService } from '../src/appointments/appointment-management.service';
import { AuthService } from '../src/auth/auth.service';
import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { CsrfService } from '../src/auth/csrf.service';
import { authError } from '../src/auth/auth.errors';
import { createOpaqueToken } from '../src/auth/auth.crypto';
import { configureHttpApplication } from '../src/http/application-setup';

describe('appointment management HTTP boundary', () => {
  let app: NestExpressApplication;
  const credential = createOpaqueToken().token;
  const actor = {
    businessId: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    membershipId: new Types.ObjectId(),
    roles: ['OWNER'],
  };
  const id = String(new Types.ObjectId());
  const status = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValue({ eventVersion: 2, eventId: 'fixture' });
  const reschedule = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValue({ eventVersion: 3 });
  const list = jest
    .fn<(...args: unknown[]) => Promise<unknown>>()
    .mockResolvedValue({ items: [], nextCursor: null });
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AppointmentManagementController],
      providers: [
        {
          provide: AppointmentManagementService,
          useValue: {
            status,
            reschedule,
            list,
            detail: () => ({ eventVersion: 1 }),
          },
        },
        {
          provide: AuthService,
          useValue: { authenticateSession: () => actor },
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
    status.mockClear();
    reschedule.mockClear();
    list.mockClear();
  });
  afterAll(async () => {
    await app?.close();
  });
  const write = (action = 'status') =>
    request(app.getHttpServer())
      .patch(`/api/v1/admin/appointments/${id}/${action}`)
      .set('Cookie', 'fixture=' + credential)
      .set('Origin', 'https://salon.example')
      .set('X-CSRF-Token', 'proof')
      .set('If-Match', '"appointment-1"');
  it('requires session and CSRF on management routes', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/admin/appointments')
      .expect(401);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/appointments/${id}/status`)
      .set('Cookie', 'fixture=' + credential)
      .send({ status: 'CONFIRMED' })
      .expect(403);
    expect(status).not.toHaveBeenCalled();
  });
  it('passes only trusted actor and typed input and returns the new ETag', async () => {
    const response = await write().send({ status: 'CONFIRMED' }).expect(200);
    expect(response.headers.etag).toBe('"appointment-2"');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(status.mock.calls[0][0]).toBe(actor);
    expect(status.mock.calls[0][2]).toBe('"appointment-1"');
  });
  it.each([
    { status: 'COMPLETED', completionParticipants: { staffUserId: id } },
    { status: 'COMPLETED', staffProfileId: id },
    { status: 'COMPLETED', businessId: id },
    { status: 'CONFIRMED', paidKobo: 10000 },
    { status: 'INVALID' },
  ])(
    'rejects client authority or participant manipulation %j',
    async (body) => {
      await write().send(body).expect(400);
      expect(status).not.toHaveBeenCalled();
    },
  );
  it('validates reschedule and rejects changed service and financial inputs', async () => {
    await write('reschedule').send({ staffProfileId: id }).expect(200);
    await write('reschedule')
      .send({ serviceIds: [id], priceKobo: 1 })
      .expect(400);
    expect(reschedule).toHaveBeenCalledTimes(1);
  });
  it('bounds pagination and rejects tenant and unknown query inputs', async () => {
    for (const query of [
      'limit=101',
      'limit=0',
      'businessId=' + id,
      'status=INVALID',
      'cursor=' + 'x'.repeat(1025),
    ])
      await request(app.getHttpServer())
        .get('/api/v1/admin/appointments?' + query)
        .set('Cookie', 'fixture=' + credential)
        .expect(400);
    await request(app.getHttpServer())
      .get('/api/v1/admin/appointments?limit=25&status=PENDING_PAYMENT')
      .set('Cookie', 'fixture=' + credential)
      .expect(200);
    expect(list).toHaveBeenCalledTimes(1);
  });
  it('rejects impossible calendar dates during rescheduling', async () => {
    await write('reschedule')
      .send({ startAt: '2027-02-30T10:00:00+01:00' })
      .expect(400);
    expect(reschedule).not.toHaveBeenCalled();
  });
  it('rejects impossible date filters instead of rolling into the next month', async () => {
    await request(app.getHttpServer())
      .get(
        '/api/v1/admin/appointments?from=2027-02-30T00:00:00Z&to=2027-03-05T00:00:00Z',
      )
      .set('Cookie', 'fixture=' + credential)
      .expect(400);
    expect(list).not.toHaveBeenCalled();
  });
});
