import { jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import mongoose, { Types } from 'mongoose';
import request from 'supertest';
import type { App } from 'supertest/types';

import { Business, BusinessSchema } from '../src/businesses/business.schema';
import { BusinessesModule } from '../src/businesses/businesses.module';
import { BusinessStatus } from '../src/core/core.enums';

describe('GET /api/v1/public/business (AC-5)', () => {
  let app: INestApplication<App>;
  let configuredSlug: string | undefined;
  const model = mongoose.model('PublicBusinessHttpFixture', BusinessSchema);
  const records = [
    new model({
      name: 'Public fixture',
      slug: 'public-fixture',
      contact: { phoneE164: '+2348012345678' },
      serviceCategories: [
        { name: 'Visible', slug: 'visible', sortOrder: 0, isActive: true },
        { name: 'Hidden', slug: 'hidden', sortOrder: 1, isActive: false },
      ],
      openingHours: Array.from({ length: 7 }, (_, index) => ({
        isoWeekday: index + 1,
        intervals: [],
      })),
      ownerChangeVersion: 7,
      createdByUserId: new Types.ObjectId(),
      notificationSettings: { senderConfigurationKey: 'private-fixture' },
    }),
    new model({
      name: 'Inactive fixture',
      slug: 'inactive-fixture',
      status: BusinessStatus.Inactive,
    }),
  ];
  const findOne = jest.fn(
    (filter: { slug: string; status: BusinessStatus }) => ({
      exec: () =>
        Promise.resolve(
          records.find(
            ({ slug, status }) =>
              slug === filter.slug && status === filter.status,
          ) ?? null,
        ),
    }),
  );

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [BusinessesModule],
    })
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: string) =>
          key === 'DEFAULT_BUSINESS_SLUG' ? configuredSlug : undefined,
      })
      .overrideProvider(getModelToken(Business.name))
      .useValue({ findOne })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  beforeEach(() => {
    configuredSlug = 'public-fixture';
    findOne.mockClear();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('returns the allowlisted public profile without authentication', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/public/business')
      .expect(200);
    const body: unknown = response.body;
    expect(body).toMatchObject({
      slug: 'public-fixture',
      currency: 'NGN',
      timezone: 'Africa/Lagos',
      bookingPolicy: { bookingHorizonDays: 30 },
      serviceCategories: [{ slug: 'visible' }],
    });
    expect(Object.keys(body as object).sort()).toEqual(
      [
        'id',
        'name',
        'slug',
        'timezone',
        'currency',
        'contact',
        'branding',
        'serviceCategories',
        'openingHours',
        'bookingPolicy',
      ].sort(),
    );
    expect(JSON.stringify(body)).not.toContain('private-fixture');
  });

  it('never uses caller-supplied business identifiers or slugs', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/public/business')
      .query({
        businessId: new Types.ObjectId().toHexString(),
        slug: 'inactive-fixture',
      })
      .set('X-Business-Slug', 'inactive-fixture')
      .expect(200);
    expect(response.body).toHaveProperty('slug', 'public-fixture');
    expect(findOne).toHaveBeenCalledWith({
      slug: 'public-fixture',
      status: BusinessStatus.Active,
    });
  });

  it.each(['unknown-fixture', 'inactive-fixture', undefined])(
    'returns a safe 404 for an unavailable configured business (%s)',
    async (slug) => {
      configuredSlug = slug;
      const response = await request(app.getHttpServer())
        .get('/api/v1/public/business')
        .expect(404);
      expect(response.body).toMatchObject({
        statusCode: 404,
        code: 'BUSINESS_NOT_FOUND',
        message: 'Business not found.',
      });
      expect(response.body).toHaveProperty('requestId');
    },
  );
});
