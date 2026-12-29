import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { createOpaqueToken } from '../src/auth/auth.crypto';
import { invalidCsrf } from '../src/auth/auth.errors';
import { AuthService } from '../src/auth/auth.service';
import { CsrfService } from '../src/auth/csrf.service';
import { Business } from '../src/businesses/business.schema';
import { MembershipRole } from '../src/core/core.enums';
import { configureHttpApplication } from '../src/http/application-setup';
import { CatalogueController } from '../src/services/catalogue.controller';
import { CatalogueService } from '../src/services/catalogue.service';
import { CatalogueServiceRecord } from '../src/services/service.schema';

describe('catalogue HTTP (AC-01, AC-03, AC-11)', () => {
  const businessId = new Types.ObjectId();
  const origin = 'https://salon.example';
  const { token } = createOpaqueToken();
  let role = MembershipRole.Owner;
  let app: NestExpressApplication;
  const findOne = jest.fn(() => ({ exec: () => Promise.resolve(null) }));
  const auth = { authenticateSession: () => ({ roles: [role], businessId }) };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [CatalogueController],
      providers: [
        CatalogueService,
        { provide: AuthService, useValue: auth },
        { provide: AuthCookieService, useValue: { sessionName: 'fixture' } },
        {
          provide: CsrfService,
          useValue: {
            assertToken: jest.fn((req: { headers: Record<string, string> }) => {
              if (req.headers['x-csrf-token'] !== 'fixture-proof')
                throw invalidCsrf();
            }),
          },
        },
        {
          provide: getModelToken(Business.name),
          useValue: {
            findOne: () => ({
              exec: () => Promise.resolve({ _id: businessId, currency: 'NGN' }),
            }),
          },
        },
        {
          provide: getModelToken(CatalogueServiceRecord.name),
          useValue: { findOne },
        },
        { provide: getConnectionToken(), useValue: {} },
      ],
    }).compile();
    app = mod.createNestApplication<NestExpressApplication>();
    configureHttpApplication(
      app,
      new ConfigService({ FRONTEND_ORIGIN: origin, TRUSTED_PROXY_CIDRS: [] }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('requires a session and rejects a staff role', async () => {
    const path = '/api/v1/admin/services/' + new Types.ObjectId().toHexString();
    await request(app.getHttpServer()).get(path).expect(401);
    role = MembershipRole.Staff;
    try {
      await request(app.getHttpServer())
        .get(path)
        .set('Cookie', `fixture=${token}`)
        .expect(403);
    } finally {
      role = MembershipRole.Owner;
    }
  });

  it('queries a service only in the authenticated tenant and returns a safe not found response', async () => {
    const id = new Types.ObjectId().toHexString();
    await request(app.getHttpServer())
      .get('/api/v1/admin/services/' + id)
      .set('Cookie', `fixture=${token}`)
      .expect(404)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          code: 'CATALOGUE_NOT_FOUND',
          statusCode: 404,
        }),
      );
    expect(findOne).toHaveBeenCalledWith({ businessId, _id: id });
  });

  it('requires CSRF and rejects injected tenant fields', async () => {
    const post = () =>
      request(app.getHttpServer())
        .post('/api/v1/admin/services')
        .set('Cookie', `fixture=${token}`)
        .set('Origin', origin);
    await post().send({}).expect(403);
    await post()
      .set('X-CSRF-Token', 'fixture-proof')
      .send({ businessId: new Types.ObjectId(), priceKobo: '12' })
      .expect(400);
  });

  it('admits If-Match on credentialed browser preflight', async () => {
    await request(app.getHttpServer())
      .options('/api/v1/admin/services/abc')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'if-match,x-csrf-token')
      .expect(204)
      .expect('Access-Control-Allow-Headers', /If-Match/);
  });

  it.each([
    ['/admin/services', 'INVALID_CATALOGUE_INPUT'],
    ['/admin/staff', 'INVALID_STAFF_INPUT'],
    ['/admin/business/hours', 'INVALID_SCHEDULE_INPUT'],
  ])(
    'returns the domain error envelope for malformed JSON at %s',
    async (path, code) => {
      await request(app.getHttpServer())
        .post('/api/v1' + path)
        .set('Content-Type', 'application/json')
        .send('{"name":')
        .expect(400)
        .expect(({ body }) =>
          expect(body).toEqual({
            statusCode: 400,
            code,
            message: 'Invalid request body.',
            requestId: expect.any(String) as string,
          }),
        );
    },
  );
});
