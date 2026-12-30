import mongoose, { Types, type Connection } from 'mongoose';
import { AppointmentRepository } from '../src/appointments/appointment.repository';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { probeTransactions } from '../src/database/migration-record';
import { fixture } from './appointment-fixture';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Test credentials required');
(uri ? describe : describe.skip)('retaining appointment foundation', () => {
  let connection: Connection;
  let repository: AppointmentRepository;
  const businessId = new Types.ObjectId();
  let before: unknown[];
  beforeAll(async () => {
    if (
      process.env.AUTH_PERSISTENCE_TEST_DATABASE !== 'salon_test_002' ||
      new mongoose.mongo.MongoClient(uri!).options.dbName !== 'salon_test_002'
    )
      throw new Error('Use only salon_test_002');
    connection = mongoose.createConnection(uri!, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
    });
    await connection.asPromise();
    if (connection.db?.databaseName !== 'salon_test_002')
      throw new Error('Wrong target');
    before = await connection.db
      .collection('databaseMigrations')
      .find()
      .sort({ migrationId: 1 })
      .toArray();
    expect(
      await deployDatabaseIndexes(
        connection.db,
        'verify',
        'appointment-preflight',
        'schedule-baseline',
      ),
    ).toEqual({ created: 0, verified: 46 });
    await probeTransactions(connection);
    const applied = await deployDatabaseIndexes(
      connection.db,
      'create',
      'appointment-phase-1',
    );
    expect(applied.verified).toBe(57);
    expect(
      await deployDatabaseIndexes(
        connection.db,
        'create',
        'appointment-replay',
      ),
    ).toEqual({ created: 0, verified: 57 });
    repository = new AppointmentRepository(connection);
  });
  afterAll(async () => {
    if (!connection) return;
    try {
      if (repository) {
        await repository.appointments.deleteMany({ businessId });
        await repository.reservations.deleteMany({ businessId });
        expect(
          await deployDatabaseIndexes(
            connection.db!,
            'verify',
            'appointment-postflight',
          ),
        ).toEqual({ created: 0, verified: 57 });
        expect(
          (
            await connection
              .db!.collection('databaseMigrations')
              .find()
              .sort({ migrationId: 1 })
              .toArray()
          ).slice(0, before.length),
        ).toEqual(before);
      }
    } finally {
      await connection.close();
    }
  });
  it('preserves snapshots, isolates tenant reads and rolls back atomically', async () => {
    const value = fixture(businessId);
    Reflect.deleteProperty(value, 'slots');
    const appointment = await repository.appointments.create(value);
    appointment.services[0].priceKobo = 999;
    await expect(appointment.save()).rejects.toThrow();
    expect(
      (await repository.appointments.findById(appointment._id))!.services[0]
        .priceKobo,
    ).toBe(10000);
    const session = await connection.startSession();
    try {
      await expect(
        session.withTransaction(async () => {
          expect(
            await repository.find(
              new Types.ObjectId(),
              appointment._id,
              session,
            ),
          ).toBeNull();
          const next = fixture(businessId);
          Reflect.deleteProperty(next, 'slots');
          await repository.appointments.create([next], { session });
          throw new Error('injected rollback');
        }),
      ).rejects.toThrow('injected rollback');
      expect(await repository.appointments.countDocuments({ businessId })).toBe(
        1,
      );
    } finally {
      await session.endSession();
    }
  });
  it('enforces duplicate slots and reclaims only expired holds without TTL', async () => {
    const now = new Date();
    const base = {
      businessId,
      staffProfileId: new Types.ObjectId(),
      slotStartAt: new Date('2030-01-01T09:00Z'),
      reservationId: 'test-booked',
      state: 'BOOKED' as const,
      appointmentId: new Types.ObjectId(),
    };
    await repository.reservations.create(base);
    await expect(repository.reservations.create(base)).rejects.toMatchObject({
      code: 11000,
    });
    await repository.reservations.create({
      ...base,
      slotStartAt: new Date('2030-01-01T10:00Z'),
      state: 'HOLD',
      appointmentId: null,
      reservationId: 'expired-test',
      holdIdempotencyKey: 'fixture-digest',
      holdRequestFingerprint: 'fixture-intent',
      holdTokenVersion: 1,
      isHoldAnchor: true,
      holdInputFingerprint: 'a'.repeat(64),
      holdIntent: {
        serviceIds: [new Types.ObjectId()],
        selection: 'ANY',
        startAt: new Date('2030-01-01T10:00Z'),
      },
      expiresAt: now,
    });
    const session = await connection.startSession();
    try {
      await session.withTransaction(() =>
        repository.reclaimExpiredHolds(businessId, now, session),
      );
    } finally {
      await session.endSession();
    }
    expect(
      await repository.reservations.countDocuments({
        businessId,
        state: 'HOLD',
      }),
    ).toBe(0);
    expect(
      await repository.reservations.countDocuments({
        businessId,
        state: 'BOOKED' as const,
      }),
    ).toBe(1);
  });
});
