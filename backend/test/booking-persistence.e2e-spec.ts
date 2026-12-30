import { AppointmentSchema } from '../src/appointments/appointment.schema';
import { ReservationSchema } from '../src/appointments/reservation.schema';
import { jest } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import mongoose, {
  Types,
  type Connection,
  type ClientSession,
  type InferSchemaType,
} from 'mongoose';
import { bookingFixture } from './booking-fixture';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { barrier } from './transaction-barrier';
import { CatalogueService } from '../src/services/catalogue.service';
import { StaffService } from '../src/staff/staff.service';
import { SchedulingService } from '../src/scheduling/scheduling.service';
import { UserRepository } from '../src/users/user.repository';
import { runTransactionWithRetry } from '../src/core/transaction';
import { UserStatus, MembershipStatus } from '../src/core/core.enums';
import { MembershipRepository } from '../src/memberships/membership.repository';
import { signBookingProof } from '../src/appointments/booking.crypto';

type InsertBoundary = {
  insertOne(
    doc: unknown,
    options?: { session?: ClientSession },
  ): Promise<unknown>;
};
const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
const key = () => randomBytes(24).toString('base64url');
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Dedicated retaining credentials required');
(uri ? describe : describe.skip)('retaining transactional booking', () => {
  let connection: Connection, f: Awaited<ReturnType<typeof bookingFixture>>;
  let ledger: unknown[];
  const originals: {
    collection: string;
    row: mongoose.mongo.WithId<mongoose.mongo.Document>;
  }[] = [];
  beforeAll(async () => {
    if (
      !uri ||
      uri === process.env.MONGODB_URI ||
      process.env.AUTH_PERSISTENCE_TEST_DATABASE !== 'salon_test_002' ||
      new mongoose.mongo.MongoClient(uri).options.dbName !== 'salon_test_002'
    )
      throw new Error('Only salon_test_002 is authorized');
    connection = mongoose.createConnection(uri, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 20000,
    });
    await connection.asPromise();
    if (connection.db?.databaseName !== 'salon_test_002')
      throw new Error('Wrong test target');
    expect(
      await deployDatabaseIndexes(connection.db, 'verify', 'booking-preflight'),
    ).toEqual({ created: 0, verified: 57 });
    ledger = await connection.db
      .collection('databaseMigrations')
      .find()
      .sort({ migrationId: 1 })
      .toArray();
    expect(ledger).toHaveLength(6);
    f = await bookingFixture(connection);
    for (const name of [
      'businesses',
      'services',
      'staffProfiles',
      'staffSchedules',
      'memberships',
      'users',
    ]) {
      const filter =
        name === 'businesses'
          ? { _id: f.businessId }
          : name === 'users'
            ? { _id: { $in: f.allUserIds } }
            : { businessId: f.businessId };
      originals.push(
        ...(await connection.db.collection(name).find(filter).toArray()).map(
          (row) => ({ collection: name, row }),
        ),
      );
    }
  });
  beforeEach(async () => {
    if (!f) return;
    await connection
      .db!.collection('appointments')
      .deleteMany({ businessId: f.businessId });
    await connection
      .db!.collection('slotReservations')
      .deleteMany({ businessId: f.businessId });
    for (const { collection, row } of originals)
      await connection
        .db!.collection(collection)
        .replaceOne({ _id: row._id }, row);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    if (!connection) return;
    try {
      if (f) {
        for (const name of [
          'appointments',
          'slotReservations',
          'services',
          'staffProfiles',
          'staffSchedules',
          'memberships',
        ])
          await connection
            .db!.collection(name)
            .deleteMany({ businessId: f.businessId });
        await f.businesses.deleteOne({ _id: f.businessId });
        await f.users.deleteMany({ _id: { $in: f.allUserIds } });
      }
      if (ledger) {
        expect(
          await deployDatabaseIndexes(
            connection.db!,
            'verify',
            'booking-postflight',
          ),
        ).toEqual({ created: 0, verified: 57 });
        expect(
          await connection
            .db!.collection('databaseMigrations')
            .find()
            .sort({ migrationId: 1 })
            .toArray(),
        ).toEqual(ledger);
      }
    } finally {
      await connection.close();
    }
  });
  const appointments = () =>
    connection.model<InferSchemaType<typeof AppointmentSchema>>('Appointment');
  const reservations = () =>
    connection.model<InferSchemaType<typeof ReservationSchema>>(
      'SlotReservation',
    );
  const create = (hour = 10, any = false, idempotencyKey = key()) =>
    f.booking.create(
      { customer: f.contact, intent: f.intent(hour, any) },
      idempotencyKey,
    );
  it('allows one winner for different conversion keys and never substitutes suspended ANY staff', async () => {
    const hold = await f.booking.hold(f.intent(10, true), key());
    const outcomes = await Promise.allSettled([
      f.booking.create(
        { customer: f.contact, reservationId: hold.reservationId },
        key(),
        hold.holdToken,
      ),
      f.booking.create(
        { customer: f.contact, reservationId: hold.reservationId },
        key(),
        hold.holdToken,
      ),
    ]);
    expect(
      outcomes.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      await appointments().countDocuments({ businessId: f.businessId }),
    ).toBe(1);
    const other = await f.booking.hold(f.intent(12, true), key());
    await f.members.updateOne(
      {
        businessId: f.businessId,
        staffProfileId: new Types.ObjectId(other.staffProfileId),
      },
      { $set: { status: MembershipStatus.Suspended } },
    );
    await expect(
      f.booking.create(
        { customer: f.contact, reservationId: other.reservationId },
        key(),
        other.holdToken,
      ),
    ).rejects.toThrow();
    expect(
      await appointments().countDocuments({ businessId: f.businessId }),
    ).toBe(1);
    await f.members.updateOne(
      { businessId: f.businessId, staffProfileId: f.staffIds[0] },
      { $set: { status: MembershipStatus.Active } },
    );
    await f.users.updateOne(
      { _id: f.userIds[0] },
      { $set: { status: UserStatus.Deactivated } },
    );
    expect((await create(14, true)).staff.id).toBe(f.staffIds[1].toHexString());
  });
  it('rolls back transient work and retries an ambiguous commit without duplicate appointments', async () => {
    const transient = new mongoose.mongo.MongoServerError({
      message: 'injected transient failure',
      code: 112,
    });
    transient.addErrorLabel('TransientTransactionError');
    jest
      .spyOn(appointments().collection, 'insertOne')
      .mockRejectedValueOnce(transient);
    await expect(create()).resolves.toBeDefined();
    expect(
      await reservations().countDocuments({ businessId: f.businessId }),
    ).toBe(2);
    const original = connection.startSession.bind(
      connection,
    ) as Connection['startSession'];
    jest
      .spyOn(connection, 'startSession')
      .mockImplementationOnce(async (...args: Parameters<typeof original>) => {
        const session = await original(...args);
        const commit = session.commitTransaction.bind(
          session,
        ) as ClientSession['commitTransaction'];
        let lost = false;
        session.commitTransaction = async () => {
          await commit();
          if (!lost) {
            lost = true;
            const error = new mongoose.mongo.MongoServerError({
              message: 'injected lost commit response',
            });
            error.addErrorLabel('UnknownTransactionCommitResult');
            throw error;
          }
        };
        return session;
      });
    const retryKey = key();
    const booked = await create(12, false, retryKey);
    expect(await create(12, false, retryKey)).toEqual(booked);
    expect(
      await appointments().countDocuments({ businessId: f.businessId }),
    ).toBe(2);
  });
  it('creates a complete ordered SPECIFIC hold, replays identical input and converts atomically', async () => {
    const intent = f.intent(
      10,
      false,
      f.serviceRecords.map((s) => s._id.toHexString()),
    );
    const idempotencyKey = key();
    const hold = await f.booking.hold(intent, idempotencyKey);
    const retry = await f.booking.hold(intent, idempotencyKey);
    expect(retry).toEqual(hold);
    const held = await reservations()
      .find({ businessId: f.businessId, reservationId: hold.reservationId })
      .sort({ slotStartAt: 1 });
    expect(held).toHaveLength(5);
    expect(held.filter((r) => r.isHoldAnchor)).toHaveLength(1);
    expect(held[0].holdIntent!.serviceIds.map(String)).toEqual(
      intent.serviceIds,
    );
    expect(held[0].holdIntent!.selection).toBe('SPECIFIC');
    const createKey = key();
    const input = { customer: f.contact, reservationId: hold.reservationId };
    const [first, second] = await Promise.all([
      f.booking.create(input, createKey, hold.holdToken),
      f.booking.create(input, createKey, hold.holdToken),
    ]);
    expect(second).toEqual(first);
    expect(
      await appointments().countDocuments({ businessId: f.businessId }),
    ).toBe(1);
    const booked = await reservations().find({ businessId: f.businessId });
    expect(
      booked.every(
        (r) =>
          r.state === 'BOOKED' &&
          r.expiresAt === null &&
          String(r.appointmentId) === first.id,
      ),
    ).toBe(true);
    await expect(f.booking.hold(intent, idempotencyKey)).rejects.toMatchObject({
      response: { code: 'HOLD_ALREADY_CONSUMED' },
    });
    expect(
      (await f.booking.lookup(first.reference, first.accessToken)).reference,
    ).toBe(first.reference);
  });
  it('preserves ANY intent and actual professional, rejects input changes and retains the original winner', async () => {
    const intent = f.intent(10, true);
    const retryKey = key();
    const hold = await f.booking.hold(intent, retryKey);
    const anchor = await reservations().findOne({
      businessId: f.businessId,
      reservationId: hold.reservationId,
      isHoldAnchor: true,
    });
    expect(anchor!.holdIntent!.selection).toBe('ANY');
    expect(anchor!.holdIntent!.requestedStaffProfileId).toBeNull();
    await expect(
      f.booking.hold(f.intent(11, true), retryKey),
    ).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
    await expect(
      f.booking.create(
        {
          customer: f.contact,
          reservationId: hold.reservationId,
          intent: {
            ...intent,
            staffSelection: undefined,
            staffProfileId: f.staffIds[1].toHexString(),
          },
        },
        key(),
        hold.holdToken,
      ),
    ).rejects.toMatchObject({ response: { code: 'HOLD_INTENT_MISMATCH' } });
    const created = await f.booking.create(
      { customer: f.contact, reservationId: hold.reservationId },
      key(),
      hold.holdToken,
    );
    expect(created.staff.id).toBe(hold.staffProfileId);
  });
  it('uses the exact five minute boundary, reclaims expired slots and cannot release a new owner', async () => {
    const hold = await f.booking.hold(f.intent(), key());
    const row = await reservations().findOne({
      reservationId: hold.reservationId,
    });
    expect(
      new Date(hold.expiresAt).getTime() - row!.createdAt.getTime(),
    ).toBeLessThanOrEqual(300000);
    expect(
      new Date(hold.expiresAt).getTime() - row!.createdAt.getTime(),
    ).toBeGreaterThan(295000);
    const expired = new Date(Date.now() - 1);
    await connection
      .db!.collection('slotReservations')
      .updateMany(
        { businessId: f.businessId },
        { $set: { expiresAt: expired } },
      );
    await expect(
      f.booking.create(
        { customer: f.contact, reservationId: hold.reservationId },
        key(),
        hold.holdToken,
      ),
    ).rejects.toThrow();
    const replacement = await f.booking.hold(f.intent(), key());
    await f.booking.release(hold.reservationId, hold.holdToken);
    expect(
      await reservations().countDocuments({
        businessId: f.businessId,
        reservationId: replacement.reservationId,
      }),
    ).toBe(2);
  });
  it('prevents competing holds and direct bookings while allowing adjacent times and ANY fallback', async () => {
    const results = await Promise.allSettled([
      f.booking.hold(f.intent(), key()),
      f.booking.hold(f.intent(), key()),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const any = await create(10, true);
    expect(any.staff.id).toBe(f.staffIds[1].toHexString());
    const adjacent = { ...f.intent(), startAt: f.date + 'T10:30:00+01:00' };
    await expect(
      f.booking.create({ customer: f.contact, intent: adjacent }, key()),
    ).resolves.toBeDefined();
  });
  it('allows exactly one simultaneous overlapping direct booking and replays without creating identities', async () => {
    const before = [
      await f.users.countDocuments({ _id: { $in: f.allUserIds } }),
      await f.members.countDocuments({ businessId: f.businessId }),
    ];
    const results = await Promise.allSettled([create(), create()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(
      await appointments().countDocuments({ businessId: f.businessId }),
    ).toBe(1);
    const idempotencyKey = key();
    const winner = await create(12, true, idempotencyKey);
    const repeated = await create(12, true, idempotencyKey);
    expect(repeated).toEqual(winner);
    await expect(create(13, true, idempotencyKey)).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_CONFLICT' },
    });
    expect([
      await f.users.countDocuments({ _id: { $in: f.allUserIds } }),
      await f.members.countDocuments({ businessId: f.businessId }),
    ]).toEqual(before);
  });
  it('rolls back multi-slot allocation and converted ownership on appointment insert failure', async () => {
    const insert = jest
      .spyOn(appointments().collection, 'insertOne')
      .mockRejectedValueOnce(new Error('injected appointment insert failure'));
    await expect(create()).rejects.toThrow('injected');
    expect(
      await reservations().countDocuments({ businessId: f.businessId }),
    ).toBe(0);
    insert.mockRestore();
    const hold = await f.booking.hold(f.intent(), key());
    jest
      .spyOn(appointments().collection, 'insertOne')
      .mockRejectedValueOnce(new Error('injected conversion failure'));
    await expect(
      f.booking.create(
        { customer: f.contact, reservationId: hold.reservationId },
        key(),
        hold.holdToken,
      ),
    ).rejects.toThrow('injected');
    expect(
      (await reservations().find({ businessId: f.businessId })).every(
        (r) => r.state === 'HOLD' && r.appointmentId === null,
      ),
    ).toBe(true);
  });
  it.each([
    'missing',
    'malformed',
    'fragment',
    'changedPrice',
    'changedDuration',
    'changedDeposit',
    'superseded',
    'substituted',
  ])('rejects incomplete or changed holds (%s)', async (kind) => {
    const hold = await f.booking.hold(f.intent(), key());
    if (kind === 'missing')
      await connection
        .db!.collection('slotReservations')
        .updateOne(
          { reservationId: hold.reservationId, isHoldAnchor: true },
          { $unset: { holdIntent: '' } },
        );
    if (kind === 'malformed')
      await connection
        .db!.collection('slotReservations')
        .updateOne(
          { reservationId: hold.reservationId, isHoldAnchor: true },
          { $set: { 'holdIntent.serviceIds': [] } },
        );
    if (kind === 'fragment')
      await reservations().deleteOne({
        reservationId: hold.reservationId,
        isHoldAnchor: false,
      });
    if (kind === 'superseded')
      await connection
        .db!.collection('slotReservations')
        .updateMany(
          { reservationId: hold.reservationId },
          { $inc: { holdTokenVersion: 1 } },
        );
    if (kind === 'substituted')
      await connection
        .db!.collection('slotReservations')
        .updateMany(
          { reservationId: hold.reservationId },
          { $set: { staffProfileId: f.staffIds[1] } },
        );
    if (kind === 'changedPrice')
      await f.services.updateOne(
        { _id: f.serviceRecords[0]._id },
        { $set: { priceKobo: 20000 } },
      );
    if (kind === 'changedDuration')
      await f.profiles.updateOne(
        { _id: f.staffIds[0] },
        { $set: { 'serviceAssignments.0.durationMinutes': 45 } },
      );
    if (kind === 'changedDeposit')
      await f.services.updateOne(
        { _id: f.serviceRecords[0]._id },
        {
          $set: {
            depositPolicy: {
              mode: 'REQUIRED',
              amountType: 'FIXED',
              amountValue: 5000,
            },
          },
        },
      );
    await expect(
      f.booking.create(
        { customer: f.contact, reservationId: hold.reservationId },
        key(),
        hold.holdToken,
      ),
    ).rejects.toThrow();
    expect(
      await appointments().countDocuments({ businessId: f.businessId }),
    ).toBe(0);
  });
  it('arbitrates expiry against conversion on the same slot rows and rejects a second conversion key', async () => {
    const hold = await f.booking.hold(f.intent(), key());
    const gate = barrier(),
      collection = appointments().collection as unknown as InsertBoundary,
      original = collection.insertOne.bind(
        collection,
      ) as InsertBoundary['insertOne'];
    jest
      .spyOn(collection, 'insertOne')
      .mockImplementationOnce(async (...args: Parameters<typeof original>) => {
        await gate.wait();
        return original(...args);
      });
    const pending = f.booking.create(
      { customer: f.contact, reservationId: hold.reservationId },
      key(),
      hold.holdToken,
    );
    await gate.entered;
    const expiry = runTransactionWithRetry(connection, (session) =>
      reservations().updateMany(
        {
          businessId: f.businessId,
          reservationId: hold.reservationId,
          state: 'HOLD',
        },
        { $set: { expiresAt: new Date(Date.now() - 1) } },
        { session },
      ),
    );
    gate.release();
    const created = await pending;
    await expiry;
    expect(
      (await reservations().find({ businessId: f.businessId })).every(
        (r) => r.state === 'BOOKED' && r.expiresAt === null,
      ),
    ).toBe(true);
    await expect(
      f.booking.create(
        { customer: f.contact, reservationId: hold.reservationId },
        key(),
        hold.holdToken,
      ),
    ).rejects.toThrow();
    expect(created.status).toBe('CONFIRMED');
  });
  it('rejects conversion when expiry commits before the conditional ownership write', async () => {
    const hold = await f.booking.hold(f.intent(), key());
    const session = await connection.startSession();
    session.startTransaction();
    const gate = barrier();
    try {
      await connection
        .db!.collection('slotReservations')
        .updateMany(
          { businessId: f.businessId, reservationId: hold.reservationId },
          { $set: { expiresAt: new Date(Date.now() - 1) } },
          { session },
        );
      type UpdateBoundary = {
        updateMany(
          filter: unknown,
          update: unknown,
          options?: { session?: ClientSession },
        ): Promise<unknown>;
      };
      const collection = reservations().collection as unknown as UpdateBoundary,
        original = collection.updateMany.bind(
          collection,
        ) as UpdateBoundary['updateMany'];
      jest
        .spyOn(collection, 'updateMany')
        .mockImplementationOnce(
          async (...args: Parameters<typeof original>) => {
            await gate.wait();
            return original(...args);
          },
        );
      const pending = f.booking.create(
        { customer: f.contact, reservationId: hold.reservationId },
        key(),
        hold.holdToken,
      );
      await Promise.race([
        gate.entered,
        pending.then(() => {
          throw new Error('Expected a conversion write pause');
        }),
      ]);
      await session.commitTransaction();
      gate.release();
      await expect(pending).rejects.toThrow();
      expect(
        await appointments().countDocuments({ businessId: f.businessId }),
      ).toBe(0);
    } finally {
      gate.release();
      if (session.inTransaction()) await session.abortTransaction();
      await session.endSession();
    }
  });
  it('resolves confirmation and pending deposit states without fabricated payment', async () => {
    await f.businesses.updateOne(
      { _id: f.businessId },
      { $set: { 'bookingSettings.confirmationMode': 'MANUAL' } },
    );
    expect((await create()).status).toBe('PENDING');
    await f.businesses.updateOne(
      { _id: f.businessId },
      { $set: { 'bookingSettings.confirmationMode': 'AUTOMATIC' } },
    );
    await f.services.updateOne(
      { _id: f.serviceRecords[0]._id },
      {
        $set: {
          depositPolicy: {
            mode: 'REQUIRED',
            amountType: 'FIXED',
            amountValue: 5000,
          },
        },
      },
    );
    expect((await create(12)).status).toBe('PENDING_PAYMENT');
    expect(
      (await appointments().find({ businessId: f.businessId })).every(
        (r) => r.paidKobo === 0 && r.paymentVersion === 0,
      ),
    ).toBe(true);
    await f.services.updateOne(
      { _id: f.serviceRecords[0]._id },
      {
        $set: {
          depositPolicy: {
            mode: 'OPTIONAL',
            amountType: 'FIXED',
            amountValue: 5000,
          },
        },
      },
    );
    expect((await create(14)).status).toBe('CONFIRMED');
  });
  it('protects guest grant purpose, tenant, version, expiry and original replay privilege', async () => {
    const idempotencyKey = key();
    const created = await create(10, false, idempotencyKey);
    await expect(f.booking.lookup(created.reference)).rejects.toThrow();
    await expect(
      f.booking.lookup(created.reference, created.accessToken + 'x'),
    ).rejects.toThrow();
    await appointments().updateOne(
      { _id: created.id },
      { $inc: { guestAccessVersion: 1 } },
    );
    await expect(
      f.booking.lookup(created.reference, created.accessToken),
    ).rejects.toThrow();
    expect(
      (await create(10, false, idempotencyKey)).accessToken,
    ).toBeUndefined();
    const foreign = signBookingProof(
      {
        purpose: 'APPOINTMENT',
        businessId: new Types.ObjectId().toHexString(),
        subject: created.id,
        version: 2,
        expiry: Date.now() + 60000,
        fingerprint: null,
      },
      f.config.getOrThrow('BOOKING_KEYRING'),
    );
    await expect(
      f.booking.lookup(created.reference, foreign),
    ).rejects.toThrow();
    await expect(
      f.booking.create(
        { customer: f.contact, intent: f.intent(12) },
        key(),
        undefined,
        f.customerActor,
        'STAFF',
      ),
    ).rejects.toThrow();
    const assisted = await f.booking.create(
      { customer: f.contact, intent: f.intent(12) },
      key(),
      undefined,
      f.actor,
      'STAFF',
    );
    expect(assisted.status).toBe('CONFIRMED');
    const customerBooking = await f.booking.create(
      { customer: f.contact, intent: f.intent(14) },
      key(),
      undefined,
      f.customerActor,
    );
    expect(customerBooking.accessToken).toBeUndefined();
    expect(
      (
        await f.booking.lookup(
          customerBooking.reference,
          undefined,
          f.customerActor,
        )
      ).reference,
    ).toBe(customerBooking.reference);
    await expect(
      f.booking.lookup(customerBooking.reference, undefined, f.actor),
    ).rejects.toThrow();
  });
  // covers: AC-4, AC-6, AC-9. Both claimants race against physical expired rows.
  it.each(['hold', 'booking'] as const)(
    'Phase 5 gives expired-slot reclamation to the first %s transaction',
    async (first) => {
      const expired = await f.booking.hold(f.intent(), key());
      await connection
        .db!.collection('slotReservations')
        .updateMany(
          { businessId: f.businessId, reservationId: expired.reservationId },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );
      const gate = barrier();
      let paused = false;
      const pause = async () => {
        if (!paused) {
          paused = true;
          await gate.wait();
        }
      };
      const prototype = mongoose.mongo.Collection.prototype;
      const replace = Object.getOwnPropertyDescriptor(prototype, 'replaceOne')!
        .value as typeof prototype.replaceOne;
      jest.spyOn(prototype, 'replaceOne').mockImplementation(async function (
        this: mongoose.mongo.Collection,
        ...args: Parameters<typeof prototype.replaceOne>
      ) {
        if (
          this.collectionName === 'slotReservations' &&
          String(args[0].businessId) === String(f.businessId)
        )
          await pause();
        const execute = replace.bind(this) as typeof prototype.replaceOne;
        return execute(...args);
      });
      const boundary = reservations().collection;
      const insert = boundary.insertOne.bind(
        boundary,
      ) as typeof boundary.insertOne;
      // TTL may already have removed an expired row. Either acquisition path must serialize identically.
      jest
        .spyOn(reservations().collection, 'insertOne')
        .mockImplementationOnce(async (...args: Parameters<typeof insert>) => {
          await pause();
          return insert(...args);
        });
      const hold = () => f.booking.hold(f.intent(), key());
      const winner = first === 'hold' ? hold() : create();
      await gate.entered;
      const loser = first === 'hold' ? create() : hold();
      const outcomes = Promise.allSettled([winner, loser]);
      gate.release();
      const result = await outcomes;
      expect(result[0].status).toBe('fulfilled');
      expect(result[1]).toMatchObject({
        status: 'rejected',
        reason: { response: { code: 'BOOKING_SLOT_UNAVAILABLE' } },
      });
      const rows = await reservations()
        .find({ businessId: f.businessId })
        .lean();
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.reservationId)).size).toBe(1);
      expect(rows[0].reservationId).not.toBe(expired.reservationId);
      expect(
        rows.every((r) => r.state === (first === 'hold' ? 'HOLD' : 'BOOKED')),
      ).toBe(true);
      await f.booking.release(expired.reservationId, expired.holdToken);
      expect(
        await reservations().countDocuments({ businessId: f.businessId }),
      ).toBe(2);
    },
  );
  // covers: AC-2, AC-13, AC-15. Both authoritative writer orderings use the same source fences.
  const kinds = [
    'price',
    'duration',
    'assignment',
    'category',
    'schedule',
    'staffSchedule',
    'staffStatus',
    'membership',
    'user',
    'userSuspension',
  ] as const;
  for (const order of ['booking-first', 'edit-first'] as const)
    for (const kind of kinds)
      it('fences ' + kind + ' changes with ' + order, async () => {
        const userStatus =
          kind === 'userSuspension'
            ? UserStatus.Suspended
            : UserStatus.Deactivated;
        const edit = async () => {
          if (kind === 'price')
            return new CatalogueService(
              f.businesses,
              f.services,
              connection,
            ).writeService(
              f.actor,
              { priceKobo: 20000 },
              f.serviceRecords[0]._id.toHexString(),
              '"service-1"',
            );
          if (kind === 'duration')
            return new StaffService(
              connection,
              f.profiles,
              new UserRepository(f.users),
            ).assign(
              f.actor,
              f.staffIds[0].toHexString(),
              f.serviceRecords[0]._id.toHexString(),
              { durationMinutes: 45, isActive: true },
              '"staff-profile-1"',
            );
          if (kind === 'assignment')
            return new StaffService(
              connection,
              f.profiles,
              new UserRepository(f.users),
            ).assign(
              f.actor,
              String(f.staffIds[0]),
              String(f.serviceRecords[0]._id),
              { durationMinutes: 30, isActive: false },
              '"staff-profile-1"',
            );
          if (kind === 'category') {
            const business = (await f.businesses.findById(f.businessId))!;
            return new CatalogueService(
              f.businesses,
              f.services,
              connection,
            ).writeCategory(
              f.actor,
              { name: 'Updated fictional category' },
              String(business.serviceCategories[0]._id),
              '"category-1"',
            );
          }
          if (kind === 'schedule')
            return new SchedulingService(
              connection,
              f.schedules,
            ).replaceBusinessHours(
              f.actor,
              {
                openingHours: f.calendar.weeklyRules.map((day) => ({
                  ...day,
                  intervals: [],
                })),
                closures: [],
              },
              '"business-hours-0"',
            );
          if (kind === 'staffSchedule')
            return new SchedulingService(
              connection,
              f.schedules,
            ).replaceStaffSchedule(
              f.actor,
              f.staffIds[0].toHexString(),
              {
                ...f.calendar,
                timezone: 'Africa/Lagos',
                effectiveFromLocalDate: new Intl.DateTimeFormat('en-CA', {
                  timeZone: 'Africa/Lagos',
                }).format(new Date()),
                weeklyRules: f.calendar.weeklyRules.map((day) => ({
                  ...day,
                  intervals: [],
                })),
              },
              '"schedule-1"',
            );
          if (kind === 'staffStatus')
            return new StaffService(
              connection,
              f.profiles,
              new UserRepository(f.users),
            ).write(
              f.actor,
              { status: 'INACTIVE' },
              f.staffIds[0].toHexString(),
              '"staff-profile-1"',
            );
          return runTransactionWithRetry(connection, async (session) => {
            if (kind === 'user' || kind === 'userSuspension')
              return new UserRepository(f.users).updateStatus(
                f.userIds[0],
                userStatus,
                session,
              );
            await f.businesses.updateOne(
              { _id: f.businessId },
              { $inc: { catalogueWriteVersion: 1 } },
              { session },
            );
            const member = await f.members
              .findOne({
                businessId: f.businessId,
                staffProfileId: f.staffIds[0],
              })
              .session(session);
            await new MembershipRepository(f.members).appendAuthorizationChange(
              { businessId: f.businessId },
              member!._id,
              member!,
              { roles: member!.roles, status: MembershipStatus.Suspended },
              f.actor.userId,
              'FIXTURE_SECURITY_SUSPENSION',
              session,
            );
          });
        };
        const gate = barrier();
        if (order === 'booking-first') {
          const collection = appointments()
              .collection as unknown as InsertBoundary,
            original = collection.insertOne.bind(
              collection,
            ) as InsertBoundary['insertOne'];
          jest
            .spyOn(collection, 'insertOne')
            .mockImplementationOnce(
              async (...args: Parameters<typeof original>) => {
                await gate.wait();
                return original(...args);
              },
            );
          const pending = create();
          await gate.entered;
          const mutation = edit().then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          );
          gate.release();
          const booking = await pending;
          const outcome = await mutation;
          if (['schedule', 'staffSchedule', 'staffStatus'].includes(kind))
            expect(outcome).toHaveProperty('error');
          else expect(outcome).toHaveProperty('value');
          const saved = await appointments().findById(booking.id);
          expect(saved!.services[0].priceKobo).toBe(10000);
          expect(saved!.services[0].durationMinutes).toBe(30);
          expect(saved!.services[0].categoryName).toBe('Fictional category');
          expect(saved!.status).toBe('CONFIRMED');
        } else {
          // The real editor completes its authoritative write while the transaction remains open.
          const session = await connection.startSession();
          session.startTransaction();
          if (kind !== 'user' && kind !== 'userSuspension')
            await f.businesses.updateOne(
              { _id: f.businessId },
              { $inc: { catalogueWriteVersion: 1 } },
              { session },
            );
          if (kind === 'price')
            await f.services.updateOne(
              { _id: f.serviceRecords[0]._id },
              { $set: { priceKobo: 20000 } },
              { session },
            );
          if (kind === 'duration')
            await f.profiles.updateOne(
              { _id: f.staffIds[0] },
              { $set: { 'serviceAssignments.0.durationMinutes': 45 } },
              { session },
            );
          if (kind === 'assignment')
            await f.profiles.updateOne(
              { _id: f.staffIds[0] },
              { $set: { 'serviceAssignments.0.isActive': false } },
              { session },
            );
          if (kind === 'category')
            await f.businesses.updateOne(
              { _id: f.businessId },
              {
                $set: {
                  'serviceCategories.0.name': 'Updated fictional category',
                },
              },
              { session },
            );
          if (kind === 'schedule')
            await f.businesses.updateOne(
              { _id: f.businessId },
              { $set: { closures: [{ date: f.date, intervals: [] }] } },
              { session },
            );
          if (kind === 'staffSchedule')
            await f.schedules.updateOne(
              { businessId: f.businessId, staffProfileId: f.staffIds[0] },
              {
                $set: {
                  weeklyRules: f.calendar.weeklyRules.map((day) => ({
                    ...day,
                    intervals: [],
                  })),
                },
                $inc: { version: 1 },
              },
              { session },
            );
          if (kind === 'staffStatus')
            await f.profiles.updateOne(
              { _id: f.staffIds[0], businessId: f.businessId },
              { $set: { status: 'INACTIVE' } },
              { session },
            );
          if (kind === 'membership')
            await f.members.updateOne(
              { businessId: f.businessId, staffProfileId: f.staffIds[0] },
              { $set: { status: MembershipStatus.Suspended } },
              { session },
            );
          if (kind === 'user' || kind === 'userSuspension')
            await new UserRepository(f.users).updateStatus(
              f.userIds[0],
              userStatus,
              session,
            );
          const pending = create().then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          );
          await session.commitTransaction();
          await session.endSession();
          const outcome = await pending;
          if (kind === 'price' || kind === 'duration') {
            expect(outcome).toHaveProperty('value');
            if ('value' in outcome)
              expect(
                kind === 'price'
                  ? outcome.value.services[0].priceKobo
                  : outcome.value.services[0].durationMinutes,
              ).toBe(kind === 'price' ? 20000 : 45);
          } else if (kind === 'category') {
            expect(outcome).toHaveProperty('value');
            if ('value' in outcome)
              expect(
                (await appointments().findById(outcome.value.id).lean())!
                  .services[0].categoryName,
              ).toBe('Updated fictional category');
          } else expect(outcome).toHaveProperty('error');
        }
        if (kind === 'userSuspension')
          expect((await f.users.findById(f.userIds[0]).lean())!.status).toBe(
            UserStatus.Suspended,
          );
      });
});
