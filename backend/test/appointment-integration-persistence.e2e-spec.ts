import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomBytes } from 'node:crypto';
import mongoose, { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { AuthCookieService } from '../src/auth/auth-cookie.service';
import { CsrfService } from '../src/auth/csrf.service';
import { createOpaqueToken, encryptTotpSecret } from '../src/auth/auth.crypto';
import { AvailabilityModule } from '../src/appointments/availability.module';
import type { AvailabilityService } from '../src/appointments/availability.service';
import { BookingModule } from '../src/appointments/booking.module';
import type { BookingKeyring } from '../src/appointments/booking.crypto';
import type { BookingService } from '../src/appointments/booking.service';
import { AppointmentManagementService } from '../src/appointments/appointment-management.service';
import { StaffModule } from '../src/staff/staff.module';
import { SchedulingModule } from '../src/scheduling/scheduling.module';
import { AuthorizationInvalidation } from '../src/auth/authorization-invalidation';
import { MembershipRepository } from '../src/memberships/membership.repository';
import { UserRepository } from '../src/users/user.repository';
import type { User } from '../src/users/user.schema';
import type { Membership } from '../src/memberships/membership.schema';
import { runTransactionWithRetry } from '../src/core/transaction';
import { trustedBusinessContext } from '../src/core/trusted-business-context';
import {
  MembershipRole,
  MembershipStatus,
  ConfirmationMode,
} from '../src/core/core.enums';
import { configureHttpApplication } from '../src/http/application-setup';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { parseAuthRatePolicies } from '../src/rate-limit/rate-limit.config';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../src/rate-limit/rate-limit.store';
import { bookingFixture } from './booking-fixture';

type BookingView = Awaited<ReturnType<BookingService['create']>>;
type HoldView = Awaited<ReturnType<BookingService['hold']>>;
type ManagementView = Awaited<
  ReturnType<AppointmentManagementService['detail']>
>;
type AvailabilityView = Awaited<ReturnType<AvailabilityService['get']>>;
type Identity = 'owner' | 'manager' | 'staff' | 'foreign';
const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
const key = () => randomBytes(24).toString('base64url');
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Dedicated retaining credentials required');

(uri ? describe : describe.skip)(
  'Phase 5 connected appointment HTTP journeys',
  () => {
    let connection: Connection,
      appConnection: Connection,
      app: NestExpressApplication;
    let f: Awaited<ReturnType<typeof bookingFixture>>,
      config: ConfigService,
      management: AppointmentManagementService;
    let csrf: CsrfService, cookies: AuthCookieService, store: RateLimitStore;
    let invalidation: AuthorizationInvalidation;
    let ledger: unknown[];
    const foreignId = new Types.ObjectId();
    const credentials = new Map<Identity, string>();
    const rateKeys = new Map<string, Buffer>();
    const originals: {
      collection: string;
      row: mongoose.mongo.WithId<mongoose.mongo.Document>;
    }[] = [];
    const origin = 'https://salon.example';
    const factors = {
      currentKeyId: 'fixture',
      keys: new Map([['fixture', Buffer.alloc(32, 61)]]),
    };
    const cookie = (actor: Identity) =>
      cookies.sessionName + '=' + credentials.get(actor)!;
    const post = (url: string, actor?: Identity) => {
      const call = request(app.getHttpServer()).post('/api/v1' + url);
      return actor
        ? call
            .set('Cookie', cookie(actor))
            .set('Origin', origin)
            .set('X-CSRF-Token', csrf.token('session', credentials.get(actor)!))
        : call;
    };
    const patch = (
      id: string,
      action: string,
      actor: Identity,
      version: number,
    ) =>
      request(app.getHttpServer())
        .patch(`/api/v1/admin/appointments/${id}/${action}`)
        .set('Cookie', cookie(actor))
        .set('Origin', origin)
        .set('X-CSRF-Token', csrf.token('session', credentials.get(actor)!))
        .set('If-Match', `"appointment-${version}"`);
    const appointment = (id: string) =>
      connection
        .db!.collection('appointments')
        .findOne({ _id: new Types.ObjectId(id), businessId: f.businessId });

    beforeAll(async () => {
      if (
        !uri ||
        uri === process.env.MONGODB_URI ||
        process.env.AUTH_PERSISTENCE_TEST_DATABASE !== 'salon_test_002' ||
        new mongoose.mongo.MongoClient(uri).options.dbName !== 'salon_test_002'
      )
        throw new Error('Only salon_test_002 is authorized');
      connection = await mongoose
        .createConnection(uri, {
          autoIndex: false,
          autoCreate: false,
          serverSelectionTimeoutMS: 10000,
          socketTimeoutMS: 20000,
        })
        .asPromise();
      if (connection.db?.databaseName !== 'salon_test_002')
        throw new Error('Wrong test target');
      expect(
        await deployDatabaseIndexes(
          connection.db,
          'verify',
          'appointment-integration-preflight',
        ),
      ).toEqual({ created: 0, verified: 69 });
      ledger = await connection.db
        .collection('databaseMigrations')
        .find()
        .sort({ migrationId: 1 })
        .toArray();
      expect(ledger).toHaveLength(7);
      f = await bookingFixture(connection);
      const business = (await f.businesses.findById(f.businessId).lean())!;
      await f.businesses.create({
        ...business,
        _id: foreignId,
        slug: 'foreign-' + foreignId.toHexString(),
      });
      await f.members.create({
        businessId: foreignId,
        userId: f.customerActor.userId,
        roles: [MembershipRole.Owner],
        status: MembershipStatus.Active,
        activatedAt: new Date(),
      });
      await f.members.updateOne(
        { businessId: f.businessId, userId: f.userIds[0] },
        { $set: { roles: [MembershipRole.Manager, MembershipRole.Staff] } },
      );
      config = new ConfigService({
        NODE_ENV: 'production',
        FRONTEND_ORIGIN: origin,
        TRUSTED_PROXY_CIDRS: [],
        DEFAULT_BUSINESS_SLUG: f.config.get<string>('DEFAULT_BUSINESS_SLUG'),
        BOOKING_KEYRING: f.config.get<BookingKeyring>('BOOKING_KEYRING'),
        AUTH_CSRF_HMAC_KEY: Buffer.alloc(32, 62),
        AUTH_AUDIT_HMAC_KEY: Buffer.alloc(32, 63),
        AUTH_RATE_LIMIT_HMAC_KEY: Buffer.from(
          f.businessId.toHexString().padEnd(32, 'x'),
        ),
        AUTH_TOTP_KEYRING: factors,
        AUTH_SESSION_IDLE_MINUTES: 30,
        AUTH_SESSION_ABSOLUTE_HOURS: 12,
        AUTH_AUDIT_RETENTION_DAYS: 180,
        AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(undefined),
      });
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          MongooseModule.forRoot(uri, {
            autoCreate: false,
            autoIndex: false,
            retryAttempts: 0,
            serverSelectionTimeoutMS: 10000,
            socketTimeoutMS: 20000,
          }),
          AuthModule,
          StaffModule,
          SchedulingModule,
          AvailabilityModule,
          BookingModule,
        ],
      })
        .overrideProvider(ConfigService)
        .useValue(config)
        .compile();
      appConnection = module.get<Connection>(getConnectionToken());
      if (appConnection.db?.databaseName !== 'salon_test_002')
        throw new Error('Wrong application test target');
      management = module.get(AppointmentManagementService);
      csrf = module.get(CsrfService);
      cookies = module.get(AuthCookieService);
      store = module.get<RateLimitStore>(RATE_LIMIT_STORE);
      invalidation = module.get(AuthorizationInvalidation);
      // Authentication issuance is accepted SPEC 0004 evidence. These are validated, preauthenticated test sessions.
      for (const userId of f.allUserIds)
        await appConnection.model('TotpCredential').create({
          userId,
          schemaVersion: 1,
          status: MembershipStatus.Active,
          activatedAt: new Date(),
          ...encryptTotpSecret(Buffer.alloc(20, 7), String(userId), factors),
        });
      for (const collection of [
        'businesses',
        'services',
        'staffProfiles',
        'staffSchedules',
        'memberships',
        'users',
      ]) {
        const filter =
          collection === 'businesses'
            ? { _id: { $in: [f.businessId, foreignId] } }
            : collection === 'users'
              ? { _id: { $in: f.allUserIds } }
              : { businessId: { $in: [f.businessId, foreignId] } };
        originals.push(
          ...(
            await connection.db.collection(collection).find(filter).toArray()
          ).map((row) => ({ collection, row })),
        );
      }
      app = module.createNestApplication<NestExpressApplication>({
        logger: false,
      });
      configureHttpApplication(app, config);
      await app.init();
    });
    beforeEach(async () => {
      if (!f) return;
      for (const name of ['appointments', 'slotReservations', 'authSessions'])
        await connection
          .db!.collection(name)
          .deleteMany({ businessId: { $in: [f.businessId, foreignId] } });
      for (const { collection, row } of originals)
        await connection
          .db!.collection(collection)
          .replaceOne({ _id: row._id }, row);
      if (rateKeys.size)
        await connection
          .db!.collection('authRateLimits')
          .deleteMany({ keyHash: { $in: [...rateKeys.values()] } });
      config.set('AUTH_RATE_LIMIT_POLICIES', parseAuthRatePolicies(undefined));
      const admit = store.admit.bind(store) as RateLimitStore['admit'];
      jest.spyOn(store, 'admit').mockImplementation((bucket) => {
        rateKeys.set(bucket.keyHash.toString('hex'), bucket.keyHash);
        return admit(bucket);
      });
      const scopes: [Identity, Types.ObjectId, Types.ObjectId][] = [
        ['owner', f.businessId, f.actor.userId],
        ['manager', f.businessId, f.userIds[0]],
        ['staff', f.businessId, f.userIds[1]],
        ['foreign', foreignId, f.customerActor.userId],
      ];
      for (const [name, businessId, userId] of scopes) {
        const member = (await f.members
          .findOne({ businessId, userId })
          .lean())!;
        const proof = createOpaqueToken(),
          now = new Date();
        await appConnection.model('AuthSession').create({
          selector: proof.selector,
          verifierHash: proof.verifierHash,
          businessId,
          userId,
          membershipId: member._id,
          membershipHistoryEventId: member.history.at(-1)?.eventId ?? null,
          schemaVersion: 1,
          authenticationMethods: ['PASSWORD', 'TOTP'],
          mfaVerifiedAt: now,
          lastSeenAt: now,
          idleExpiresAt: new Date(+now + 30 * 60000),
          absoluteExpiresAt: new Date(+now + 12 * 3600000),
        });
        credentials.set(name, proof.token);
      }
    });
    afterEach(() => jest.restoreAllMocks());
    afterAll(async () => {
      try {
        if (f) {
          for (const name of [
            'appointments',
            'slotReservations',
            'services',
            'staffProfiles',
            'staffSchedules',
            'memberships',
            'authSessions',
            'authSecurityEvents',
          ])
            await connection
              .db!.collection(name)
              .deleteMany({ businessId: { $in: [f.businessId, foreignId] } });
          await connection
            .db!.collection('totpCredentials')
            .deleteMany({ userId: { $in: f.allUserIds } });
          await f.businesses.deleteMany({
            _id: { $in: [f.businessId, foreignId] },
          });
          await f.users.deleteMany({ _id: { $in: f.allUserIds } });
          if (rateKeys.size)
            await connection
              .db!.collection('authRateLimits')
              .deleteMany({ keyHash: { $in: [...rateKeys.values()] } });
        }
        if (ledger) {
          expect(
            await deployDatabaseIndexes(
              connection.db!,
              'verify',
              'appointment-integration-postflight',
            ),
          ).toEqual({ created: 0, verified: 69 });
          expect(
            await connection
              .db!.collection('databaseMigrations')
              .find()
              .sort({ migrationId: 1 })
              .toArray(),
          ).toEqual(ledger);
        }
      } finally {
        await app?.close();
        await connection?.close();
      }
    });

    // covers: AC-1, AC-2, AC-3, AC-9, AC-12, AC-14, AC-16, AC-19, AC-20.
    it('connects discovery, ordered ANY hold conversion, guest lookup, reassignment and manager completion over real HTTP', async () => {
      const debug = jest.spyOn(Logger.prototype, 'debug');
      const warn = jest.spyOn(Logger.prototype, 'warn');
      const usersBefore = await f.users.countDocuments({
        _id: { $in: f.allUserIds },
      });
      const membersBefore = await f.members.countDocuments({
        businessId: f.businessId,
      });
      await f.businesses.updateOne(
        { _id: f.businessId },
        {
          $set: { 'bookingSettings.confirmationMode': ConfirmationMode.Manual },
        },
      );
      const offers = (
        await request(app.getHttpServer())
          .get('/api/v1/public/services')
          .expect(200)
      ).body as { items: { id: string }[] };
      const roster = (
        await request(app.getHttpServer())
          .get('/api/v1/public/staff')
          .expect(200)
      ).body as { items: { id: string }[] };
      expect(offers.items.map((s) => s.id).sort()).toEqual(
        f.serviceRecords.map((s) => String(s._id)).sort(),
      );
      expect(roster.items.map((s) => s.id)).toEqual(f.staffIds.map(String));
      const intent = f.intent(10, true, [
        String(f.serviceRecords[1]._id),
        String(f.serviceRecords[0]._id),
      ]);
      const query = {
        serviceIds: intent.serviceIds.join(','),
        fromDate: f.date,
        toDate: f.date,
      };
      const any = (
        await request(app.getHttpServer())
          .get('/api/v1/public/availability')
          .query({ ...query, staffSelection: 'ANY' })
          .expect(200)
      ).body as AvailabilityView;
      const specific = (
        await request(app.getHttpServer())
          .get('/api/v1/public/availability')
          .query({ ...query, staffProfileId: String(f.staffIds[1]) })
          .expect(200)
      ).body as AvailabilityView;
      const available = any.slots.find(
        (slot) => slot.startAt === new Date(intent.startAt).toISOString(),
      )!;
      expect(available.staff.id).toBe(String(f.staffIds[0]));
      expect(available.services.map((s) => s.durationMinutes)).toEqual([
        30, 30,
      ]);
      expect(
        specific.slots
          .find((s) => s.startAt === available.startAt)!
          .services.map((s) => s.durationMinutes),
      ).toEqual([45, 45]);
      const holdKey = key(),
        createKey = key();
      const hold = (
        await post('/public/appointment-holds')
          .set('Idempotency-Key', holdKey)
          .send(intent)
          .expect(201)
      ).body as HoldView;
      await post('/public/appointments')
        .set('Idempotency-Key', key())
        .set('X-Booking-Hold-Token', hold.holdToken + 'x')
        .send({ customer: f.contact, reservationId: hold.reservationId })
        .expect(401);
      const body = { customer: f.contact, reservationId: hold.reservationId };
      const booked = (
        await post('/public/appointments')
          .set('Idempotency-Key', createKey)
          .set('X-Booking-Hold-Token', hold.holdToken)
          .send(body)
          .expect(201)
      ).body as BookingView;
      expect(booked.status).toBe('PENDING');
      expect(booked.services.map((s) => s.serviceId)).toEqual(
        intent.serviceIds,
      );
      const replay = (
        await post('/public/appointments')
          .set('Idempotency-Key', createKey)
          .set('X-Booking-Hold-Token', hold.holdToken)
          .send(body)
          .expect(201)
      ).body as BookingView;
      expect(replay.id).toBe(booked.id);
      await request(app.getHttpServer())
        .get('/api/v1/public/appointments/' + booked.reference)
        .expect(401);
      const lookup = (
        await request(app.getHttpServer())
          .get('/api/v1/public/appointments/' + booked.reference)
          .set('X-Appointment-Access-Token', booked.accessToken!)
          .expect(200)
      ).body as BookingView;
      expect(lookup).not.toHaveProperty('accessToken');
      for (const field of [
        'customerSnapshot',
        'customer',
        'statusHistory',
        'completionParticipants',
        'idempotencyKey',
      ])
        expect(lookup).not.toHaveProperty(field);
      const confirmed = (
        await patch(booked.id, 'status', 'owner', 1)
          .send({ status: 'CONFIRMED' })
          .expect(200)
      ).body as ManagementView;
      expect(confirmed.eventVersion).toBe(2);
      const snapshot = await appointment(booked.id);
      const edit = (url: string, etag: string) =>
        request(app.getHttpServer())
          .patch('/api/v1' + url)
          .set('Cookie', cookie('owner'))
          .set('Origin', origin)
          .set('X-CSRF-Token', csrf.token('session', credentials.get('owner')!))
          .set('If-Match', etag);
      await edit('/admin/staff/' + String(f.staffIds[0]), '"staff-profile-1"')
        .send({ displayName: 'Later fictional name' })
        .expect(200);
      for (const service of f.serviceRecords)
        await edit('/admin/services/' + String(service._id), '"service-1"')
          .send({ priceKobo: 25000 })
          .expect(200);
      const moved = (
        await patch(booked.id, 'reschedule', 'owner', 2)
          .send({
            startAt: f.intent(12).startAt,
            staffProfileId: String(f.staffIds[1]),
          })
          .expect(200)
      ).body as ManagementView;
      expect(
        moved.services.map((s) => [s.priceKobo, s.durationMinutes]),
      ).toEqual([
        [10000, 45],
        [10000, 45],
      ]);
      const clock = jest
        .spyOn(management, 'now')
        .mockReturnValue(new Date(moved.startAt));
      await patch(booked.id, 'status', 'staff', 3)
        .send({ status: 'IN_PROGRESS' })
        .expect(200);
      const completed = (
        await patch(booked.id, 'status', 'manager', 4)
          .send({ status: 'COMPLETED' })
          .expect(200)
      ).body as ManagementView;
      const staffMember = (await f.members
        .findOne({ businessId: f.businessId, userId: f.userIds[1] })
        .lean())!;
      expect(completed.statusHistory!.at(-1)).toMatchObject({
        actorId: String(f.userIds[0]),
        completionParticipants: {
          staffProfileId: String(f.staffIds[1]),
          staffUserId: String(f.userIds[1]),
          staffMembershipId: String(staffMember._id),
        },
      });
      expect(completed.scheduleHistory![0].staff!.displayName).toBe(
        'Fictional professional 0',
      );
      const final = await appointment(booked.id);
      expect(final!.customerSnapshot).toEqual(snapshot!.customerSnapshot);
      expect(final!.depositPolicySnapshot).toEqual(
        snapshot!.depositPolicySnapshot,
      );
      expect(final!.subtotalKobo).toBe(20000);
      expect(final!.paidKobo).toBe(0);
      expect(
        await connection.db!.collection('slotReservations').countDocuments({
          businessId: f.businessId,
          appointmentId: new Types.ObjectId(booked.id),
          expiresAt: null,
        }),
      ).toBe(7);
      expect(await f.users.countDocuments()).toBe(usersBefore);
      expect(await f.members.countDocuments({ businessId: f.businessId })).toBe(
        membersBefore,
      );
      const logged = JSON.stringify([...debug.mock.calls, ...warn.mock.calls]);
      for (const sensitive of [
        hold.holdToken,
        booked.accessToken!,
        holdKey,
        createKey,
        f.contact.name,
        f.contact.phone,
      ])
        expect(logged).not.toContain(sensitive);
      clock.mockRestore();
    });

    // covers: AC-1, AC-8, AC-11, AC-12, AC-13, AC-14.
    it('connects pending deposits, explicit cancellation and assisted walk in no show without payment claims', async () => {
      await f.businesses.updateOne(
        { _id: f.businessId },
        {
          $set: {
            depositSettings: {
              defaultPolicy: 'REQUIRED',
              amountType: 'FIXED',
              amountValue: 2000,
            },
          },
        },
      );
      const pending = (
        await post('/public/appointments')
          .set('Idempotency-Key', key())
          .send({ customer: f.contact, intent: f.intent() })
          .expect(201)
      ).body as BookingView;
      expect(pending.status).toBe('PENDING_PAYMENT');
      await patch(pending.id, 'status', 'owner', 1)
        .send({ status: 'CONFIRMED' })
        .expect(409);
      await patch(pending.id, 'status', 'owner', 1)
        .send({ status: 'CANCELLED', reasonCode: 'DEPOSIT_NOT_RECEIVED' })
        .expect(200);
      expect(
        await connection
          .db!.collection('slotReservations')
          .countDocuments({ appointmentId: new Types.ObjectId(pending.id) }),
      ).toBe(0);
      await f.businesses.updateOne(
        { _id: f.businessId },
        {
          $set: {
            depositSettings: {
              defaultPolicy: 'NONE',
              amountType: null,
              amountValue: null,
            },
          },
        },
      );
      const body = {
        customer: f.contact,
        intent: f.intent(12),
        source: 'WALK_IN',
      };
      await post('/admin/appointments', 'staff')
        .set('Idempotency-Key', key())
        .send(body)
        .expect(403);
      const assisted = (
        await post('/admin/appointments', 'owner')
          .set('Idempotency-Key', key())
          .send(body)
          .expect(201)
      ).body as BookingView;
      expect(assisted.status).toBe('CONFIRMED');
      const clock = jest
        .spyOn(management, 'now')
        .mockReturnValue(new Date(+new Date(assisted.startAt) + 899999));
      await patch(assisted.id, 'status', 'manager', 1)
        .send({ status: 'NO_SHOW' })
        .expect(409);
      clock.mockReturnValue(new Date(+new Date(assisted.startAt) + 900000));
      await patch(assisted.id, 'status', 'manager', 1)
        .send({ status: 'NO_SHOW' })
        .expect(200);
      expect(
        await connection.db!.collection('slotReservations').countDocuments({
          appointmentId: new Types.ObjectId(assisted.id),
          state: 'BOOKED',
          expiresAt: null,
        }),
      ).toBe(2);
      for (const id of [pending.id, assisted.id])
        expect(await appointment(id)).toMatchObject({
          paidKobo: 0,
          refundedKobo: 0,
          paymentVersion: 0,
        });
    });

    // covers: AC-10, AC-13, AC-14, AC-16.
    it('enforces real session scope, CSRF, guest revocation and MongoDB rate admission before booking mutation', async () => {
      const booking = (
        await post('/public/appointments')
          .set('Idempotency-Key', key())
          .send({ customer: f.contact, intent: f.intent() })
          .expect(201)
      ).body as BookingView;
      const sessionCsrf = (
        await request(app.getHttpServer())
          .get('/api/v1/auth/csrf')
          .set('Cookie', cookie('owner'))
          .expect(200)
      ).body as { csrfToken: string };
      expect(sessionCsrf.csrfToken).toBe(
        csrf.token('session', credentials.get('owner')!),
      );
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/appointments/${booking.id}/status`)
        .set('Cookie', cookie('owner'))
        .set('If-Match', '"appointment-1"')
        .send({ status: 'CANCELLED', reasonCode: 'CUSTOMER_REQUEST' })
        .expect(403);
      await request(app.getHttpServer())
        .get(`/api/v1/admin/appointments/${booking.id}`)
        .set('Cookie', cookie('staff'))
        .expect(404);
      await request(app.getHttpServer())
        .get(`/api/v1/admin/appointments/${booking.id}`)
        .set('Cookie', cookie('foreign'))
        .expect(404);
      await request(app.getHttpServer())
        .get('/api/v1/public/appointments/' + booking.reference)
        .set('Cookie', cookie('foreign'))
        .set('X-Appointment-Access-Token', booking.accessToken!)
        .expect(403);
      await connection
        .db!.collection('appointments')
        .updateOne(
          { _id: new Types.ObjectId(booking.id), businessId: f.businessId },
          { $inc: { guestAccessVersion: 1 } },
        );
      await request(app.getHttpServer())
        .get('/api/v1/public/appointments/' + booking.reference)
        .set('X-Appointment-Access-Token', booking.accessToken!)
        .expect(404);
      config.set(
        'AUTH_RATE_LIMIT_POLICIES',
        parseAuthRatePolicies(
          '{"bookingHold":{"ipLimit":1,"windowSeconds":3600}}',
        ),
      );
      const intent = f.intent(14);
      await post('/public/appointment-holds')
        .set('Idempotency-Key', key())
        .send(intent)
        .expect(201);
      const count = await connection
        .db!.collection('slotReservations')
        .countDocuments({ businessId: f.businessId });
      const throttled = await post('/public/appointment-holds')
        .set('Idempotency-Key', key())
        .send(f.intent(15))
        .expect(429);
      expect(Number(throttled.headers['retry-after'])).toBeGreaterThan(0);
      expect(
        await connection
          .db!.collection('slotReservations')
          .countDocuments({ businessId: f.businessId }),
      ).toBe(count);
      const persisted = JSON.stringify(await appointment(booking.id));
      for (const credential of [booking.accessToken!, ...credentials.values()])
        expect(persisted).not.toContain(credential);
    });
    // covers: AC-10, AC-11, AC-13. Real revocation followed by a fresh lesser role session.
    it('rejects privileged replay after real membership invalidation and fresh staff authentication context', async () => {
      const booked = (
        await post('/public/appointments')
          .set('Idempotency-Key', key())
          .send({ customer: f.contact, intent: f.intent() })
          .expect(201)
      ).body as BookingView;
      await patch(booked.id, 'status', 'manager', 1)
        .send({ status: 'CANCELLED', reasonCode: 'CUSTOMER_REQUEST' })
        .expect(200);
      const member = (await f.members
        .findOne({ businessId: f.businessId, userId: f.userIds[0] })
        .lean())!;
      const oldCookie = cookie('manager');
      // Generic STAFF activation remains deferred. Exercise the established security writer contract.
      const notify = await runTransactionWithRetry(
        appConnection,
        async (session) => {
          await appConnection
            .db!.collection('businesses')
            .updateOne(
              { _id: f.businessId },
              { $inc: { catalogueWriteVersion: 1 } },
              { session },
            );
          await new UserRepository(
            appConnection.model<User>('User'),
          ).lockActiveIdentity(f.userIds[0], session);
          await new MembershipRepository(
            appConnection.model<Membership>('Membership'),
          ).appendAuthorizationChange(
            trustedBusinessContext(f.businessId),
            member._id,
            { roles: member.roles, status: member.status },
            { roles: [MembershipRole.Staff], status: MembershipStatus.Active },
            f.actor.userId,
            'PHASE_5_FIXTURE_ROLE_CHANGE',
            session,
          );
          return invalidation.revoke(
            {
              userId: f.userIds[0],
              businessId: f.businessId,
              membershipId: member._id,
            },
            null,
            session,
            f.actor.userId,
          );
        },
      );
      notify?.();
      expect(
        await appConnection.model('AuthSession').exists({
          businessId: f.businessId,
          userId: f.userIds[0],
          revokedAt: { $type: 'date' },
        }),
      ).not.toBeNull();
      await request(app.getHttpServer())
        .get(`/api/v1/admin/appointments/${booked.id}`)
        .set('Cookie', oldCookie)
        .expect(401);
      const current = (await f.members.findById(member._id).lean())!;
      const proof = createOpaqueToken(),
        now = new Date();
      await appConnection.model('AuthSession').create({
        selector: proof.selector,
        verifierHash: proof.verifierHash,
        businessId: f.businessId,
        userId: f.userIds[0],
        membershipId: member._id,
        membershipHistoryEventId: current.history.at(-1)!.eventId,
        schemaVersion: 1,
        authenticationMethods: ['PASSWORD', 'TOTP'],
        mfaVerifiedAt: now,
        lastSeenAt: now,
        idleExpiresAt: new Date(+now + 30 * 60000),
        absoluteExpiresAt: new Date(+now + 12 * 3600000),
      });
      credentials.set('manager', proof.token);
      const visible = (
        await request(app.getHttpServer())
          .get(`/api/v1/admin/appointments/${booked.id}`)
          .set('Cookie', cookie('manager'))
          .expect(200)
      ).body as ManagementView;
      expect(visible).not.toHaveProperty('customer');
      await patch(booked.id, 'status', 'manager', 1)
        .send({ status: 'CANCELLED', reasonCode: 'CUSTOMER_REQUEST' })
        .expect(403);
      expect(await appointment(booked.id)).toMatchObject({
        status: 'CANCELLED',
        eventVersion: 2,
      });
    });
  },
);
