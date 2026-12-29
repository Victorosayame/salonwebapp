import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AvailabilityController } from '../src/appointments/availability.controller';
import { AvailabilityService } from '../src/appointments/availability.service';
import { AvailabilityReader } from '../src/appointments/availability.reader';
import { configureHttpApplication } from '../src/http/application-setup';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';
import { parseAuthRatePolicies } from '../src/rate-limit/rate-limit.config';
import { RATE_LIMIT_STORE } from '../src/rate-limit/rate-limit.store';
import { availabilityFixture } from './availability-fixture';
import { businessLocalDate } from '../src/scheduling/working-time';

describe('public availability HTTP', () => {
  let app: NestExpressApplication;
  let admissions = 0,
    reads = 0;
  const fixture = availabilityFixture();
  const date = businessLocalDate(
    new Date(Date.now() + 86400000),
    'Africa/Lagos',
  );
  const query = {
    serviceIds: fixture.candidate.lines[0].serviceId,
    fromDate: date,
    toDate: date,
    staffSelection: 'ANY',
  };
  beforeAll(async () => {
    const config = new ConfigService({
      FRONTEND_ORIGIN: 'https://salon.example',
      TRUSTED_PROXY_CIDRS: [],
      AUTH_RATE_LIMIT_HMAC_KEY: Buffer.alloc(32, 1),
      AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(
        JSON.stringify({ availability: { ipLimit: 1 } }),
      ),
    });
    const module = await Test.createTestingModule({
      controllers: [AvailabilityController],
      providers: [
        AvailabilityService,
        RateLimitService,
        { provide: ConfigService, useValue: config },
        {
          provide: RATE_LIMIT_STORE,
          useValue: { admit: () => Promise.resolve(++admissions <= 1) },
        },
        {
          provide: AvailabilityReader,
          useValue: {
            read: () => {
              reads++;
              return Promise.resolve({
                business: fixture.business,
                candidates: [fixture.candidate],
                occupied: [],
              });
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    configureHttpApplication(app, config);
    await app.init();
  });
  beforeEach(() => {
    admissions = 0;
    reads = 0;
  });
  afterAll(async () => {
    await app?.close();
  });
  it('returns advisory safe fields through the production HTTP setup', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query(query)
      .expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const body = response.body as {
      advisory: boolean;
      slots: { staff: { id: string }; services: { priceKobo: number }[] }[];
    };
    expect(body.advisory).toBe(true);
    expect(body.slots[0].staff.id).toBe(fixture.candidate.id);
    for (const forbidden of [
      'businessId',
      'customerSnapshot',
      'passwordHash',
      'staffProfileId',
      'userId',
      'reservationId',
      'emailVerifiedAt',
      'reason',
      'paidKobo',
    ])
      expect(JSON.stringify(body)).not.toContain('"' + forbidden + '"');
    expect(reads).toBe(1);
  });
  it.each([
    { businessId: 'foreign' },
    { staffProfileId: 'invalid' },
    { serviceIds: '' },
    { serviceIds: Array(17).fill(query.serviceIds).join(',') },
    { toDate: '2028-12-31' },
    { fromDate: '2027-02-30' },
    { staffSelection: 'invalid' },
  ])('rejects invalid or oversized query %j', async (change) => {
    await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query({ ...query, ...change })
      .expect(400);
    expect(reads).toBe(0);
  });
  it('requires one choice and accepts specific staff syntax', async () => {
    const specific = {
      serviceIds: query.serviceIds,
      fromDate: query.fromDate,
      toDate: query.toDate,
    };
    await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query(specific)
      .expect(400);
    admissions = 0;
    await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query({ ...specific, staffProfileId: fixture.candidate.id })
      .expect(200);
  });
  it('reuses the limiter and reports Retry-After', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query(query)
      .expect(200);
    const response = await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query(query)
      .expect(429);
    expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
    expect(reads).toBe(1);
  });
});
