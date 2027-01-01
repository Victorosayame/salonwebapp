import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ConfigService } from '@nestjs/config';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  Types,
  type ClientSession,
  type Connection,
  type HydratedDocument,
  type InferSchemaType,
  type Model,
} from 'mongoose';
import type { AuthenticatedContext } from '../auth/auth.types';
import { authError } from '../auth/auth.errors';
import {
  verifyBookingProof,
  type BookingKeyring,
} from '../appointments/booking.crypto';
import { AppointmentSchema } from '../appointments/appointment.schema';
import { ReservationSchema } from '../appointments/reservation.schema';
import { deriveTiming } from '../appointments/appointment.domain';
import { runTransactionWithRetry } from '../core/transaction';
import { deployDatabaseIndexes } from '../database/migrations';
import {
  BusinessStatus,
  UserStatus,
  MembershipStatus,
  MembershipRole,
} from '../core/core.enums';
import type { Business } from '../businesses/business.schema';
import type { Membership } from '../memberships/membership.schema';
import type { User } from '../users/user.schema';
import type { StaffProfile } from '../staff/staff-profile.schema';
import type { StaffSchedule } from '../scheduling/staff-schedule.schema';
import {
  businessLocalDate,
  effectiveWorkingWindows,
  serviceFitsWindow,
} from '../scheduling/working-time';
import { PaymentSchema } from './payment.schema';
import { PaymentRepository } from './payment.repository';
import { PaymentProvider } from './payment.provider';
import type { PaymentConfig } from './payment.config';
import { digest, financialRequestKey, safeTotal } from './payment.domain';
import {
  parseProviderJson,
  record,
  verifyPaystackSignature,
} from './paystack.provider';

type Payment = HydratedDocument<InferSchemaType<typeof PaymentSchema>>;
type Appointment = HydratedDocument<InferSchemaType<typeof AppointmentSchema>>;
const fail = (code: string, status = 409) =>
  authError(status, code, 'The payment request could not be completed.');
