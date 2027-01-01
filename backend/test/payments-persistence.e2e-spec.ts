import { randomBytes } from 'node:crypto';
import mongoose, { Types, type Connection, type ClientSession } from 'mongoose';
import {
  PaymentRepository,
  type PaymentIntent,
  type RefundActor,
} from '../src/payments/payment.repository';
import { financialAmounts } from '../src/payments/payment.domain';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { runTransactionWithRetry } from '../src/core/transaction';
import { AuthSessionSchema } from '../src/auth/auth.schemas';
import { fixture } from './appointment-fixture';
import { bookingFixture } from './booking-fixture';
import { paymentIntent } from './payment-fixture';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Dedicated retaining credentials required');
(uri ? describe : describe.skip)(
  'SPEC 0007 retaining payment foundation',
  () => {
    let connection: Connection,
      repository: PaymentRepository,
      f: Awaited<ReturnType<typeof bookingFixture>>,
      owner: RefundActor;
    let originalLedger: mongoose.mongo.Document[],
      ledger: mongoose.mongo.Document[];
    const foreign = new Types.ObjectId();
    const context = () => ({ businessId: f.businessId });
    const binding = () => ({
      businessId: f.businessId,
      merchantConfigId: 'fixture-merchant',
      providerMode: 'TEST' as const,
    });
    const tx = <T>(work: (s: ClientSession) => Promise<T>) =>
      runTransactionWithRetry(connection, work, { timeoutMS: 15000 });
    const evidence = () => ({
      verifiedAt: new Date(),
      providerPaidAt: new Date(Date.now() - 60000),
      providerTransactionId: String(
        BigInt('10000000000000000000') +
          BigInt('0x' + randomBytes(6).toString('hex')),
      ),
    });
    async function appointment() {
      const value = fixture(f.businessId);
      Reflect.deleteProperty(value, 'slots');
      const data = {
        ...value,
        staffProfileId: f.staffIds[0],
        status: 'PENDING_PAYMENT' as const,
        depositRequiredKobo: 5000,
        depositPolicySnapshot: {
          mode: 'REQUIRED' as const,
          requiredKobo: 5000,
        },
        depositExpiresAt: new Date('2027-01-05T08:15Z'),
        depositExpiryPolicySnapshot: { minutes: 15, version: 1 },
        depositReconcileAfter: new Date('2027-01-05T08:15Z'),
        services: value.services.map((line, i) =>
          i
            ? line
            : {
                ...line,
                depositPolicy: {
                  mode: 'REQUIRED' as const,
                  source: 'SERVICE' as const,
                  amountType: 'FIXED' as const,
                  amountValue: 5000,
                  amountKobo: 5000,
                },
              },
        ),
        statusHistory: [
          { ...value.statusHistory[0], status: 'PENDING_PAYMENT' as const },
        ],
      };
      return repository.appointments.create(data);
    }
    async function charge() {
      const a = await appointment();
      const input = paymentIntent(f.businessId, a._id);
      const { payment } = await tx((s) =>
        repository.createIntent(context(), input, s, binding()),
      );
      return { appointment: a, input, payment };
    }
    const refundIntent = (
      p: Awaited<ReturnType<typeof charge>>['payment'],
      amountKobo: number,
    ): PaymentIntent =>
      paymentIntent(f.businessId, p.appointmentId, {
        kind: 'REFUND',
        originalPaymentId: p._id,
        amountKobo,
        providerReference: null,
        refundReference: randomBytes(16).toString('hex'),
        depositSnapshot: null,
        recordedByUserId: owner.userId,
        reasonCode: 'CUSTOMER_REQUEST',
      });
    const pending = (intent: PaymentIntent) => ({
      ...intent,
      businessId: f.businessId,
      statusHistory: [
        {
          eventId: randomBytes(16).toString('hex'),
          version: 1,
          status: 'PENDING',
          operationState: 'READY',
          at: new Date(),
          actorType: 'SYSTEM',
        },
      ],
    });
    beforeAll(async () => {
      if (
        !uri ||
        uri === process.env.MONGODB_URI ||
        process.env.AUTH_PERSISTENCE_TEST_DATABASE !== 'salon_test_002' ||
        new mongoose.mongo.MongoClient(uri).options.dbName !== 'salon_test_002'
      )
        throw new Error('Only dedicated salon_test_002 is authorized');
      connection = mongoose.createConnection(uri, {
        autoCreate: false,
        autoIndex: false,
        serverSelectionTimeoutMS: 10000,
        socketTimeoutMS: 20000,
      });
      await connection.asPromise();
      if (connection.db?.databaseName !== 'salon_test_002')
        throw new Error('Wrong connected database');
      originalLedger = await connection.db
        .collection('databaseMigrations')
        .find()
        .sort({ migrationId: 1 })
        .toArray();
      expect(originalLedger.length === 6 || originalLedger.length === 7).toBe(
        true,
      );
      expect(
        await deployDatabaseIndexes(
          connection.db,
          'verify',
          'payment-old-preflight',
          'appointment-baseline',
        ),
      ).toEqual({ created: 0, verified: 57 });
      const applied = await deployDatabaseIndexes(
        connection.db,
        'create',
        'payment-phase-1',
      );
      expect(applied.verified).toBe(69);
      expect(applied.created).toBe(originalLedger.length === 6 ? 12 : 0);
      ledger = await connection.db
        .collection('databaseMigrations')
        .find()
        .sort({ migrationId: 1 })
        .toArray();
      expect(ledger).toHaveLength(7);
      expect(ledger.slice(0, 6)).toEqual(originalLedger.slice(0, 6));
      expect(
        await deployDatabaseIndexes(connection.db, 'create', 'payment-replay'),
      ).toEqual({ created: 0, verified: 69 });
      repository = new PaymentRepository(connection);
      f = await bookingFixture(connection);
      const now = new Date();
      const authSession = await connection
        .model('AuthSession', AuthSessionSchema)
        .create({
          selector: randomBytes(16).toString('base64url'),
          verifierHash: randomBytes(32),
          businessId: f.businessId,
          membershipId: f.actor.membershipId,
          userId: f.actor.userId,
          membershipHistoryEventId: null,
          authenticationMethods: ['PASSWORD', 'TOTP'],
          mfaVerifiedAt: now,
          reauthenticatedAt: now,
          lastSeenAt: now,
          idleExpiresAt: new Date(+now + 3600000),
          absoluteExpiresAt: new Date(+now + 3600000),
        });
      owner = {
        userId: f.actor.userId,
        membershipId: f.actor.membershipId,
        sessionId: authSession._id,
      };
    });
    beforeEach(async () => {
      if (!owner || !f) return;
      // Each case starts with the valid recent proof its refund assertions require.
      const now = new Date();
      await connection.db!.collection('authSessions').updateOne(
        {
          _id: owner.sessionId,
          businessId: f.businessId,
          userId: owner.userId,
        },
        { $set: { reauthenticatedAt: now, mfaVerifiedAt: now } },
      );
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
            'authSessions',
            'memberships',
            'staffSchedules',
            'staffProfiles',
            'services',
          ])
            await connection
              .db!.collection(name)
              .deleteMany({ businessId: f.businessId });
          await connection
            .db!.collection('users')
            .deleteMany({ _id: { $in: f.allUserIds } });
          await connection
            .db!.collection('businesses')
            .deleteOne({ _id: f.businessId });
        }
        if (ledger) {
          expect(
            await deployDatabaseIndexes(
              connection.db!,
              'verify',
              'payment-postflight',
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
        await connection.close();
      }
    });
    it('isolates appointment and merchant relationships before persistence', async () => {
      const a = await appointment(),
        input = paymentIntent(f.businessId, a._id);
      await expect(
        tx((s) =>
          repository.createIntent({ businessId: foreign }, input, s, {
            ...binding(),
            businessId: foreign,
          }),
        ),
      ).rejects.toThrow('Scoped appointment');
      await expect(
        tx((s) =>
          repository.createIntent(context(), input, s, {
            ...binding(),
            providerMode: 'LIVE',
          }),
        ),
      ).rejects.toThrow('Merchant scope');
      await expect(
        tx((s) =>
          repository.createIntent(
            context(),
            { ...input, amountKobo: 1 },
            s,
            binding(),
          ),
        ),
      ).rejects.toThrow('snapshot');
      expect(
        await repository.payments.countDocuments({ appointmentId: a._id }),
      ).toBe(0);
    });
    it('replays identical intent and rejects a conflicting request key', async () => {
      const c = await charge();
      expect(
        (
          await tx((s) =>
            repository.createIntent(context(), c.input, s, binding()),
          )
        ).replay,
      ).toBe(true);
      await expect(
        tx((s) =>
          repository.createIntent(
            context(),
            { ...c.input, amountKobo: 4000 },
            s,
            binding(),
          ),
        ),
      ).rejects.toThrow('IDEMPOTENCY_CONFLICT');
    });
    it('enforces provider reference uniqueness and preserves immutable amount/reference', async () => {
      const c = await charge(),
        a = await appointment();
      await expect(
        repository.payments.create(
          pending(
            paymentIntent(f.businessId, a._id, {
              providerReference: c.payment.providerReference,
            }),
          ),
        ),
      ).rejects.toMatchObject({ code: 11000 });
      const saved = await repository.payments.findById(c.payment._id);
      saved!.amountKobo = 9000;
      saved!.providerReference = 'changed';
      await expect(saved!.save()).rejects.toThrow('immutable');
      const persisted = await repository.payments.findById(c.payment._id);
      expect(persisted!.amountKobo).toBe(5000);
      expect(persisted!.providerReference).toBe(c.payment.providerReference);
    });
    it('prevents two simultaneous active deposit attempts', async () => {
      const a = await appointment();
      const results = await Promise.allSettled(
        [1, 2].map(() =>
          tx((s) =>
            repository.createIntent(
              context(),
              paymentIntent(f.businessId, a._id),
              s,
              binding(),
            ),
          ),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(
        await repository.payments.countDocuments({
          businessId: f.businessId,
          appointmentId: a._id,
          activeDepositAttempt: true,
        }),
      ).toBe(1);
    });
    it('records provider time separately and prevents duplicate transaction credit', async () => {
      const c = await charge(),
        d = await charge(),
        e = evidence();
      await tx((s) =>
        repository.commitChargeEvidence(context(), c.payment._id, e, s),
      );
      await expect(
        tx((s) =>
          repository.commitChargeEvidence(context(), d.payment._id, e, s),
        ),
      ).rejects.toMatchObject({ code: 11000 });
      const a = await repository.appointments.findById(c.appointment._id),
        b = await repository.appointments.findById(d.appointment._id);
      expect(a!.paidKobo).toBe(5000);
      expect(b!.paidKobo).toBe(0);
      const p = await repository.payments.findById(c.payment._id);
      expect(p!.providerPaidAt).toEqual(e.providerPaidAt);
      expect(p!.verifiedAt).toEqual(e.verifiedAt);
      await tx((s) =>
        repository.commitChargeEvidence(context(), c.payment._id, e, s),
      );
      expect((await repository.appointments.findById(a!._id))!.paidKobo).toBe(
        5000,
      );
    });
    it('allows only one concurrent offline charge to consume the remaining balance', async () => {
      const a = await appointment();
      const inputs = [1, 2].map(() =>
        paymentIntent(f.businessId, a._id, {
          kind: 'FULL',
          amountKobo: 20000,
          method: 'CASH',
          provider: null,
          merchantConfigId: null,
          providerMode: null,
          providerReference: null,
          depositSnapshot: null,
          recordedByUserId: owner.userId,
          recordedAt: new Date(),
        }),
      );
      const rows: Awaited<
        ReturnType<PaymentRepository['createIntent']>
      >['payment'][] = [];
      for (const input of inputs)
        rows.push(
          (await tx((s) => repository.createIntent(context(), input, s)))
            .payment,
        );
      const results = await Promise.allSettled(
        rows.map((p) =>
          tx((s) =>
            repository.commitChargeEvidence(
              context(),
              p._id,
              { verifiedAt: new Date() },
              s,
            ),
          ),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await repository.appointments.findById(a._id))!.paidKobo).toBe(
        20000,
      );
      expect(
        await repository.payments.countDocuments({
          businessId: f.businessId,
          appointmentId: a._id,
          status: 'SUCCEEDED',
        }),
      ).toBe(1);
    });
    it('deduplicates provider receipts and rejects foreign binding', async () => {
      const c = await charge();
      const event = new repository.events({
        ...binding(),
        businessId: f.businessId,
        provider: 'PAYSTACK',
        dedupKey: 'd'.repeat(64),
        eventType: 'charge.success',
        paymentId: c.payment._id,
        receivedAt: new Date(),
        evidence: { amountKobo: 5000, currency: 'NGN' },
      }).toObject();
      const first = await tx((s) =>
        repository.admitEvent(context(), binding(), event, s),
      );
      expect(
        (await tx((s) => repository.admitEvent(context(), binding(), event, s)))
          ._id,
      ).toEqual(first._id);
      await expect(
        tx((s) =>
          repository.admitEvent(
            context(),
            { ...binding(), providerMode: 'LIVE' },
            event,
            s,
          ),
        ),
      ).rejects.toThrow('merchant scope');
      await expect(
        repository.events.create({ ...event, _id: new Types.ObjectId() }),
      ).rejects.toMatchObject({ code: 11000 });
    });
    it('requires a transaction and rolls back evidence, counters and lifecycle history', async () => {
      const c = await charge(),
        before = await repository.appointments
          .findById(c.appointment._id)
          .lean();
      await expect(
        tx(async (s) => {
          await repository.commitChargeEvidence(
            context(),
            c.payment._id,
            evidence(),
            s,
          );
          throw new Error('injected rollback');
        }),
      ).rejects.toThrow('injected rollback');
      expect(
        await repository.appointments.findById(c.appointment._id).lean(),
      ).toEqual(before);
      expect((await repository.payments.findById(c.payment._id))!.status).toBe(
        'PENDING',
      );
      const s = await connection.startSession();
      try {
        await expect(
          repository.commitChargeEvidence(
            context(),
            c.payment._id,
            evidence(),
            s,
          ),
        ).rejects.toThrow('transaction');
      } finally {
        await s.endSession();
      }
    });
    it('never resurrects a cancelled appointment when late success is recorded', async () => {
      const c = await charge();
      const a = await repository.appointments.findById(c.appointment._id);
      a!.status = 'CANCELLED';
      a!.cancelledAt = new Date();
      a!.cancellationReasonCode = 'DEPOSIT_NOT_RECEIVED';
      a!.eventVersion++;
      a!.statusHistory.push({
        eventId: 'cancelled',
        version: a!.eventVersion,
        status: 'CANCELLED',
        at: new Date(),
        actorType: 'SYSTEM',
      });
      await a!.save();
      await tx((s) =>
        repository.commitChargeEvidence(
          context(),
          c.payment._id,
          evidence(),
          s,
        ),
      );
      expect((await repository.appointments.findById(a!._id))!.status).toBe(
        'CANCELLED',
      );
      expect(
        (await repository.payments.findById(c.payment._id))!
          .reconciliationReasonCode,
      ).toBe('LATE_SUCCESS');
      expect(
        (await repository.appointments.findById(a!._id))!.depositSatisfiedAt,
      ).toBeNull();
    });
    it('rejects refund of unverified or unrelated charges', async () => {
      const c = await charge();
      await expect(
        tx((s) =>
          repository.reserveRefund(
            context(),
            refundIntent(c.payment, 1000),
            owner,
            s,
            binding(),
          ),
        ),
      ).rejects.toThrow('original payment');
      await tx((s) =>
        repository.commitChargeEvidence(
          context(),
          c.payment._id,
          evidence(),
          s,
        ),
      );
      const other = await appointment();
      await expect(
        tx((s) =>
          repository.reserveRefund(
            context(),
            { ...refundIntent(c.payment, 1000), appointmentId: other._id },
            owner,
            s,
            binding(),
          ),
        ),
      ).rejects.toThrow('original payment');
    });
    it('limits concurrent reservations and retains unknown refund reservations', async () => {
      const c = await charge();
      await tx((s) =>
        repository.commitChargeEvidence(
          context(),
          c.payment._id,
          evidence(),
          s,
        ),
      );
      const outcomes = await Promise.allSettled(
        [1, 2].map(() =>
          tx((s) =>
            repository.reserveRefund(
              context(),
              refundIntent(c.payment, 3000),
              owner,
              s,
              binding(),
            ),
          ),
        ),
      );
      expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const reserved = outcomes.find(
        (r) => r.status === 'fulfilled',
      ) as PromiseFulfilledResult<
        Awaited<ReturnType<typeof repository.reserveRefund>>
      >;
      const id = reserved.value.payment._id;
      await tx((s) => repository.markOperation(context(), id, 'SUBMITTING', s));
      await tx((s) =>
        repository.settleRefund(
          context(),
          id,
          { status: 'UNKNOWN', verifiedAt: new Date() },
          s,
        ),
      );
      expect(
        (await repository.payments.findById(c.payment._id))!.refundReservedKobo,
      ).toBe(3000);
      await expect(
        tx((s) =>
          repository.reserveRefund(
            context(),
            refundIntent(c.payment, 2001),
            owner,
            s,
            binding(),
          ),
        ),
      ).rejects.toThrow('Refund exceeds');
    });
    it('settles partial/full refunds once, preserves gross money and historical satisfaction', async () => {
      const c = await charge();
      await tx((s) =>
        repository.commitChargeEvidence(
          context(),
          c.payment._id,
          evidence(),
          s,
        ),
      );
      const before = await repository.appointments.findById(c.appointment._id);
      const staff = await f.members.findOne({
        businessId: f.businessId,
        staffProfileId: f.staffIds[0],
      });
      before!.status = 'COMPLETED';
      before!.eventVersion++;
      before!.statusHistory.push({
        eventId: 'completed',
        version: before!.eventVersion,
        status: 'COMPLETED',
        eventType: 'STATUS_CHANGED',
        at: new Date(),
        actorType: 'USER',
        actorId: owner.userId,
        completionParticipants: {
          staffProfileId: f.staffIds[0],
          staffUserId: f.userIds[0],
          staffMembershipId: staff!._id,
        },
      });
      await before!.save();
      for (const amount of [2000, 3000]) {
        const { payment } = await tx((s) =>
          repository.reserveRefund(
            context(),
            refundIntent(c.payment, amount),
            owner,
            s,
            binding(),
          ),
        );
        const result = {
          status: 'SUCCEEDED' as const,
          verifiedAt: new Date(),
          providerRefundId: String(amount),
        };
        await tx((s) =>
          repository.settleRefund(context(), payment._id, result, s),
        );
        await tx((s) =>
          repository.settleRefund(context(), payment._id, result, s),
        );
      }
      const original = await repository.payments.findById(c.payment._id),
        a = await repository.appointments.findById(c.appointment._id);
      expect(
        financialAmounts(
          original!.amountKobo,
          original!.refundedKobo,
          original!.refundReservedKobo,
        ),
      ).toMatchObject({ netRetainedKobo: 0, availableRefundKobo: 0 });
      expect(original!.status).toBe('SUCCEEDED');
      expect(a!.paidKobo).toBe(5000);
      expect(a!.refundedKobo).toBe(5000);
      expect(a!.depositSatisfiedAt).toEqual(before!.depositSatisfiedAt);
      expect(a!.depositSatisfiedEventId).toBe(before!.depositSatisfiedEventId);
      expect(a!.status).toBe('COMPLETED');
      expect(
        a!.statusHistory.filter((e) => e.completionParticipants),
      ).toHaveLength(1);
    });
    it('rolls back refund settlement, original reservations and appointment totals together', async () => {
      const c = await charge();
      await tx((s) =>
        repository.commitChargeEvidence(
          context(),
          c.payment._id,
          evidence(),
          s,
        ),
      );
      const { payment } = await tx((s) =>
        repository.reserveRefund(
          context(),
          refundIntent(c.payment, 1000),
          owner,
          s,
          binding(),
        ),
      );
      await expect(
        tx(async (s) => {
          await repository.settleRefund(
            context(),
            payment._id,
            {
              status: 'SUCCEEDED',
              providerRefundId: '999999',
              verifiedAt: new Date(),
            },
            s,
          );
          throw new Error('settlement rollback');
        }),
      ).rejects.toThrow('settlement rollback');
      const original = await repository.payments.findById(c.payment._id);
      expect(original!.refundReservedKobo).toBe(1000);
      expect(original!.refundedKobo).toBe(0);
      expect((await repository.payments.findById(payment._id))!.status).toBe(
        'PENDING',
      );
      expect(
        (await repository.appointments.findById(c.appointment._id))!
          .refundedKobo,
      ).toBe(0);
    });
    it('rolls back refund reservation and rejects replay after owner authority loss', async () => {
      const c = await charge();
      await tx((s) =>
        repository.commitChargeEvidence(
          context(),
          c.payment._id,
          evidence(),
          s,
        ),
      );
      const input = refundIntent(c.payment, 1000);
      await expect(
        tx(async (s) => {
          await repository.reserveRefund(context(), input, owner, s, binding());
          throw new Error('refund rollback');
        }),
      ).rejects.toThrow('refund rollback');
      expect(
        (await repository.payments.findById(c.payment._id))!.refundReservedKobo,
      ).toBe(0);
      await tx((s) =>
        repository.reserveRefund(context(), input, owner, s, binding()),
      );
      await connection
        .db!.collection('memberships')
        .updateOne(
          { _id: owner.membershipId, businessId: f.businessId },
          { $set: { roles: ['MANAGER'] } },
        );
      try {
        await expect(
          tx((s) =>
            repository.reserveRefund(context(), input, owner, s, binding()),
          ),
        ).rejects.toThrow('Current owner');
      } finally {
        await connection
          .db!.collection('memberships')
          .updateOne(
            { _id: owner.membershipId, businessId: f.businessId },
            { $set: { roles: ['OWNER'] } },
          );
      }
    });
    it('releases reservations only after definitive failure and requires fresh server proof', async () => {
      const c = await charge();
      await tx((s) =>
        repository.commitChargeEvidence(
          context(),
          c.payment._id,
          evidence(),
          s,
        ),
      );
      const { payment } = await tx((s) =>
        repository.reserveRefund(
          context(),
          refundIntent(c.payment, 1000),
          owner,
          s,
          binding(),
        ),
      );
      await tx((s) =>
        repository.settleRefund(
          context(),
          payment._id,
          {
            status: 'FAILED',
            failureCode: 'PROVIDER_REJECTED',
            verifiedAt: new Date(),
          },
          s,
        ),
      );
      expect(
        (await repository.payments.findById(c.payment._id))!.refundReservedKobo,
      ).toBe(0);
      await connection
        .db!.collection('authSessions')
        .updateOne(
          { _id: owner.sessionId },
          { $set: { reauthenticatedAt: new Date(Date.now() - 600001) } },
        );
      try {
        await expect(
          tx((s) =>
            repository.reserveRefund(
              context(),
              refundIntent(c.payment, 1000),
              owner,
              s,
              binding(),
            ),
          ),
        ).rejects.toThrow('recent reauthentication');
      } finally {
        await connection
          .db!.collection('authSessions')
          .updateOne(
            { _id: owner.sessionId },
            { $set: { reauthenticatedAt: new Date() } },
          );
      }
    });
    it('persists deadlines without changing booked slot expiry or enabling operational expiry', async () => {
      const a = await appointment(),
        current = await repository.appointments.findById(a._id);
      expect(current!.depositExpiresAt).toEqual(new Date('2027-01-05T08:15Z'));
      expect(current!.depositExpiryPolicySnapshot?.minutes).toBe(15);
      expect(current!.status).toBe('PENDING_PAYMENT');
      expect(current!.paidKobo).toBe(0);
    });
  },
);
