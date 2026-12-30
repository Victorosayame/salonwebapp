import { jest } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import mongoose, {
  Types,
  type Connection,
  type InferSchemaType,
} from 'mongoose';
import { AppointmentSchema } from '../src/appointments/appointment.schema';
import { ReservationSchema } from '../src/appointments/reservation.schema';
import { AppointmentManagementService } from '../src/appointments/appointment-management.service';
import { bookingFixture } from './booking-fixture';
import { deployDatabaseIndexes } from '../src/database/migrations';
import {
  ConfirmationMode,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../src/core/core.enums';
import type { AuthenticatedContext } from '../src/auth/auth.types';
import { SchedulingService } from '../src/scheduling/scheduling.service';
import { barrier } from './transaction-barrier';
const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
const key = () => randomBytes(24).toString('base64url');
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Dedicated retaining credentials required');
(uri ? describe : describe.skip)('retaining appointment management', () => {
  let connection: Connection, f: Awaited<ReturnType<typeof bookingFixture>>;
  let ledger: unknown[];
  let management: AppointmentManagementService;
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
    management = new AppointmentManagementService(connection, f.booking);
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
  const tag = (version = 1) => `"appointment-${version}"`;
  const cancel = (id: string, version = 1) =>
    management.status(f.actor, id, tag(version), {
      status: 'CANCELLED',
      reasonCode: 'CUSTOMER_REQUEST',
    });
  const move = (id: string, hour = 11, version = 1) =>
    management.reschedule(f.actor, id, tag(version), {
      startAt: f.intent(hour).startAt,
    });
  const staffActor = async (index = 0) => {
    const member = await f.members
      .findOne({ businessId: f.businessId, staffProfileId: f.staffIds[index] })
      .lean();
    return {
      businessId: f.businessId,
      userId: f.userIds[index],
      membershipId: member!._id,
      roles: [MembershipRole.Staff],
    } as AuthenticatedContext;
  };
  it('lists filtered pages and rejects foreign and unassigned detail without private hashes', async () => {
    const first = await create(10),
      second = await create(12);
    const page = await management.list(f.actor, {
      limit: 1,
      status: 'CONFIRMED',
    });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe(first.id);
    const next = await management.list(f.actor, {
      limit: 1,
      status: 'CONFIRMED',
      cursor: page.nextCursor!,
    });
    expect(next.items[0].id).toBe(second.id);
    expect(next.nextCursor).toBeNull();
    await expect(
      management.list(f.actor, { cursor: page.nextCursor!, status: 'PENDING' }),
    ).rejects.toThrow();
    expect(await management.list(await staffActor(), {})).toMatchObject({
      items: [{ id: first.id }, { id: second.id }],
    });
    const staff = await management.detail(await staffActor(), first.id);
    expect(staff).not.toHaveProperty('customer');
    expect(staff).not.toHaveProperty('statusHistory');
    await expect(
      management.detail(await staffActor(1), first.id),
    ).rejects.toThrow();
    await expect(
      management.detail(
        { ...f.actor, businessId: new Types.ObjectId() },
        first.id,
      ),
    ).rejects.toThrow();
    const encoded = JSON.stringify(await management.detail(f.actor, first.id));
    for (const secret of [
      'idempotencyKey',
      'idempotencyFingerprint',
      'guestAccessVersion',
      'guestAccessExpiresAt',
      'passwordHash',
    ])
      expect(encoded).not.toContain(secret);
  });
  it('confirms manually once, preserves history and rejects invalid transitions and stale writes', async () => {
    await f.businesses.updateOne(
      { _id: f.businessId },
      { $set: { 'bookingSettings.confirmationMode': ConfirmationMode.Manual } },
    );
    const a = await create();
    const confirmed = await management.status(f.actor, a.id, tag(), {
      status: 'CONFIRMED',
    });
    expect(confirmed.eventVersion).toBe(2);
    const retry = await management.status(f.actor, a.id, tag(), {
      status: 'CONFIRMED',
    });
    expect(retry.eventId).toBe(confirmed.eventId);
    expect(
      (await appointments().findById(a.id).lean())!.statusHistory,
    ).toHaveLength(2);
    await expect(
      management.status(f.actor, a.id, tag(2), { status: 'COMPLETED' }),
    ).rejects.toThrow();
    await expect(cancel(a.id)).rejects.toThrow();
    await expect(
      management.status(await staffActor(), a.id, tag(2), {
        status: 'CANCELLED',
        reasonCode: 'CUSTOMER_REQUEST',
      }),
    ).rejects.toThrow();
  });
  it('rejects confirmation after serving account suspension while preserving explicit resolution', async () => {
    await f.businesses.updateOne(
      { _id: f.businessId },
      { $set: { 'bookingSettings.confirmationMode': ConfirmationMode.Manual } },
    );
    const a = await create();
    await f.users.updateOne(
      { _id: f.userIds[0] },
      { $set: { status: UserStatus.Suspended } },
    );
    await expect(
      management.status(f.actor, a.id, tag(), { status: 'CONFIRMED' }),
    ).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_STAFF_UNAVAILABLE' },
    });
    expect((await appointments().findById(a.id).lean())!.status).toBe(
      'PENDING',
    );
    expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
      2,
    );
    await cancel(a.id);
  });
  it('cancels pending deposits explicitly without marking payment and releases only owned rows', async () => {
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
    const a = await create(),
      b = await create(12);
    expect(a.status).toBe('PENDING_PAYMENT');
    await expect(
      management.status(f.actor, a.id, tag(), { status: 'CONFIRMED' }),
    ).rejects.toThrow();
    await cancel(a.id);
    await cancel(a.id);
    expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
      0,
    );
    expect(
      await reservations().countDocuments({ appointmentId: b.id }),
    ).toBeGreaterThan(0);
    const row = await appointments().findById(a.id).lean();
    expect(row).toMatchObject({
      status: 'CANCELLED',
      paidKobo: 0,
      refundedKobo: 0,
      paymentVersion: 0,
      eventVersion: 2,
    });
  });
  it('enforces cancellation and move notice and restricts exceptions to management', async () => {
    const a = await create();
    await f.businesses.updateOne(
      { _id: f.businessId },
      { $set: { 'bookingSettings.cancellationNoticeMinutes': 10000 } },
    );
    await expect(cancel(a.id)).rejects.toThrow();
    await expect(move(a.id)).rejects.toThrow();
    await management.reschedule(f.actor, a.id, tag(), {
      startAt: f.intent(11).startAt,
      overrideReasonCode: 'MANAGER_EXCEPTION',
    });
    await management.status(f.actor, a.id, tag(2), {
      status: 'CANCELLED',
      reasonCode: 'MANAGER_EXCEPTION',
      overrideReasonCode: 'MANAGER_EXCEPTION',
    });
  });
  it('reschedules across owned slots while preserving all time only snapshots', async () => {
    const a = await create();
    const before = (await appointments().findById(a.id).lean())!;
    const result = await management.reschedule(f.actor, a.id, tag(), {
      startAt: f.date + 'T10:15:00+01:00',
    });
    const after = (await appointments().findById(a.id).lean())!;
    expect(result.eventVersion).toBe(2);
    expect(after.services).toEqual(before.services);
    expect(after.idempotencyKey).toBe(before.idempotencyKey);
    expect(after.guestAccessExpiresAt).toEqual(before.guestAccessExpiresAt);
    expect(after.scheduleHistory[0].staffSnapshot!.displayName).toBe(
      before.staffSnapshot.displayName,
    );
    expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
      2,
    );
    expect(
      (
        await management.reschedule(f.actor, a.id, tag(), {
          startAt: f.date + 'T10:15:00+01:00',
        })
      ).eventVersion,
    ).toBe(2);
  });
  it('reassigns eligible professionals with fresh durations and preserved former names, price and policies', async () => {
    const a = await create();
    const before = (await appointments().findById(a.id).lean())!;
    await f.profiles.updateOne(
      { _id: f.staffIds[0] },
      { $set: { displayName: 'Changed after booking' } },
    );
    await f.services.updateOne(
      { _id: f.serviceRecords[0]._id },
      { $set: { priceKobo: 20000, bufferBeforeMinutes: 15 } },
    );
    const result = await management.reschedule(f.actor, a.id, tag(), {
      staffProfileId: String(f.staffIds[1]),
    });
    expect(result.staffProfileId).toBe(String(f.staffIds[1]));
    const after = (await appointments().findById(a.id).lean())!;
    expect(after.services[0]).toMatchObject({
      priceKobo: 10000,
      durationMinutes: 45,
      bufferBeforeMinutes: 0,
    });
    expect(after.scheduleHistory[0].staffSnapshot!.displayName).toBe(
      before.staffSnapshot.displayName,
    );
    expect(after.scheduleHistory[0].services).toEqual(before.services);
    expect(after.depositPolicySnapshot).toEqual(before.depositPolicySnapshot);
    expect(after._id).toEqual(before._id);
    await f.profiles.updateOne(
      { _id: f.staffIds[1] },
      { $set: { displayName: 'Changed after rescheduling' } },
    );
    expect(
      (await appointments().findById(a.id).lean())!.staffSnapshot.displayName,
    ).toBe('Fictional professional 1');
    const document = (await appointments().findById(a.id))!;
    document.scheduleHistory[0].staffSnapshot!.displayName =
      'Attempted rewrite';
    await expect(document.save()).rejects.toThrow('immutable');
  });
  it('rejects foreign reassignment and unavailable replacement without losing the original', async () => {
    const a = await create(),
      b = await create(12);
    const before = (await appointments().findById(a.id).lean())!;
    await expect(
      management.reschedule(f.actor, a.id, tag(), {
        staffProfileId: String(new Types.ObjectId()),
      }),
    ).rejects.toThrow();
    await expect(move(a.id, 12)).rejects.toThrow();
    expect(await appointments().findById(a.id).lean()).toEqual(before);
    expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
      2,
    );
    expect(await reservations().countDocuments({ appointmentId: b.id })).toBe(
      2,
    );
  });
  it.each(['cancel', 'move', 'complete'] as const)(
    'rolls back %s after slot effects and before appointment persistence',
    async (operation) => {
      const a = await create();
      if (operation === 'complete') {
        const start = (await appointments().findById(a.id).lean())!.startAt;
        jest.spyOn(management, 'now').mockReturnValue(start);
        await management.status(f.actor, a.id, tag(), {
          status: 'IN_PROGRESS',
        });
      }
      const before = await appointments().findById(a.id).lean();
      const slots = await reservations()
        .find({ appointmentId: a.id })
        .sort({ slotStartAt: 1 })
        .lean();
      const boundary = appointments().collection;
      const spy = jest
        .spyOn(boundary, 'replaceOne')
        .mockRejectedValueOnce(new Error('Injected final write failure'));
      if (operation === 'cancel')
        await expect(cancel(a.id)).rejects.toThrow('Injected');
      else if (operation === 'move')
        await expect(move(a.id)).rejects.toThrow('Injected');
      else
        await expect(
          management.status(f.actor, a.id, tag(2), { status: 'COMPLETED' }),
        ).rejects.toThrow('Injected');
      spy.mockRestore();
      expect(await appointments().findById(a.id).lean()).toEqual(before);
      expect(
        await reservations()
          .find({ appointmentId: a.id })
          .sort({ slotStartAt: 1 })
          .lean(),
      ).toEqual(slots);
    },
  );
  it.each(['move', 'confirm'] as const)(
    'arbitrates concurrent cancellation versus %s with one event',
    async (operation) => {
      if (operation === 'confirm')
        await f.businesses.updateOne(
          { _id: f.businessId },
          {
            $set: {
              'bookingSettings.confirmationMode': ConfirmationMode.Manual,
            },
          },
        );
      const a = await create();
      const results = await Promise.allSettled([
        cancel(a.id),
        operation === 'move'
          ? move(a.id)
          : management.status(f.actor, a.id, tag(), { status: 'CONFIRMED' }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const row = (await appointments().findById(a.id).lean())!;
      expect(row.eventVersion).toBe(2);
      expect(row.statusHistory).toHaveLength(2);
      expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
        row.status === 'CANCELLED' ? 0 : 2,
      );
    },
  );
  it('attributes manager completion to serving staff, preserves proof and never releases early capacity', async () => {
    const a = await create();
    const start = (await appointments().findById(a.id).lean())!.startAt;
    await expect(
      management.status(f.actor, a.id, tag(), { status: 'IN_PROGRESS' }),
    ).rejects.toThrow();
    jest.spyOn(management, 'now').mockReturnValue(start);
    await management.status(await staffActor(), a.id, tag(), {
      status: 'IN_PROGRESS',
    });
    await f.members.updateOne(
      { _id: f.actor.membershipId },
      { $set: { roles: [MembershipRole.Manager] } },
    );
    const manager = { ...f.actor, roles: [MembershipRole.Manager] };
    const results = await Promise.all([
      management.status(manager, a.id, tag(2), { status: 'COMPLETED' }),
      management.status(manager, a.id, tag(2), { status: 'COMPLETED' }),
    ]);
    expect(results[0].eventId).toBe(results[1].eventId);
    const row = (await appointments().findById(a.id).lean())!;
    expect(row.eventVersion).toBe(3);
    const event = row.statusHistory.at(-1)!;
    const member = await f.members.findOne({
      staffProfileId: f.staffIds[0],
      businessId: f.businessId,
    });
    expect(event.actorId).toEqual(f.actor.userId);
    expect(event.completionParticipants).toEqual({
      staffProfileId: f.staffIds[0],
      staffUserId: f.userIds[0],
      staffMembershipId: member!._id,
    });
    expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
      2,
    );
    const document = (await appointments().findById(a.id))!;
    document.statusHistory.at(-1)!.completionParticipants!.staffUserId =
      f.actor.userId;
    await expect(document.save()).rejects.toThrow('immutable');
    await f.users.updateOne(
      { _id: f.userIds[0] },
      { $set: { status: UserStatus.Suspended } },
    );
    await expect(management.detail(await staffActor(), a.id)).rejects.toThrow();
    expect(
      (await appointments().findById(a.id).lean())!.statusHistory.at(-1)!
        .completionParticipants,
    ).toEqual(event.completionParticipants);
  });
  it('applies the exact no show grace boundary and retains reservations', async () => {
    const a = await create();
    const start = (await appointments().findById(a.id).lean())!.startAt;
    const clock = jest
      .spyOn(management, 'now')
      .mockReturnValue(new Date(+start + 899999));
    await expect(
      management.status(f.actor, a.id, tag(), { status: 'NO_SHOW' }),
    ).rejects.toThrow();
    clock.mockReturnValue(new Date(+start + 900000));
    await management.status(f.actor, a.id, tag(), { status: 'NO_SHOW' });
    expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
      2,
    );
    await expect(move(a.id)).rejects.toThrow();
  });
  it('preserves appointments during immediate suspension and exposes only scoped management exceptions', async () => {
    const a = await create();
    await f.members.updateOne(
      { businessId: f.businessId, staffProfileId: f.staffIds[0] },
      { $set: { status: MembershipStatus.Suspended } },
    );
    const review = {
      needsReview: 'true',
      from: f.date + 'T00:00:00Z',
      to: f.date + 'T23:59:00Z',
    };
    expect(
      (await management.list(f.actor, review)).items.map((r) => r.id),
    ).toEqual([a.id]);
    await expect(
      management.list(await staffActor(1), review),
    ).rejects.toThrow();
    expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
      2,
    );
    await management.reschedule(f.actor, a.id, tag(), {
      staffProfileId: String(f.staffIds[1]),
    });
    expect((await management.list(f.actor, review)).items).toHaveLength(0);
    await f.users.updateOne(
      { _id: f.userIds[1] },
      { $set: { status: UserStatus.Deactivated } },
    );
    expect((await management.list(f.actor, review)).items).toHaveLength(1);
    await cancel(a.id, 2);
  });
  it('rejects incompatible schedule changes until explicit cancellation', async () => {
    const a = await create();
    const scheduling = new SchedulingService(connection, f.schedules);
    await expect(
      scheduling.replaceBusinessHours(
        f.actor,
        {
          openingHours: f.calendar.weeklyRules.map((d) => ({
            ...d,
            intervals: [],
          })),
          closures: [],
        },
        '"business-hours-0"',
      ),
    ).rejects.toMatchObject({
      response: { code: 'SCHEDULE_HAS_FUTURE_APPOINTMENTS' },
    });
    expect((await appointments().findById(a.id).lean())!.status).toBe(
      'CONFIRMED',
    );
    await cancel(a.id);
  });
  it('reads legacy completion without fabricating participants and preserves legacy schedule history', async () => {
    const a = await create();
    const row = (await appointments().findById(a.id).lean())!;
    await connection.db!.collection('appointments').updateOne(
      { _id: row._id, businessId: f.businessId },
      {
        $set: { status: 'COMPLETED', 'statusHistory.0.status': 'COMPLETED' },
      },
    );
    const detail = await management.detail(f.actor, a.id);
    expect(detail.statusHistory![0].completionParticipants).toBeNull();
    await expect(
      management.status(f.actor, a.id, tag(), { status: 'CONFIRMED' }),
    ).rejects.toThrow();
    const document = (await appointments().findById(a.id))!;
    await expect(document.validate()).resolves.toBeUndefined();
  });
  it('rejects completion when the serving membership is moved outside the tenant', async () => {
    const a = await create();
    const row = (await appointments().findById(a.id).lean())!;
    jest.spyOn(management, 'now').mockReturnValue(row.startAt);
    await management.status(f.actor, a.id, tag(), { status: 'IN_PROGRESS' });
    const member = await f.members.findOne({
      businessId: f.businessId,
      staffProfileId: f.staffIds[0],
    });
    await connection
      .db!.collection('memberships')
      .updateOne(
        { _id: member!._id },
        { $set: { businessId: new Types.ObjectId() } },
      );
    try {
      await expect(
        management.status(f.actor, a.id, tag(2), { status: 'COMPLETED' }),
      ).rejects.toThrow();
      expect((await appointments().findById(a.id).lean())!.status).toBe(
        'IN_PROGRESS',
      );
    } finally {
      await connection
        .db!.collection('memberships')
        .updateOne(
          { _id: member!._id },
          { $set: { businessId: f.businessId } },
        );
    }
  });
  it.each(['move-first', 'edit-first'] as const)(
    'orders rescheduling against business closure: %s',
    async (order) => {
      const a = await create();
      const gate = barrier();
      const replacement = f.calendar.weeklyRules.map((day) => ({
        ...day,
        intervals: [{ start: '09:00', end: '10:30' }],
      }));
      if (order === 'move-first') {
        const boundary = appointments().collection;
        const original = boundary.replaceOne.bind(
          boundary,
        ) as typeof boundary.replaceOne;
        jest
          .spyOn(boundary, 'replaceOne')
          .mockImplementationOnce(
            async (...args: Parameters<typeof boundary.replaceOne>) => {
              await gate.wait();
              return original(...args);
            },
          );
        const moving = move(a.id);
        await gate.entered;
        const scheduling = new SchedulingService(connection, f.schedules);
        const hours = await scheduling.getBusinessHours(f.actor);
        const editing = scheduling.replaceBusinessHours(
          f.actor,
          { openingHours: replacement, closures: [] },
          `"business-hours-${hours.version}"`,
        );
        gate.release();
        const results = await Promise.allSettled([moving, editing]);
        expect(results[0].status).toBe('fulfilled');
        expect(results[1].status).toBe('rejected');
      } else {
        const scheduling = new SchedulingService(connection, f.schedules);
        const hours = await scheduling.getBusinessHours(f.actor);
        const boundary = f.businesses.collection;
        const original = boundary.updateOne.bind(
          boundary,
        ) as typeof boundary.updateOne;
        jest
          .spyOn(boundary, 'updateOne')
          .mockImplementationOnce(
            async (...args: Parameters<typeof boundary.updateOne>) => {
              await gate.wait();
              return original(...args);
            },
          );
        const editing = scheduling.replaceBusinessHours(
          f.actor,
          { openingHours: replacement, closures: [] },
          `"business-hours-${hours.version}"`,
        );
        await gate.entered;
        const moving = move(a.id);
        gate.release();
        await editing;
        await expect(moving).rejects.toThrow();
        expect((await appointments().findById(a.id).lean())!.eventVersion).toBe(
          1,
        );
      }
      expect(await reservations().countDocuments({ appointmentId: a.id })).toBe(
        2,
      );
    },
  );
  // covers: AC-7, AC-8, AC-10, AC-11. Force each meaningful lifecycle winner.
  for (const kind of [
    'confirmation',
    'rescheduling',
    'two-reschedules',
  ] as const)
    for (const ordering of ['first-request', 'second-request'] as const)
      it(`Phase 5 orders ${kind} with ${ordering} winning`, async () => {
        if (kind === 'confirmation')
          await f.businesses.updateOne(
            { _id: f.businessId },
            {
              $set: {
                'bookingSettings.confirmationMode': ConfirmationMode.Manual,
              },
            },
          );
        const a = await create();
        const first = () =>
          kind === 'two-reschedules' ? move(a.id, 11) : cancel(a.id);
        const second = () =>
          kind === 'confirmation'
            ? management.status(f.actor, a.id, tag(), { status: 'CONFIRMED' })
            : move(a.id, 12);
        const gate = barrier(),
          stale = barrier();
        const boundary = appointments().collection;
        const replace = boundary.replaceOne.bind(
          boundary,
        ) as typeof boundary.replaceOne;
        jest
          .spyOn(boundary, 'replaceOne')
          .mockImplementationOnce(
            async (...args: Parameters<typeof boundary.replaceOne>) => {
              await gate.wait();
              return replace(...args);
            },
          );
        const winning = ordering === 'first-request' ? first() : second();
        await gate.entered;
        const find = boundary.findOne.bind(boundary) as typeof boundary.findOne;
        jest
          .spyOn(boundary, 'findOne')
          .mockImplementationOnce(
            async (...args: Parameters<typeof boundary.findOne>) => {
              const value = await find(...args);
              await stale.wait();
              return value;
            },
          );
        const losing = ordering === 'first-request' ? second() : first();
        const outcomes = Promise.allSettled([winning, losing]);
        await stale.entered;
        stale.release();
        gate.release();
        const results = await outcomes;
        expect(results[0].status).toBe('fulfilled');
        expect(results[1]).toMatchObject({
          status: 'rejected',
          reason: { response: { code: 'APPOINTMENT_VERSION_CONFLICT' } },
        });
        const row = (await appointments().findById(a.id).lean())!;
        expect(row.eventVersion).toBe(2);
        expect(row.statusHistory).toHaveLength(2);
        expect(
          await reservations().countDocuments({ appointmentId: a.id }),
        ).toBe(row.status === 'CANCELLED' ? 0 : 2);
        if (kind === 'two-reschedules')
          expect(row.startAt).toEqual(
            new Date(f.intent(ordering === 'first-request' ? 11 : 12).startAt),
          );
      });
  // covers: AC-10, AC-11, AC-13. Current permission applies even to a known event.
  it('Phase 5 denies privileged status replay after the actor loses management permission', async () => {
    await f.businesses.updateOne(
      { _id: f.businessId },
      { $set: { 'bookingSettings.confirmationMode': ConfirmationMode.Manual } },
    );
    const actor = await staffActor();
    await f.members.updateOne(
      { _id: actor.membershipId },
      { $set: { roles: [MembershipRole.Staff, MembershipRole.Manager] } },
    );
    const a = await create();
    const confirmed = await management.status(actor, a.id, tag(), {
      status: 'CONFIRMED',
    });
    await f.members.updateOne(
      { _id: actor.membershipId },
      { $set: { roles: [MembershipRole.Staff] } },
    );
    expect((await management.detail(actor, a.id)).status).toBe('CONFIRMED');
    await expect(
      management.status(actor, a.id, tag(), { status: 'CONFIRMED' }),
    ).rejects.toMatchObject({ response: { code: 'APPOINTMENT_FORBIDDEN' } });
    expect((await appointments().findById(a.id).lean())!.eventVersion).toBe(
      confirmed.eventVersion,
    );
  });
  // covers: AC-10, AC-11, AC-13. Desk rescheduling does not grant manager exceptions.
  it('Phase 5 denies manager override replay after reduction to desk permissions', async () => {
    const actor = await staffActor();
    await f.members.updateOne(
      { _id: actor.membershipId },
      { $set: { roles: [MembershipRole.Staff, MembershipRole.Manager] } },
    );
    const a = await create();
    await f.businesses.updateOne(
      { _id: f.businessId },
      { $set: { 'bookingSettings.cancellationNoticeMinutes': 10000 } },
    );
    const input = {
      startAt: f.intent(11).startAt,
      overrideReasonCode: 'MANAGER_EXCEPTION' as const,
    };
    await management.reschedule(actor, a.id, tag(), input);
    await f.members.updateOne(
      { _id: actor.membershipId },
      { $set: { roles: [MembershipRole.Staff, MembershipRole.Receptionist] } },
    );
    await expect(
      management.reschedule(actor, a.id, tag(), input),
    ).rejects.toMatchObject({ response: { code: 'APPOINTMENT_FORBIDDEN' } });
    expect((await appointments().findById(a.id).lean())!.eventVersion).toBe(2);
  });
});