const waits = [1, 5, 15, 30];
export interface InitializeDeposit {
  appointmentReference: string;
  depositSelection: 'REQUIRED' | 'INCLUDE_OPTIONAL';
}
@Injectable()
export class PaymentsService implements OnModuleInit {
  readonly repository: PaymentRepository;
  private readonly reservations: Model<
    InferSchemaType<typeof ReservationSchema>
  >;
  private readonly logger = new Logger(PaymentsService.name);
  private readonly owner = randomUUID();
  now() {
    return new Date();
  }
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: ConfigService,
    private readonly provider: PaymentProvider,
  ) {
    this.repository = new PaymentRepository(connection);
    this.reservations = connection.model('SlotReservation', ReservationSchema);
  }
  configuration(): PaymentConfig {
    const value = this.config.get<PaymentConfig | null>('PAYMENT_CONFIG');
    if (!value || !this.config.get<BookingKeyring | null>('BOOKING_KEYRING'))
      throw fail('PAYMENTS_NOT_CONFIGURED', 503);
    return value;
  }
  async onModuleInit() {
    if (!this.config.get('PAYMENT_CONFIG')) return;
    await deployDatabaseIndexes(
      this.connection.db!,
      'verify',
      'payments-startup',
    );
  }
  private tx<T>(work: (session: ClientSession) => Promise<T>) {
    return runTransactionWithRetry(this.connection, work, { timeoutMS: 15000 });
  }
  private async fence(session: ClientSession, active = false) {
    const cfg = this.configuration();
    const result = await this.connection
      .db!.collection<Business>('businesses')
      .updateOne(
        {
          _id: cfg.businessId,
          ...(active ? { status: BusinessStatus.Active } : {}),
        },
        { $inc: { catalogueWriteVersion: 1 } },
        { session },
      );
    if (!result.matchedCount) throw fail('PAYMENT_NOT_FOUND', 404);
  }
  private async access(
    reference: string,
    token?: string,
    actor?: AuthenticatedContext,
    session?: ClientSession,
  ) {
    const cfg = this.configuration();
    const business = await this.connection
      .db!.collection<Business>('businesses')
      .findOne(
        {
          _id: cfg.businessId,
          slug: this.config.get<string>('DEFAULT_BUSINESS_SLUG'),
          status: BusinessStatus.Active,
        },
        { session },
      );
    if (!business || (actor && !actor.businessId.equals(cfg.businessId)))
      throw fail('PAYMENT_NOT_FOUND', 404);
    const ring = this.config.getOrThrow<BookingKeyring>('BOOKING_KEYRING');
    const proof = token
      ? verifyBookingProof(token, 'APPOINTMENT', ring, this.now())
      : null;
    if (!proof && !actor) throw fail('INVALID_APPOINTMENT_TOKEN', 401);
    const row = await this.repository.appointments
      .findOne({ businessId: cfg.businessId, reference })
      .session(session ?? null);
    if (
      !row ||
      (proof
        ? proof.businessId !== String(cfg.businessId) ||
          proof.subject !== String(row._id) ||
          proof.version !== row.guestAccessVersion ||
          proof.expiry !== row.guestAccessExpiresAt?.getTime() ||
          Boolean(row.customerUserId)
        : !row.customerUserId?.equals(actor!.userId))
    )
      throw fail('PAYMENT_NOT_FOUND', 404);
    if (!proof && actor) {
      const db = this.connection.db!;
      const user = await db.collection<User>('users').findOne(
        {
          _id: actor.userId,
          status: UserStatus.Active,
          emailVerifiedAt: { $type: 'date' },
        },
        { session },
      );
      const member = await db.collection<Membership>('memberships').findOne(
        {
          _id: actor.membershipId,
          businessId: cfg.businessId,
          userId: actor.userId,
          status: MembershipStatus.Active,
          roles: MembershipRole.Customer,
        },
        { session },
      );
      if (!user || !member) throw fail('PAYMENT_NOT_FOUND', 404);
      if (session) {
        await db
          .collection<User>('users')
          .updateOne(
            { _id: user._id, status: UserStatus.Active },
            { $inc: { __v: 1 } },
            { session },
          );
        await db.collection<Membership>('memberships').updateOne(
          {
            _id: member._id,
            businessId: cfg.businessId,
            status: MembershipStatus.Active,
          },
          { $inc: { __v: 1 } },
          { session },
        );
      }
    }
    return {
      row,
      scope: proof
        ? String(row._id) + ':' + proof.version
        : String(actor!.userId),
    };
  }
  private view(payment: Payment | null, appointment: Appointment) {
    return {
      paymentId: payment ? String(payment._id) : null,
      status: payment?.status ?? null,
      operationState: payment?.operationState ?? null,
      amountKobo: payment?.amountKobo ?? 0,
      currency: 'NGN',
      checkoutUrl:
        payment?.status === 'PENDING' &&
        payment.operationState === 'AWAITING_PROVIDER'
          ? payment.checkoutUrl
          : null,
      depositExpiresAt: appointment.depositExpiresAt?.toISOString() ?? null,
    };
  }
  private clearLease(payment: Payment) {
    payment.leaseOwner = null;
    payment.leaseClaimId = null;
    payment.leaseExpiresAt = null;
  }
  async initialize(
    input: InitializeDeposit,
    rawKey: string | undefined,
    token?: string,
    actor?: AuthenticatedContext,
  ) {
    const cfg = this.configuration();
    if (!this.provider.enabled) throw fail('PAYMENT_PROVIDER_DISABLED', 503);
    const prepared = await this.tx(async (session) => {
      await this.fence(session, true);
      const { row, scope } = await this.access(
        input.appointmentReference,
        token,
        actor,
        session,
      );
      let key: string;
      try {
        key = financialRequestKey(
          rawKey ?? '',
          String(cfg.businessId),
          scope,
          'INITIALIZE_DEPOSIT',
        );
      } catch {
        throw fail('INVALID_IDEMPOTENCY_KEY', 400);
      }
      const prior = await this.repository.payments
        .findOne({ businessId: cfg.businessId, idempotencyKey: key })
        .select('+checkoutUrl')
        .session(session);
      if (prior) {
        if (
          !prior.appointmentId.equals(row._id) ||
          prior.depositSnapshot?.selection !== input.depositSelection ||
          prior.merchantConfigId !== cfg.merchantConfigId ||
          prior.providerMode !== cfg.providerMode
        )
          throw fail('IDEMPOTENCY_CONFLICT');
        return { payment: prior, appointment: row, call: false, claim: null };
      }
      if (
        !['PENDING_PAYMENT', 'PENDING', 'CONFIRMED'].includes(row.status) ||
        +row.startAt <= +this.now() ||
        (row.depositExpiresAt && +row.depositExpiresAt <= +this.now())
      )
        throw fail('PAYMENT_DEADLINE_PASSED');
      const optional = row.services.reduce(
        (sum, line) =>
          line.depositPolicy.mode === 'OPTIONAL'
            ? safeTotal(sum, line.depositPolicy.amountKobo)
            : sum,
        0,
      );
      const target =
        input.depositSelection === 'INCLUDE_OPTIONAL'
          ? safeTotal(row.depositRequiredKobo, optional)
          : row.depositRequiredKobo;
      const net = row.paidKobo - row.refundedKobo;
      const amount = Math.min(
        Math.max(0, target - net),
        Math.max(0, row.subtotalKobo - net),
      );
      if (!amount)
        return { payment: null, appointment: row, call: false, claim: null };
      if (!row.customerSnapshot.email)
        throw fail('PAYMENT_EMAIL_REQUIRED', 422);
      if (
        await this.repository.payments
          .exists({
            businessId: cfg.businessId,
            appointmentId: row._id,
            activeDepositAttempt: true,
          })
          .session(session)
      )
        throw fail('PAYMENT_ATTEMPT_ACTIVE');
      const terms = digest([
        row.services.map((line) => [
          String(line.serviceId),
          line.priceKobo,
          line.depositPolicy,
        ]),
        row.subtotalKobo,
        input.depositSelection,
      ]);
      const result = await this.repository.createIntent(
        { businessId: cfg.businessId },
        {
          appointmentId: row._id,
          kind: 'DEPOSIT',
          method: 'PAYSTACK',
          provider: 'PAYSTACK',
          merchantConfigId: cfg.merchantConfigId,
          providerMode: cfg.providerMode,
          amountKobo: amount,
          providerReference: randomBytes(24).toString('hex'),
          idempotencyKey: key,
          idempotencyFingerprint: digest([
            String(row._id),
            input.depositSelection,
            amount,
            terms,
            cfg.merchantConfigId,
            cfg.providerMode,
          ]),
          depositSnapshot: {
            selection: input.depositSelection,
            requiredKobo: row.depositRequiredKobo,
            optionalKobo: optional,
            requestedKobo: amount,
            termsFingerprint: terms,
          },
        },
        session,
        cfg,
      );
      const payment = result.payment,
        claim = randomUUID();
      payment.leaseOwner = this.owner;
      payment.leaseClaimId = claim;
      payment.leaseExpiresAt = new Date(+this.now() + 60000);
      payment.attemptCount = 1;
      this.repository.append(payment, 'PENDING', 'SUBMITTING', this.now());
      await payment.save({ session });
      const version = row.paymentVersion;
      row.paymentVersion++;
      row.$where = { paymentVersion: version };
      await row.save({ session });
      return { payment, appointment: row, call: true, claim };
    });
    if (!prepared.payment || !prepared.call)
      return this.view(prepared.payment, prepared.appointment);
    const result = await this.provider
      .initialize({
        reference: prepared.payment.providerReference!,
        email: prepared.appointment.customerSnapshot.email!,
        amountKobo: prepared.payment.amountKobo,
        currency: 'NGN',
      })
      .catch(() => ({ kind: 'UNKNOWN' as const }));
    return this.tx(async (session) => {
      await this.fence(session);
      const payment = await this.repository.find(
        { businessId: cfg.businessId },
        prepared.payment._id,
        session,
      );
      if (
        !payment ||
        payment.leaseClaimId !== prepared.claim ||
        !payment.leaseExpiresAt ||
        +payment.leaseExpiresAt <= +this.now()
      )
        return this.view(payment, prepared.appointment);
      this.clearLease(payment);
      payment.attemptCount = 0;
      if (result.kind === 'READY') {
        payment.checkoutUrl = result.checkoutUrl;
        this.repository.append(
          payment,
          'PENDING',
          'AWAITING_PROVIDER',
          this.now(),
        );
        payment.nextAttemptAt = new Date(+this.now() + 60000);
      } else if (result.kind === 'FAILED') {
        payment.failureCode = result.code;
        payment.activeDepositAttempt = false;
        this.repository.append(payment, 'FAILED', 'COMPLETE', this.now());
      } else {
        this.repository.append(payment, 'PENDING', 'UNKNOWN', this.now());
        payment.nextAttemptAt = new Date(+this.now() + 60000);
      }
      await payment.save({ session });
      return this.view(payment, prepared.appointment);
    });
  }
  async status(
    reference: string,
    token?: string,
    actor?: AuthenticatedContext,
  ) {
    const { row } = await this.access(reference, token, actor);
    const payments = await this.repository.payments
      .find({ businessId: row.businessId, appointmentId: row._id })
      .sort({ createdAt: -1, _id: -1 })
      .limit(50);
    const payment = payments[0];
    return {
      status: payment?.status ?? null,
      operationState: payment?.operationState ?? null,
      paidKobo: row.paidKobo,
      refundedKobo: row.refundedKobo,
      balanceKobo: Math.max(
        0,
        row.subtotalKobo - row.paidKobo + row.refundedKobo,
      ),
      depositSatisfied:
        row.paidKobo - row.refundedKobo >= row.depositRequiredKobo,
      requiresReview: payments.some(
        (p) => p.operationState === 'REQUIRES_REVIEW',
      ),
      appointmentStatus: row.status,
    };
  }
  async webhook(raw: Buffer, signature?: string) {
    const cfg = this.configuration();
    if (
      !verifyPaystackSignature(raw, signature, cfg.signingSecrets, this.now())
    )
      throw fail('INVALID_PAYMENT_SIGNATURE', 401);
    let event: Record<string, unknown>, data: Record<string, unknown>;
    try {
      event = record(parseProviderJson(raw.toString('utf8')));
      data = record(event.data);
    } catch {
      throw fail('INVALID_PAYMENT_EVENT', 400);
    }
    const charge = event.event === 'charge.success';
    const reference =
      typeof data.reference === 'string' && data.reference.length <= 128
        ? data.reference
        : null;
    const id =
      typeof data.id === 'string' && /^\d{1,20}$/.test(data.id)
        ? data.id
        : null;
    const amount =
      typeof data.amount === 'number' &&
      Number.isSafeInteger(data.amount) &&
      data.amount >= 0
        ? data.amount
        : null;
    const currency =
      typeof data.currency === 'string' && data.currency.length <= 8
        ? data.currency
        : null;
    const providerMode =
      data.domain === 'test' ? 'TEST' : data.domain === 'live' ? 'LIVE' : null;
    if (
      charge &&
      (!reference ||
        !id ||
        amount === null ||
        providerMode !== cfg.providerMode)
    )
      throw fail('PAYMENT_EVENT_SCOPE_MISMATCH', 400);
    const paidAt =
      typeof data.paid_at === 'string' ? new Date(data.paid_at) : null;
    const occurredAt = paidAt && Number.isFinite(+paidAt) ? paidAt : null;
    const dedup = digest([
      cfg.merchantConfigId,
      cfg.providerMode,
      event.event,
      reference,
      id,
      amount,
      currency,
      data.status,
    ]);
    await this.tx(async (session) => {
      const prior = await this.repository.events
        .findOne({
          businessId: cfg.businessId,
          merchantConfigId: cfg.merchantConfigId,
          providerMode: cfg.providerMode,
          dedupKey: dedup,
        })
        .session(session);
      if (prior) return;
      const payment = reference
        ? await this.repository.payments
            .findOne({
              businessId: cfg.businessId,
              merchantConfigId: cfg.merchantConfigId,
              providerMode: cfg.providerMode,
              providerReference: reference,
            })
            .session(session)
        : null;
      await this.repository.events.create(
        [
          {
            businessId: cfg.businessId,
            provider: 'PAYSTACK',
            merchantConfigId: cfg.merchantConfigId,
            providerMode: cfg.providerMode,
            dedupKey: dedup,
            providerEventId: null,
            eventType: charge ? 'charge.success' : 'IGNORED',
            providerReference: reference,
            providerObjectId: id,
            paymentId: payment?._id ?? null,
            evidence: {
              amountKobo: amount,
              currency,
              providerStatus: charge ? 'success' : null,
              occurredAt,
            },
            receivedAt: this.now(),
            status: charge && payment ? 'PENDING' : 'QUARANTINED',
            lastErrorCode: charge
              ? payment
                ? null
                : 'UNKNOWN_REFERENCE'
              : 'EVENT_DEFERRED',
            nextAttemptAt: this.now(),
          },
        ],
        { session },
      );
    }).catch(async (error: unknown) => {
      if (!(
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 11000
      ))
        throw error;
      if (
        !(await this.repository.events.exists({
          businessId: cfg.businessId,
          merchantConfigId: cfg.merchantConfigId,
          providerMode: cfg.providerMode,
          dedupKey: dedup,
        }))
      )
        throw error;
    });
  }
  private async eligible(row: Appointment, session: ClientSession) {
    if (+row.startAt <= +this.now()) return false;
    const db = this.connection.db!,
      businessId = row.businessId;
    const business = await db
      .collection<Business>('businesses')
      .findOne({ _id: businessId, status: BusinessStatus.Active }, { session });
    const member = await db.collection<Membership>('memberships').findOne(
      {
        businessId,
        staffProfileId: row.staffProfileId,
        status: MembershipStatus.Active,
        roles: MembershipRole.Staff,
      },
      { session },
    );
    if (!business || !member) return false;
    const user = await db.collection<User>('users').updateOne(
      {
        _id: member.userId,
        status: UserStatus.Active,
        emailVerifiedAt: { $type: 'date' },
        passwordHash: { $type: 'string' },
      },
      { $inc: { __v: 1 } },
      { session },
    );
    if (!user.matchedCount) return false;
    const membership = await db.collection<Membership>('memberships').updateOne(
      {
        _id: member._id,
        businessId,
        status: MembershipStatus.Active,
        roles: MembershipRole.Staff,
      },
      { $inc: { __v: 1 } },
      { session },
    );
    if (!membership.matchedCount) return false;
    const schedule = await db
      .collection<StaffSchedule>('staffSchedules')
      .findOne(
        {
          businessId,
          staffProfileId: row.staffProfileId,
          timezone: business.timezone,
        },
        { session },
      );
    if (!schedule) return false;
    const scheduleWrite = await db
      .collection<StaffSchedule>('staffSchedules')
      .updateOne(
        { _id: schedule._id, businessId, version: schedule.version },
        { $inc: { reservationFence: 1 } },
        { session },
      );
    if (!scheduleWrite.matchedCount) return false;
    const profile = await db
      .collection<StaffProfile>('staffProfiles')
      .findOne(
        { _id: row.staffProfileId, businessId, status: 'ACTIVE' },
        { session },
      );
    if (
      !profile ||
      row.services.some(
        (line) =>
          !profile.serviceAssignments.some(
            (a) => a.isActive && a.serviceId.equals(line.serviceId),
          ),
      )
    )
      return false;
    const active = await db.collection('services').countDocuments(
      {
        businessId,
        _id: { $in: row.services.map((line) => line.serviceId) },
        isActive: true,
        categoryId: {
          $in: business.serviceCategories
            .filter((c) => c.isActive)
            .map((c) => c._id),
        },
      },
      { session },
    );
    if (active !== row.services.length) return false;
    const date = businessLocalDate(row.startAt, row.timezone),
      parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: row.timezone,
        hourCycle: 'h23',
        hour: '2-digit',
        minute: '2-digit',
      }).formatToParts(row.startAt);
    const minute =
      Number(parts.find((p) => p.type === 'hour')!.value) * 60 +
      Number(parts.find((p) => p.type === 'minute')!.value);
    if (
      !serviceFitsWindow(
        effectiveWorkingWindows(business, schedule, date),
        date,
        row.timezone,
        minute,
        (+row.endAt - +row.startAt) / 60000,
        row.services[0].bufferBeforeMinutes,
        row.services.at(-1)!.bufferAfterMinutes,
      )
    )
      return false;
    const slots = await this.reservations
      .find({
        businessId,
        appointmentId: row._id,
        staffProfileId: row.staffProfileId,
        state: 'BOOKED',
        expiresAt: null,
      })
      .session(session)
      .lean();
    const timing = deriveTiming(row.startAt, row.services);
    return (
      slots.length === timing.slots.length &&
      timing.slots.every((s) => slots.some((r) => +r.slotStartAt === +s))
    );
  }
  async reconcile(
    id: Types.ObjectId,
  ): Promise<'SUCCESS' | 'NEGATIVE' | 'UNKNOWN'> {
    const cfg = this.configuration();
    if (!this.provider.enabled) return 'UNKNOWN';
    const claim = randomUUID(),
      now = this.now();
    const payment = await this.connection
      .db!.collection<
        InferSchemaType<typeof PaymentSchema> & { _id: Types.ObjectId }
      >('payments')
      .findOneAndUpdate(
        {
          _id: id,
          businessId: cfg.businessId,
          merchantConfigId: cfg.merchantConfigId,
          providerMode: cfg.providerMode,
          method: 'PAYSTACK',
          kind: 'DEPOSIT',
          status: { $ne: 'SUCCEEDED' },
          $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lte: now } }],
        },
        {
          $set: {
            leaseOwner: this.owner,
            leaseClaimId: claim,
            leaseExpiresAt: new Date(+now + 60000),
          },
          $inc: { attemptCount: 1 },
        },
        { returnDocument: 'after' },
      );
    if (!payment) {
      const prior = await this.repository.payments.findOne({
        _id: id,
        businessId: cfg.businessId,
        merchantConfigId: cfg.merchantConfigId,
        providerMode: cfg.providerMode,
      });
      return prior?.status === 'SUCCEEDED' ? 'SUCCESS' : 'UNKNOWN';
    }
    const verified = payment.providerReference
      ? await this.provider
          .verify(payment.providerReference)
          .catch(() => ({ kind: 'UNKNOWN' as const }))
      : { kind: 'UNKNOWN' as const };
    return this.tx(async (session) => {
      await this.fence(session);
      const p = await this.repository.find(
        { businessId: cfg.businessId },
        id,
        session,
      );
      if (
        !p ||
        p.leaseClaimId !== claim ||
        !p.leaseExpiresAt ||
        +p.leaseExpiresAt <= +this.now()
      )
        return 'UNKNOWN';
      const a = await this.repository.appointments
        .findOne({ _id: p.appointmentId, businessId: cfg.businessId })
        .session(session);
      if (!a) throw fail('PAYMENT_NOT_FOUND', 404);
      const common =
        verified.kind !== 'UNKNOWN' &&
        verified.reference === p.providerReference &&
        verified.providerMode === cfg.providerMode;
      const mismatch =
        verified.kind !== 'UNKNOWN' &&
        (!common ||
          (verified.kind === 'SUCCESS' &&
            (verified.amountKobo !== p.amountKobo ||
              verified.currency !== 'NGN' ||
              !Number.isFinite(+verified.paidAt) ||
              +verified.paidAt > +this.now() + 300000 ||
              +verified.paidAt < +p.createdAt - 300000)));
      this.clearLease(p);
      if (mismatch || verified.kind === 'REVERSED') {
        p.reconciliationReasonCode = mismatch
          ? 'EVIDENCE_MISMATCH'
          : 'REVERSAL_REVIEW';
        p.nextAttemptAt = null;
        this.repository.append(p, p.status, 'REQUIRES_REVIEW', this.now());
        await p.save({ session });
        return 'UNKNOWN';
      }
      if (verified.kind === 'SUCCESS') {
        const outcome = verified;
        const reused = await this.repository.payments
          .exists({
            _id: { $ne: p._id },
            businessId: cfg.businessId,
            merchantConfigId: cfg.merchantConfigId,
            providerMode: cfg.providerMode,
            providerTransactionId: outcome.transactionId,
            kind: { $ne: 'REFUND' },
          })
          .session(session);
        if (reused) {
          p.reconciliationReasonCode = 'TRANSACTION_ID_REUSED';
          p.nextAttemptAt = null;
          this.repository.append(p, p.status, 'REQUIRES_REVIEW', this.now());
          await p.save({ session });
          return 'UNKNOWN';
        }
        const late =
          ['CANCELLED', 'NO_SHOW'].includes(a.status) ||
          Boolean(a.depositExpiresAt && +outcome.paidAt >= +a.depositExpiresAt);
        const selection = p.depositSnapshot?.selection;
        const target =
          selection === 'INCLUDE_OPTIONAL'
            ? safeTotal(
                p.depositSnapshot!.requiredKobo,
                p.depositSnapshot!.optionalKobo,
              )
            : (p.depositSnapshot?.requiredKobo ?? a.depositRequiredKobo);
        let reason = late
          ? 'LATE_SUCCESS'
          : !selection
            ? 'LEGACY_INTENT_REVIEW'
            : a.paidKobo - a.refundedKobo >= target
              ? 'DUPLICATE_SUCCESS'
              : null;
        const promote =
          !late &&
          Boolean(selection) &&
          a.status === 'PENDING_PAYMENT' &&
          (await this.eligible(a, session));
        if (!reason && a.status === 'PENDING_PAYMENT' && !promote)
          reason = 'APPOINTMENT_REVIEW_REQUIRED';
        p.nextAttemptAt = null;
        await p.save({ session });
        await this.repository.commitChargeEvidence(
          { businessId: cfg.businessId },
          id,
          {
            verifiedAt: this.now(),
            providerPaidAt: outcome.paidAt,
            providerTransactionId: outcome.transactionId,
            allowDepositPromotion: promote,
            reconciliationReasonCode: reason ?? undefined,
          },
          session,
        );
        return 'SUCCESS';
      }
      if (verified.kind === 'FAILED') {
        p.activeDepositAttempt = false;
        p.failureCode = 'PROVIDER_FAILED';
        p.nextAttemptAt = null;
        if (p.status === 'PENDING')
          this.repository.append(p, 'FAILED', 'COMPLETE', this.now());
        await p.save({ session });
        return 'NEGATIVE';
      }
      const wait = waits[p.attemptCount - 1];
      p.nextAttemptAt = wait ? new Date(+this.now() + wait * 60000) : null;
      if (p.status === 'PENDING')
        this.repository.append(
          p,
          'PENDING',
          wait
            ? verified.kind === 'UNKNOWN'
              ? 'UNKNOWN'
              : 'AWAITING_PROVIDER'
            : 'REQUIRES_REVIEW',
          this.now(),
        );
      if (!wait) p.reconciliationReasonCode = 'PROVIDER_UNKNOWN';
      await p.save({ session });
      return verified.kind === 'UNKNOWN' ? 'UNKNOWN' : 'NEGATIVE';
    });
  }
  async expire(id: Types.ObjectId) {
    const cfg = this.configuration(),
      now = this.now(),
      claim = randomUUID();
    const row = await this.repository.appointments.collection.findOneAndUpdate(
      {
        _id: id,
        businessId: cfg.businessId,
        status: 'PENDING_PAYMENT',
        depositExpiresAt: { $type: 'date', $lte: now },
        $or: [
          { depositLeaseExpiresAt: null },
          { depositLeaseExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          depositLeaseOwner: this.owner,
          depositLeaseClaimId: claim,
          depositLeaseExpiresAt: new Date(+now + 60000),
        },
      },
      { returnDocument: 'after' },
    );
    if (!row) return;
    const started = performance.now();
    const attempts = await this.repository.payments
      .find({
        businessId: cfg.businessId,
        appointmentId: id,
        method: 'PAYSTACK',
        kind: 'DEPOSIT',
      })
      .limit(11);
    let uncertain = attempts.length > 10;
    for (const p of attempts.slice(0, 10)) {
      if (performance.now() - started >= 30000) {
        uncertain = true;
        break;
      }
      if (p.status !== 'SUCCEEDED')
        uncertain = (await this.reconcile(p._id)) === 'UNKNOWN' || uncertain;
    }
    await this.tx(async (session) => {
      await this.fence(session);
      const current = await this.repository.appointments
        .findOne({
          _id: id,
          businessId: cfg.businessId,
          depositLeaseClaimId: claim,
          depositLeaseExpiresAt: { $gt: this.now() },
        })
        .session(session);
      if (!current) return;
      current.depositLeaseOwner = null;
      current.depositLeaseClaimId = null;
      current.depositLeaseExpiresAt = null;
      if (current.status !== 'PENDING_PAYMENT') {
        await current.save({ session });
        return;
      }
      if (current.paymentVersion !== row.paymentVersion) {
        current.depositReconcileAfter = new Date(+this.now() + 60000);
        await current.save({ session });
        return;
      }
      if (
        current.paidKobo - current.refundedKobo >=
          current.depositRequiredKobo &&
        current.depositSatisfiedAt
      ) {
        current.depositReconcileAfter = null;
        await current.save({ session });
        return;
      }
      if (uncertain) {
        const latest = await this.repository.payments
          .find({
            businessId: cfg.businessId,
            appointmentId: id,
            method: 'PAYSTACK',
          })
          .session(session);
        const count = Math.max(1, ...latest.map((p) => p.attemptCount));
        const wait = attempts.length > 10 ? undefined : waits[count - 1];
        current.depositReconcileAfter = wait
          ? new Date(+this.now() + wait * 60000)
          : null;
        if (!wait) this.logger.warn({ event: 'DEPOSIT_REQUIRES_REVIEW' });
        await current.save({ session });
        return;
      }
      current.status = 'CANCELLED';
      current.cancelledAt = this.now();
      current.cancellationReasonCode = 'DEPOSIT_NOT_RECEIVED';
      current.eventVersion++;
      current.statusHistory.push({
        eventId: randomUUID(),
        version: current.eventVersion,
        status: 'CANCELLED',
        eventType: 'DEPOSIT_EXPIRED',
        at: this.now(),
        actorType: 'SYSTEM',
        reasonCode: 'DEPOSIT_NOT_RECEIVED',
      });
      current.depositReconcileAfter = null;
      const version = current.paymentVersion;
      current.paymentVersion++;
      current.$where = {
        paymentVersion: version,
        eventVersion: current.eventVersion - 1,
      };
      await current.save({ session });
      await this.reservations.deleteMany(
        { businessId: cfg.businessId, appointmentId: id, state: 'BOOKED' },
        { session },
      );
    });
  }
  async processBatch() {
    const cfg = this.configuration();
    if (!this.provider.enabled) return;
    for (let n = 0; n < 20; n++) {
      const claim = randomUUID(),
        now = this.now();
      const receipt = await this.repository.events.findOneAndUpdate(
        {
          businessId: cfg.businessId,
          merchantConfigId: cfg.merchantConfigId,
          providerMode: cfg.providerMode,
          status: 'PENDING',
          nextAttemptAt: { $lte: now },
          $or: [{ leaseExpiresAt: null }, { leaseExpiresAt: { $lte: now } }],
        },
        {
          $set: {
            leaseOwner: this.owner,
            leaseClaimId: claim,
            leaseExpiresAt: new Date(+now + 60000),
          },
          $inc: { attemptCount: 1 },
        },
        { returnDocument: 'after' },
      );
      if (!receipt) break;
      const result = receipt.paymentId
        ? await this.reconcile(receipt.paymentId)
        : 'UNKNOWN';
      const retry = result === 'UNKNOWN' && receipt.attemptCount <= 4;
      await this.repository.events.updateOne(
        {
          _id: receipt._id,
          businessId: cfg.businessId,
          status: 'PENDING',
          leaseClaimId: claim,
          leaseExpiresAt: { $gt: this.now() },
        },
        {
          $set: {
            status: retry
              ? 'PENDING'
              : result === 'UNKNOWN'
                ? 'QUARANTINED'
                : 'PROCESSED',
            nextAttemptAt: retry
              ? new Date(+this.now() + waits[receipt.attemptCount - 1] * 60000)
              : null,
            leaseOwner: null,
            leaseClaimId: null,
            leaseExpiresAt: null,
            lastErrorCode: result === 'UNKNOWN' ? 'VERIFICATION_PENDING' : null,
          },
        },
      );
    }
    const due = await this.repository.payments
      .find({
        businessId: cfg.businessId,
        merchantConfigId: cfg.merchantConfigId,
        providerMode: cfg.providerMode,
        status: 'PENDING',
        operationState: { $ne: 'REQUIRES_REVIEW' },
        $or: [
          { nextAttemptAt: { $type: 'date', $lte: this.now() } },
          { leaseExpiresAt: { $type: 'date', $lte: this.now() } },
        ],
      })
      .limit(20);
    for (const p of due) await this.reconcile(p._id);
    const expired = await this.repository.appointments
      .find({
        businessId: cfg.businessId,
        status: 'PENDING_PAYMENT',
        depositExpiresAt: { $type: 'date', $lte: this.now() },
        depositReconcileAfter: { $type: 'date', $lte: this.now() },
      })
      .limit(20);
    for (const a of expired) await this.expire(a._id);
  }
}
