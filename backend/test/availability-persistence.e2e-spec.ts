import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import mongoose, { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { AvailabilityController } from '../src/appointments/availability.controller';
import { AvailabilityService } from '../src/appointments/availability.service';
import { AvailabilityReader } from '../src/appointments/availability.reader';
import { AppointmentSchema } from '../src/appointments/appointment.schema';
import { ReservationSchema } from '../src/appointments/reservation.schema';
import { deriveTiming } from '../src/appointments/appointment.domain';
import { configureHttpApplication } from '../src/http/application-setup';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';
import { availabilityFixture } from './availability-fixture';
import { fixture as appointmentFixture } from './appointment-fixture';
import { businessLocalDate } from '../src/scheduling/working-time';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Test credentials required');
(uri ? describe : describe.skip)('retaining availability HTTP', () => {
  let connection: Connection, app: NestExpressApplication;
  const businessId = new Types.ObjectId(),
    foreignId = new Types.ObjectId();
  const categoryId = new Types.ObjectId(),
    serviceId = new Types.ObjectId(),
    secondServiceId = new Types.ObjectId(),
    foreignServiceId = new Types.ObjectId();
  const profiles = [new Types.ObjectId(), new Types.ObjectId()],
    users = [new Types.ObjectId(), new Types.ObjectId()];
  const date = businessLocalDate(
    new Date(Date.now() + 86400000),
    'Africa/Lagos',
  );
  const at = (hour: number, minute = 0) =>
    new Date(
      date +
        'T' +
        String(hour - 1).padStart(2, '0') +
        ':' +
        String(minute).padStart(2, '0') +
        ':00Z',
    );
  const slug = 'availability-' + businessId.toHexString();
  let ledger: unknown[];
  const query = {
    serviceIds: serviceId.toHexString(),
    fromDate: date,
    toDate: date,
    staffSelection: 'ANY',
  };
  async function result(change = {}) {
    const response = await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query({ ...query, ...change })
      .expect(200);
    return response.body as {
      slots: {
        localTime: string;
        staff: { id: string };
        services: { durationMinutes: number; priceKobo: number }[];
      }[];
    };
  }
  beforeAll(async () => {
    if (
      !uri ||
      process.env.AUTH_PERSISTENCE_TEST_DATABASE !== 'salon_test_002' ||
      new mongoose.mongo.MongoClient(uri).options.dbName !== 'salon_test_002' ||
      uri === process.env.MONGODB_URI
    )
      throw new Error('Only the dedicated salon_test_002 target is authorized');
    connection = mongoose.createConnection(uri, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 10000,
    });
    await connection.asPromise();
    const db = connection.db!;
    if (db.databaseName !== 'salon_test_002')
      throw new Error('Wrong test target');
    expect(
      await deployDatabaseIndexes(db, 'verify', 'availability-preflight'),
    ).toEqual({ created: 0, verified: 69 });
    ledger = await db
      .collection('databaseMigrations')
      .find()
      .sort({ migrationId: 1 })
      .toArray();
    expect(ledger).toHaveLength(7);
    const f = availabilityFixture();
    await db.collection('businesses').insertOne({
      ...f.business,
      _id: businessId,
      slug,
      name: 'Fictional availability salon',
      status: 'ACTIVE',
      currency: 'NGN',
      serviceCategories: [
        { _id: categoryId, name: 'Fictional category', isActive: true },
      ],
    });
    await db.collection('services').insertMany(
      [serviceId, secondServiceId, foreignServiceId].map((id, i) => ({
        _id: id,
        businessId: i === 2 ? foreignId : businessId,
        categoryId,
        name: 'Fictional service ' + i,
        slug: 'fictional-' + i,
        isActive: true,
        priceKobo: 10000,
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        depositPolicy: {
          mode: 'INHERIT',
          amountType: null,
          amountValue: null,
        },
      })),
    );
    for (let i = 0; i < 2; i++) {
      await db.collection('users').insertOne({
        _id: users[i],
        status: 'ACTIVE',
        emailNormalized: users[i].toHexString() + '@example.test',
        emailVerifiedAt: new Date(),
        passwordHash: 'fictional-fixture-no-login',
      });
      await db.collection('staffProfiles').insertOne({
        _id: profiles[i],
        businessId,
        status: 'ACTIVE',
        displayName: 'Fictional professional ' + i,
        slug: 'fictional-' + i,
        sortOrder: i,
        serviceAssignments: [serviceId, secondServiceId].map((id) => ({
          _id: new Types.ObjectId(),
          serviceId: id,
          isActive: true,
          durationMinutes: i === 0 ? 30 : 45,
        })),
      });
      await db.collection('memberships').insertOne({
        _id: new Types.ObjectId(),
        businessId,
        staffProfileId: profiles[i],
        userId: users[i],
        roles: ['STAFF'],
        status: 'ACTIVE',
      });
      await db.collection('staffSchedules').insertOne({
        _id: new Types.ObjectId(),
        businessId,
        staffProfileId: profiles[i],
        timezone: 'Africa/Lagos',
        ...f.candidate.schedule,
      });
    }
    const config = new ConfigService({
      DEFAULT_BUSINESS_SLUG: slug,
      FRONTEND_ORIGIN: 'https://salon.example',
      TRUSTED_PROXY_CIDRS: [],
    });
    const service = new AvailabilityService(
      new AvailabilityReader(connection, config),
    );
    const module = await Test.createTestingModule({
      controllers: [AvailabilityController],
      providers: [
        { provide: AvailabilityService, useValue: service },
        {
          provide: RateLimitService,
          useValue: { enforce: () => Promise.resolve() },
        },
      ],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    configureHttpApplication(app, config);
    await app.init();
  });
  afterAll(async () => {
    await app?.close();
    if (!connection) return;
    try {
      const db = connection.db!;
      for (const name of [
        'appointments',
        'slotReservations',
        'memberships',
        'staffSchedules',
        'staffProfiles',
        'services',
      ])
        await db
          .collection(name)
          .deleteMany({ businessId: { $in: [businessId, foreignId] } });
      await db.collection('users').deleteMany({ _id: { $in: users } });
      await db.collection('businesses').deleteOne({ _id: businessId });
      expect(
        await deployDatabaseIndexes(db, 'verify', 'availability-postflight'),
      ).toEqual({ created: 0, verified: 69 });
      expect(
        await db
          .collection('databaseMigrations')
          .find()
          .sort({ migrationId: 1 })
          .toArray(),
      ).toEqual(ledger);
    } finally {
      await connection.close();
    }
  });
  it('selects specific or ANY with independent durations and complete ordered services', async () => {
    const any = await result();
    expect(any.slots[0].staff.id).toBe(profiles[0].toHexString());
    const specific = await result({
      staffSelection: undefined,
      staffProfileId: profiles[1].toHexString(),
      serviceIds: [secondServiceId, serviceId].join(','),
    });
    expect(specific.slots[0].services.map((s) => s.durationMinutes)).toEqual([
      45, 45,
    ]);
    expect(specific.slots.at(-1)?.localTime).toBe('15:30');
  });
  it('rejects inactive categories/services, revoked or suspended members, absent schedules and global deactivation', async () => {
    const db = connection.db!;
    for (const status of ['SUSPENDED', 'REVOKED']) {
      await db
        .collection('memberships')
        .updateOne(
          { businessId, staffProfileId: profiles[0] },
          { $set: { status } },
        );
      expect((await result()).slots[0].staff.id).toBe(
        profiles[1].toHexString(),
      );
    }
    await db
      .collection('memberships')
      .updateOne(
        { businessId, staffProfileId: profiles[0] },
        { $set: { status: 'ACTIVE' } },
      );
    await db
      .collection('staffSchedules')
      .updateOne(
        { businessId, staffProfileId: profiles[0] },
        { $set: { timezone: 'Etc/UTC' } },
      );
    expect((await result()).slots[0].staff.id).toBe(profiles[1].toHexString());
    await db
      .collection('staffSchedules')
      .updateOne(
        { businessId, staffProfileId: profiles[0] },
        { $set: { timezone: 'Africa/Lagos' } },
      );
    const schedule = await db
      .collection('staffSchedules')
      .findOne({ businessId, staffProfileId: profiles[0] });
    await db
      .collection('staffSchedules')
      .deleteOne({ businessId, staffProfileId: profiles[0] });
    expect((await result()).slots[0].staff.id).toBe(profiles[1].toHexString());
    await db.collection('staffSchedules').insertOne(schedule!);
    await db
      .collection('staffProfiles')
      .updateOne(
        { businessId, _id: profiles[0] },
        { $set: { 'serviceAssignments.0.isActive': false } },
      );
    expect((await result()).slots[0].staff.id).toBe(profiles[1].toHexString());
    await db
      .collection('staffProfiles')
      .updateOne(
        { businessId, _id: profiles[0] },
        { $set: { 'serviceAssignments.0.isActive': true } },
      );
    await db
      .collection('users')
      .updateOne({ _id: users[0] }, { $set: { status: 'INACTIVE' } });
    expect((await result()).slots[0].staff.id).toBe(profiles[1].toHexString());
    await db
      .collection('users')
      .updateOne({ _id: users[0] }, { $set: { status: 'ACTIVE' } });
    for (const collection of ['services', 'businesses']) {
      const filter =
        collection === 'services'
          ? { _id: serviceId, businessId }
          : { _id: businessId };
      const field =
        collection === 'services' ? 'isActive' : 'serviceCategories.0.isActive';
      await db
        .collection(collection)
        .updateOne(filter, { $set: { [field]: false } });
      await request(app.getHttpServer())
        .get('/api/v1/public/availability')
        .query(query)
        .expect(404);
      await db
        .collection(collection)
        .updateOne(filter, { $set: { [field]: true } });
    }
  });
  it('excludes owned slots and active holds, ignores expired holds, and never mutates booking collections', async () => {
    const reservations = connection.model(
      'AvailabilityReservationFixture',
      ReservationSchema,
    );
    const base = {
      businessId,
      staffProfileId: profiles[0],
      reservationId: 'availability-' + businessId.toHexString(),
    };
    await reservations.create({
      ...base,
      slotStartAt: at(10),
      state: 'BOOKED',
      appointmentId: new Types.ObjectId(),
    });
    for (const [hour, expiresAt] of [
      [11, new Date(Date.now() + 300000)],
      [12, new Date(Date.now() - 1)],
    ] as const)
      await reservations.create({
        ...base,
        reservationId: base.reservationId + hour,
        slotStartAt: at(hour),
        state: 'HOLD',
        holdIdempotencyKey: base.reservationId + hour,
        holdRequestFingerprint: 'test',
        holdTokenVersion: 1,
        expiresAt,
        isHoldAnchor: true,
        holdInputFingerprint: 'a'.repeat(64),
        holdIntent: {
          serviceIds: [serviceId],
          selection: 'ANY',
          startAt: at(hour),
        },
      });
    const appointments = connection.model(
      'AvailabilityAppointmentFixture',
      AppointmentSchema,
    );
    const value = appointmentFixture(businessId);
    Reflect.deleteProperty(value, 'slots');
    const lines = value.services.slice(0, 1);
    const startAt = at(13);
    const timing = deriveTiming(startAt, lines);
    Reflect.deleteProperty(timing, 'slots');
    await appointments.create({
      ...value,
      staffProfileId: profiles[0],
      startAt,
      ...timing,
      services: lines,
      subtotalKobo: 10000,
    });
    const db = connection.db!;
    const snapshot = async () =>
      Promise.all(
        ['appointments', 'slotReservations', 'payments'].map((name) =>
          db
            .collection(name)
            .find({
              businessId,
              ...(name === 'slotReservations'
                ? {
                    $or: [
                      { state: 'BOOKED' },
                      { expiresAt: { $gt: new Date() } },
                    ],
                  }
                : {}),
            })
            .sort({ _id: 1 })
            .toArray(),
        ),
      );
    const before = await snapshot();
    const specific = await result({
      staffSelection: undefined,
      staffProfileId: profiles[0].toHexString(),
    });
    const times = specific.slots.map((s) => s.localTime);
    expect(times).not.toContain('10:00');
    expect(times).not.toContain('11:00');
    expect(times).toContain('12:00');
    expect(times).not.toContain('13:00');
    expect(times).toContain('10:15');
    expect(
      (await result()).slots.find((s) => s.localTime === '10:00')?.staff.id,
    ).toBe(profiles[1].toHexString());
    expect(await snapshot()).toEqual(before);
  });
  it('isolates foreign ids and exposes no participant or reservation metadata', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/public/availability')
      .query({ ...query, serviceIds: foreignServiceId.toHexString() })
      .expect(404);
    expect(
      (
        await result({
          staffSelection: undefined,
          staffProfileId: new Types.ObjectId().toHexString(),
        })
      ).slots,
    ).toEqual([]);
    const body = JSON.stringify(await result());
    for (const field of [
      'businessId',
      'customerSnapshot',
      'emailNormalized',
      'passwordHash',
      'reservationId',
      'holdIdempotencyKey',
    ])
      expect(body).not.toContain('"' + field + '"');
  });
});
