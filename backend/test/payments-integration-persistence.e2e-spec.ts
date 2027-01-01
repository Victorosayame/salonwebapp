import { jest } from '@jest/globals';
import { createHmac, randomBytes } from 'node:crypto';
import mongoose, { Types, type Connection } from 'mongoose';
import { bookingFixture } from './booking-fixture';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { PaymentRepository } from '../src/payments/payment.repository';
import { PaymentsService } from '../src/payments/payments.service';
import {
  PaymentProvider,
  type DepositInitialization,
  type Initialization,
  type Verification,
} from '../src/payments/payment.provider';
import type { PaymentConfig } from '../src/payments/payment.config';
import { AppointmentManagementService } from '../src/appointments/appointment-management.service';

class SimulatedProvider extends PaymentProvider {
  readonly enabled = true;
  initialize = jest
    .fn<(input: DepositInitialization) => Promise<Initialization>>()
    .mockImplementation((input) =>
      Promise.resolve({
        kind: 'READY',
        reference: input.reference,
        checkoutUrl: 'https://checkout.paystack.com/fictional',
      }),
    );
  verify = jest
    .fn<(reference: string) => Promise<Verification>>()
    .mockImplementation((reference) =>
      Promise.resolve({ kind: 'PENDING', reference, providerMode: 'TEST' }),
    );
}
const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Dedicated retaining credentials required');
const key = () => randomBytes(24).toString('base64url');
(uri ? describe : describe.skip)(
  'retaining simulated Paystack integration',
  () => {
    let connection: Connection,
      f: Awaited<ReturnType<typeof bookingFixture>>,
      service: PaymentsService,
      provider: SimulatedProvider,
      cfg: PaymentConfig;
    let ledger: mongoose.mongo.Document[];
    let clock: Date;
    const context = () => ({ businessId: f.businessId });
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
        await deployDatabaseIndexes(
          connection.db,
          'verify',
          'payments-2a-preflight',
        ),
      ).toEqual({ created: 0, verified: 69 });
      ledger = await connection.db
        .collection('databaseMigrations')
        .find()
        .sort({ migrationId: 1 })
        .toArray();
      expect(ledger).toHaveLength(7);
      f = await bookingFixture(connection);
      cfg = {
        businessId: f.businessId,
        merchantConfigId: 'simulated-2a',
        providerMode: 'TEST',
        secretKey: 'sk_test_' + 'a'.repeat(24),
        signingSecrets: new Map([['whk_current', 'whsec_' + 'b'.repeat(24)]]),
        callbackUrl: 'https://salon.example.test/payment-return',
        providerIoEnabled: false,
        workerEnabled: false,
      };
      f.config.set('PAYMENT_CONFIG', cfg);
    });
    beforeEach(async () => {
      if (!f) return;
      for (const name of [
        'payments',
        'paymentProviderEvents',
        'appointments',
        'slotReservations',
      ])
        await connection
          .db!.collection(name)
          .deleteMany({ businessId: f.businessId });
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
      provider = new SimulatedProvider();
      service = new PaymentsService(connection, f.config, provider);
      clock = new Date();
      service.now = () => clock;
      await service.onModuleInit();
    });
    afterAll(async () => {
      if (!connection) return;
      try {
        if (f) {
          for (const name of [
            'payments',
            'paymentProviderEvents',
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
            await connection
              .db!.collection('databaseMigrations')
              .find()
              .sort({ migrationId: 1 })
              .toArray(),
          ).toEqual(ledger);
          expect(
            await deployDatabaseIndexes(
              connection.db!,
              'verify',
              'payments-2a-postflight',
            ),
          ).toEqual({ created: 0, verified: 69 });
        }
      } finally {
        await connection.close();
      }
    });
    async function book(email = true, hour = 10) {
      return f.booking.create(
        {
          customer: {
            ...f.contact,
            ...(email ? { email: 'fictional.guest@example.test' } : {}),
          },
          intent: f.intent(hour),
        },
        key(),
      );
    }
    type Booking = Awaited<ReturnType<typeof book>>;
    const input = (
      b: Booking,
      selection: 'REQUIRED' | 'INCLUDE_OPTIONAL' = 'REQUIRED',
    ) => ({ appointmentReference: b.reference, depositSelection: selection });
    const initialize = (
      b: Booking,
      idempotency = key(),
      selection: 'REQUIRED' | 'INCLUDE_OPTIONAL' = 'REQUIRED',
    ) => service.initialize(input(b, selection), idempotency, b.accessToken);
    const appointment = (b: Booking) =>
      service.repository.appointments
        .findOne({ _id: new Types.ObjectId(b.id), businessId: f.businessId })
        .orFail();
    async function successful(
      paymentId: string,
      change: Partial<Extract<Verification, { kind: 'SUCCESS' }>> = {},
    ) {
      const p = await service.repository.payments.findById(paymentId).orFail();
      const result: Verification = {
        kind: 'SUCCESS',
        reference: p.providerReference!,
        transactionId: String(
          BigInt('10000000000000000000') +
            BigInt('0x' + randomBytes(6).toString('hex')),
        ),
        amountKobo: p.amountKobo,
        currency: 'NGN',
        providerMode: 'TEST',
        paidAt: new Date(+p.createdAt + 1000),
        ...change,
      };
      provider.verify.mockResolvedValue(result);
      return p;
    }
    it('initializes immutable NGN deposit once, preserving all indexes and checksums', async () => {
      const b = await book(),
        idempotency = key();
      const [one, two] = await Promise.all([
        initialize(b, idempotency),
        initialize(b, idempotency),
      ]);
      expect(one.paymentId).toBe(two.paymentId);
      expect(provider.initialize).toHaveBeenCalledTimes(1);
      const row = await appointment(b);
      expect(+row.depositExpiresAt!).toBe(
        Math.min(+row.createdAt + 15 * 60000, +row.startAt),
      );
      expect(await service.repository.payments.countDocuments(context())).toBe(
        1,
      );
      const p = await service.repository.payments
        .findById(one.paymentId)
        .orFail();
      expect(p.depositSnapshot).toMatchObject({
        selection: 'REQUIRED',
        requiredKobo: 5000,
        requestedKobo: 5000,
      });
      expect(provider.initialize.mock.calls[0][0]).toMatchObject({
        amountKobo: 5000,
        currency: 'NGN',
        reference: p.providerReference,
      });
    });
    it('rejects competing initialization, altered selection and merchant binding', async () => {
      const b = await book(),
        idempotency = key();
      const results = await Promise.allSettled([
        initialize(b, idempotency),
        initialize(b),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(provider.initialize).toHaveBeenCalledTimes(1);
      const p = await service.repository.payments.findOne(context()).orFail();
      const existingKey =
        results[0].status === 'fulfilled' ? idempotency : null;
      if (existingKey)
        await expect(
          initialize(b, existingKey, 'INCLUDE_OPTIONAL'),
        ).rejects.toMatchObject({ response: { code: 'IDEMPOTENCY_CONFLICT' } });
      const old = cfg.merchantConfigId;
      cfg.merchantConfigId = 'foreign';
      try {
        expect(await service.reconcile(p._id)).toBe('UNKNOWN');
      } finally {
        cfg.merchantConfigId = old;
      }
    });
    it('records distinct duplicate and excess successful attempts as reviewable money', async () => {
      const b = await book();
      const abandoned: string[] = [];
      for (let n = 0; n < 2; n++) {
        const result = await initialize(b);
        abandoned.push(result.paymentId!);
        provider.verify.mockImplementation((reference) =>
          Promise.resolve({ kind: 'FAILED', reference, providerMode: 'TEST' }),
        );
        await service.reconcile(new Types.ObjectId(result.paymentId!));
      }
      const last = await initialize(b);
      await successful(last.paymentId!);
      await service.reconcile(new Types.ObjectId(last.paymentId!));
      await successful(abandoned[0]);
      await service.reconcile(new Types.ObjectId(abandoned[0]));
      expect(
        await service.repository.payments.findById(abandoned[0]),
      ).toMatchObject({
        status: 'SUCCEEDED',
        reconciliationReasonCode: 'DUPLICATE_SUCCESS',
        operationState: 'REQUIRES_REVIEW',
      });
      await successful(abandoned[1]);
      await service.reconcile(new Types.ObjectId(abandoned[1]));
      expect(await appointment(b)).toMatchObject({
        paidKobo: 15000,
        status: 'CONFIRMED',
      });
      expect(
        await service.repository.payments.findById(abandoned[1]),
      ).toMatchObject({
        status: 'SUCCEEDED',
        reconciliationReasonCode: 'OVERPAYMENT',
        operationState: 'REQUIRES_REVIEW',
      });
    });
    it('reconciles legacy nullable selection without inferring consent or promoting', async () => {
      const b = await book(),
        result = await initialize(b),
        p = await successful(result.paymentId!);
      await service.repository.payments.collection.updateOne(
        { _id: p._id, businessId: f.businessId },
        { $unset: { 'depositSnapshot.selection': '' } },
      );
      await service.reconcile(p._id);
      expect(await appointment(b)).toMatchObject({
        paidKobo: 5000,
        status: 'PENDING_PAYMENT',
      });
      expect(await service.repository.payments.findById(p._id)).toMatchObject({
        reconciliationReasonCode: 'LEGACY_INTENT_REVIEW',
        operationState: 'REQUIRES_REVIEW',
      });
    });
    it('requires email without bypassing pending deposit or releasing capacity', async () => {
      const b = await book(false);
      await expect(initialize(b)).rejects.toMatchObject({
        response: { code: 'PAYMENT_EMAIL_REQUIRED' },
      });
      expect((await appointment(b)).status).toBe('PENDING_PAYMENT');
      expect(
        await connection.db!.collection('slotReservations').countDocuments({
          businessId: f.businessId,
          appointmentId: new Types.ObjectId(b.id),
          state: 'BOOKED',
        }),
      ).toBeGreaterThan(0);
      expect(provider.initialize).not.toHaveBeenCalled();
    });
    it('keeps optional deposit confirmation, supports opt in and zero required without I/O', async () => {
      await f.services.updateOne(
        { _id: f.serviceRecords[0]._id },
        { $set: { 'depositPolicy.mode': 'OPTIONAL' } },
      );
      const b = await book();
      expect(b.status).toBe('CONFIRMED');
      expect((await appointment(b)).depositExpiresAt).toBeNull();
      expect(await initialize(b)).toMatchObject({
        paymentId: null,
        amountKobo: 0,
      });
      const result = await initialize(b, key(), 'INCLUDE_OPTIONAL');
      expect(result.amountKobo).toBe(5000);
      await successful(result.paymentId!);
      expect(
        await service.reconcile(new Types.ObjectId(result.paymentId!)),
      ).toBe('SUCCESS');
      expect((await appointment(b)).status).toBe('CONFIRMED');
    });
    it('recovers ambiguous initialization by reference, never repeats the external submission', async () => {
      provider.initialize.mockRejectedValue(new Error('simulated timeout'));
      const b = await book(),
        idempotency = key();
      const first = await initialize(b, idempotency);
      expect(first.operationState).toBe('UNKNOWN');
      await initialize(b, idempotency);
      expect(provider.initialize).toHaveBeenCalledTimes(1);
      await successful(first.paymentId!);
      await service.reconcile(new Types.ObjectId(first.paymentId!));
      expect((await appointment(b)).status).toBe('CONFIRMED');
    });
    it.each(['AUTOMATIC', 'MANUAL'])(
      'promotes verified required deposit respecting %s confirmation',
      async (mode) => {
        await f.businesses.updateOne(
          { _id: f.businessId },
          { $set: { 'bookingSettings.confirmationMode': mode } },
        );
        const b = await book(),
          result = await initialize(b);
        const p = await successful(result.paymentId!);
        await Promise.all([service.reconcile(p._id), service.reconcile(p._id)]);
        await service.reconcile(p._id);
        const a = await appointment(b);
        expect(a).toMatchObject({
          paidKobo: 5000,
          status: mode === 'MANUAL' ? 'PENDING' : 'CONFIRMED',
        });
        expect(
          a.statusHistory.filter((e) => e.eventType === 'PAYMENT_SUCCEEDED'),
        ).toHaveLength(1);
      },
    );
    it.each([
      { reference: 'foreign' },
      { currency: 'USD' },
      { amountKobo: 1 },
      { providerMode: 'LIVE' as const },
      { paidAt: new Date('2000-01-01T00:00:00Z') },
    ])('quarantines mismatched authoritative evidence %j', async (change) => {
      const b = await book(),
        result = await initialize(b),
        p = await successful(result.paymentId!, change);
      expect(await service.reconcile(p._id)).toBe('UNKNOWN');
      expect((await appointment(b)).paidKobo).toBe(0);
      expect(await service.repository.payments.findById(p._id)).toMatchObject({
        operationState: 'REQUIRES_REVIEW',
        reconciliationReasonCode: 'EVIDENCE_MISMATCH',
      });
    });
    it('deduplicates signed durable receipts and verifies independently before financial effects', async () => {
      const b = await book(),
        result = await initialize(b),
        p = await successful(result.paymentId!);
      const raw = Buffer.from(
        JSON.stringify({
          event: 'charge.success',
          data: {
            id: '18446744073709551615',
            reference: p.providerReference,
            domain: 'test',
            status: 'success',
            amount: 5000,
            currency: 'NGN',
            paid_at: clock.toISOString(),
          },
        }),
      );
      const t = Math.floor(+clock / 1000),
        signature = `t=${t},v1=whk_current:${createHmac(
          'sha512',
          cfg.signingSecrets.get('whk_current')!,
        )
          .update(t + '.')
          .update(raw)
          .digest('hex')}`;
      await expect(
        service.webhook(raw, signature.replace('v1=', 'legacy=')),
      ).rejects.toThrow();
      await Promise.all([
        service.webhook(raw, signature),
        service.webhook(raw, signature),
      ]);
      expect(await service.repository.events.countDocuments(context())).toBe(1);
      expect((await appointment(b)).paidKobo).toBe(0);
      await service.processBatch();
      expect((await appointment(b)).paidKobo).toBe(5000);
      expect(await service.repository.events.findOne(context())).toMatchObject({
        status: 'PROCESSED',
      });
    });
    it('preserves uncertain deposits across outages and escalates after bounded retries', async () => {
      const b = await book(),
        result = await initialize(b);
      provider.verify.mockRejectedValue(new Error('simulated outage'));
      clock = new Date(+(await appointment(b)).depositExpiresAt! + 1);
      for (const wait of [1, 5, 15, 30, 1]) {
        await service.expire(new Types.ObjectId(b.id));
        clock = new Date(+clock + wait * 60000);
      }
      const a = await appointment(b);
      expect(a.status).toBe('PENDING_PAYMENT');
      expect(a.depositReconcileAfter).toBeNull();
      expect(
        await service.repository.payments.findById(result.paymentId),
      ).toMatchObject({
        operationState: 'REQUIRES_REVIEW',
        reconciliationReasonCode: 'PROVIDER_UNKNOWN',
      });
      expect(
        await connection
          .db!.collection('slotReservations')
          .countDocuments({ businessId: f.businessId, appointmentId: a._id }),
      ).toBeGreaterThan(0);
    });
    it('expires known unpaid deposits and deletes only appointment owned BOOKED reservations', async () => {
      const b = await book(),
        other = await book(true, 12),
        result = await initialize(b);
      provider.verify.mockImplementation((reference) =>
        Promise.resolve({ kind: 'FAILED', reference, providerMode: 'TEST' }),
      );
      clock = new Date(+(await appointment(b)).depositExpiresAt! + 1);
      await Promise.all([
        service.expire(new Types.ObjectId(b.id)),
        service.expire(new Types.ObjectId(b.id)),
      ]);
      expect((await appointment(b)).status).toBe('CANCELLED');
      expect(
        await connection.db!.collection('slotReservations').countDocuments({
          businessId: f.businessId,
          appointmentId: new Types.ObjectId(b.id),
        }),
      ).toBe(0);
      expect(
        await connection.db!.collection('slotReservations').countDocuments({
          businessId: f.businessId,
          appointmentId: new Types.ObjectId(other.id),
        }),
      ).toBeGreaterThan(0);
      expect(
        await service.repository.payments.findById(result.paymentId),
      ).toMatchObject({ status: 'FAILED' });
    });
    it('records payment arriving after deadline without promotion or resurrection', async () => {
      const b = await book(),
        result = await initialize(b),
        deadline = (await appointment(b)).depositExpiresAt!;
      const p = await successful(result.paymentId!, {
        paidAt: new Date(+deadline + 1),
      });
      clock = new Date(+deadline + 60000);
      await service.reconcile(p._id);
      await service.expire(new Types.ObjectId(b.id));
      expect((await appointment(b)).paidKobo).toBe(5000);
      expect((await appointment(b)).status).toBe('CANCELLED');
      expect(await service.repository.payments.findById(p._id)).toMatchObject({
        reconciliationReasonCode: 'LATE_SUCCESS',
        operationState: 'REQUIRES_REVIEW',
      });
    });
    it('records cancellation race as late financial evidence without resurrecting appointment', async () => {
      const b = await book(),
        result = await initialize(b),
        p = await successful(result.paymentId!);
      const verification = await provider.verify(p.providerReference!);
      let entered!: () => void, release!: () => void;
      const ready = new Promise<void>((resolve) => {
          entered = resolve;
        }),
        gate = new Promise<void>((resolve) => {
          release = resolve;
        });
      provider.verify.mockImplementation(async () => {
        entered();
        await gate;
        return verification;
      });
      const work = service.reconcile(p._id);
      try {
        await ready;
        const management = new AppointmentManagementService(
          connection,
          f.booking,
        );
        const a = await appointment(b);
        await management.status(
          f.actor,
          b.id,
          `"appointment-${a.eventVersion}"`,
          { status: 'CANCELLED', reasonCode: 'CUSTOMER_REQUEST' },
        );
      } finally {
        release();
      }
      await work;
      expect(await appointment(b)).toMatchObject({
        status: 'CANCELLED',
        paidKobo: 5000,
      });
    });
    it('preserves capacity when expiry encounters a verification already in flight', async () => {
      const b = await book(),
        result = await initialize(b),
        p = await successful(result.paymentId!);
      const verification = await provider.verify(p.providerReference!);
      let entered!: () => void, release!: () => void;
      const ready = new Promise<void>((resolve) => {
          entered = resolve;
        }),
        gate = new Promise<void>((resolve) => {
          release = resolve;
        });
      provider.verify.mockImplementation(async () => {
        entered();
        await gate;
        return verification;
      });
      clock = new Date(+(await appointment(b)).depositExpiresAt! + 1);
      const work = service.reconcile(p._id);
      try {
        await ready;
        await service.expire(new Types.ObjectId(b.id));
        expect((await appointment(b)).status).toBe('PENDING_PAYMENT');
      } finally {
        release();
      }
      await work;
      expect((await appointment(b)).status).toBe('CONFIRMED');
    });
    it('rolls back charge, counters and promotion together when the transaction fails', async () => {
      const b = await book(),
        result = await initialize(b),
        p = await successful(result.paymentId!);
      const rollbackRepository = new PaymentRepository(connection);
      const spy = jest
        .spyOn(service.repository, 'commitChargeEvidence')
        .mockImplementation(async (...args) => {
          await rollbackRepository.commitChargeEvidence(...args);
          throw new Error('simulated failure after writes');
        });
      try {
        await expect(service.reconcile(p._id)).rejects.toThrow(
          'simulated failure',
        );
      } finally {
        spy.mockRestore();
      }
      expect(await appointment(b)).toMatchObject({
        paidKobo: 0,
        status: 'PENDING_PAYMENT',
      });
      expect(await service.repository.payments.findById(p._id)).toMatchObject({
        status: 'PENDING',
      });
      clock = new Date(+clock + 61000);
      await service.reconcile(p._id);
      expect((await appointment(b)).paidKobo).toBe(5000);
    });
    it('rejects missing, rotated and cross business guest access', async () => {
      const b = await book();
      await expect(service.initialize(input(b), key())).rejects.toThrow();
      await expect(
        service.status(b.reference, b.accessToken, {
          ...f.customerActor,
          businessId: new Types.ObjectId(),
        }),
      ).rejects.toThrow();
      await service.repository.appointments.collection.updateOne(
        { _id: new Types.ObjectId(b.id), businessId: f.businessId },
        { $inc: { guestAccessVersion: 1 } },
      );
      await expect(
        service.status(b.reference, b.accessToken),
      ).rejects.toThrow();
      expect(provider.initialize).not.toHaveBeenCalled();
    });
    it('keeps legacy appointments without deadlines for explicit resolution', async () => {
      const b = await book();
      await service.repository.appointments.collection.updateOne(
        { _id: new Types.ObjectId(b.id), businessId: f.businessId },
        {
          $set: {
            depositExpiresAt: null,
            depositExpiryPolicySnapshot: null,
            depositReconcileAfter: null,
          },
        },
      );
      clock = new Date(+clock + 3600000);
      await service.expire(new Types.ObjectId(b.id));
      expect((await appointment(b)).status).toBe('PENDING_PAYMENT');
    });
  },
);
