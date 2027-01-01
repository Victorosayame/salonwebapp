import { randomUUID } from 'node:crypto';
import {
  Types,
  type ClientSession,
  type Connection,
  type InferSchemaType,
  type HydratedDocument,
  type Model,
} from 'mongoose';
import { AppointmentSchema } from '../appointments/appointment.schema';
import type { TrustedBusinessContext } from '../core/trusted-business-context';
import { PaymentSchema } from './payment.schema';
import { PaymentProviderEventSchema } from './provider-event.schema';
import { financialAmounts, financialAssert, safeTotal } from './payment.domain';

type Payment = HydratedDocument<InferSchemaType<typeof PaymentSchema>>;
export type PaymentIntent = Pick<
  InferSchemaType<typeof PaymentSchema>,
  | 'appointmentId'
  | 'kind'
  | 'amountKobo'
  | 'method'
  | 'idempotencyKey'
  | 'idempotencyFingerprint'
> &
  Partial<
    Pick<
      InferSchemaType<typeof PaymentSchema>,
      | 'provider'
      | 'merchantConfigId'
      | 'providerMode'
      | 'providerReference'
      | 'refundReference'
      | 'depositSnapshot'
      | 'originalPaymentId'
      | 'recordedByUserId'
      | 'recordedAt'
      | 'reasonCode'
      | 'note'
    >
  >;
export interface MerchantBinding {
  businessId: Types.ObjectId;
  merchantConfigId: string;
  providerMode: 'TEST' | 'LIVE';
}
export interface RefundActor {
  userId: Types.ObjectId;
  membershipId: Types.ObjectId;
  sessionId: Types.ObjectId;
}

/** Internal foundation only: no controller/provider calls. Callers own the outer transaction and lifecycle/outbox integration. */
export class PaymentRepository {
  readonly payments: Model<InferSchemaType<typeof PaymentSchema>>;
  readonly events: Model<InferSchemaType<typeof PaymentProviderEventSchema>>;
  readonly appointments: Model<InferSchemaType<typeof AppointmentSchema>>;
  constructor(private readonly connection: Connection) {
    this.payments = connection.model('Payment', PaymentSchema);
    this.events = connection.model(
      'PaymentProviderEvent',
      PaymentProviderEventSchema,
    );
    this.appointments = connection.model('Appointment', AppointmentSchema);
  }
  private transaction(session: ClientSession) {
    financialAssert(
      session.inTransaction(),
      'A financial transaction is required',
    );
  }
  private merchant(
    context: TrustedBusinessContext,
    intent: PaymentIntent,
    binding?: MerchantBinding,
  ) {
    if (intent.method !== 'PAYSTACK') return;
    financialAssert(
      binding &&
        binding.businessId.equals(context.businessId) &&
        binding.merchantConfigId === intent.merchantConfigId &&
        binding.providerMode === intent.providerMode,
      'Merchant scope mismatch',
    );
  }
  private async insert(
    context: TrustedBusinessContext,
    intent: PaymentIntent,
    session: ClientSession,
    binding?: MerchantBinding,
  ) {
    this.transaction(session);
    this.merchant(context, intent, binding);
    const appointment = await this.appointments
      .findOne({ _id: intent.appointmentId, businessId: context.businessId })
      .session(session);
    financialAssert(appointment, 'Scoped appointment not found');
    const prior = await this.payments
      .findOne({
        businessId: context.businessId,
        idempotencyKey: intent.idempotencyKey,
      })
      .session(session);
    if (prior) {
      financialAssert(
        prior.idempotencyFingerprint === intent.idempotencyFingerprint &&
          prior.appointmentId.equals(intent.appointmentId) &&
          prior.kind === intent.kind &&
          prior.amountKobo === intent.amountKobo &&
          prior.method === intent.method &&
          String(prior.originalPaymentId) ===
            String(intent.originalPaymentId ?? null) &&
          prior.merchantConfigId === (intent.merchantConfigId ?? null) &&
          prior.providerMode === (intent.providerMode ?? null),
        'IDEMPOTENCY_CONFLICT',
      );
      return { payment: prior, replay: true };
    }
    if (intent.method === 'PAYSTACK' && intent.kind !== 'REFUND') {
      const optional = appointment.services.reduce(
        (sum, line) =>
          line.depositPolicy.mode === 'OPTIONAL'
            ? safeTotal(sum, line.depositPolicy.amountKobo)
            : sum,
        0,
      );
      const net = appointment.paidKobo - appointment.refundedKobo;
      const requiredAmount = Math.min(
        Math.max(0, appointment.depositRequiredKobo - net),
        Math.max(0, appointment.subtotalKobo - net),
      );
      const optionalAmount = Math.min(
        Math.max(0, safeTotal(appointment.depositRequiredKobo, optional) - net),
        Math.max(0, appointment.subtotalKobo - net),
      );
      financialAssert(
        intent.depositSnapshot?.requiredKobo ===
          appointment.depositRequiredKobo &&
          intent.depositSnapshot?.optionalKobo === optional &&
          (intent.amountKobo === requiredAmount ||
            intent.amountKobo === optionalAmount),
        'Deposit snapshot mismatch',
      );
    }
    if (intent.originalPaymentId) {
      const original = await this.payments
        .findOne({
          _id: intent.originalPaymentId,
          businessId: context.businessId,
          appointmentId: intent.appointmentId,
          status: 'SUCCEEDED',
          kind: { $ne: 'REFUND' },
        })
        .session(session);
      financialAssert(
        original &&
          original.method === intent.method &&
          original.merchantConfigId === (intent.merchantConfigId ?? null) &&
          original.providerMode === (intent.providerMode ?? null),
        'Invalid original payment relationship',
      );
    }
    const payment = new this.payments({
      ...intent,
      businessId: context.businessId,
      activeDepositAttempt:
        intent.method === 'PAYSTACK' && intent.kind === 'DEPOSIT',
      statusHistory: [
        {
          eventId: randomUUID(),
          version: 1,
          status: 'PENDING',
          operationState: 'READY',
          at: new Date(),
          actorType: intent.recordedByUserId ? 'USER' : 'SYSTEM',
          actorId: intent.recordedByUserId ?? null,
        },
      ],
    });
    await payment.save({ session });
    return { payment, replay: false };
  }
  createIntent(
    context: TrustedBusinessContext,
    intent: PaymentIntent,
    session: ClientSession,
    binding?: MerchantBinding,
  ) {
    financialAssert(
      intent.kind !== 'REFUND',
      'Refunds require a reserved original charge',
    );
    return this.insert(context, intent, session, binding);
  }
  find(
    context: TrustedBusinessContext,
    id: Types.ObjectId,
    session: ClientSession,
  ) {
    return this.payments
      .findOne({ _id: id, businessId: context.businessId })
      .session(session);
  }
  async markOperation(
    context: TrustedBusinessContext,
    id: Types.ObjectId,
    operationState: Payment['operationState'],
    session: ClientSession,
  ) {
    this.transaction(session);
    const payment = await this.find(context, id, session);
    financialAssert(
      payment && payment.status === 'PENDING',
      'Pending scoped payment required',
    );
    this.append(payment, payment.status, operationState, new Date());
    await payment.save({ session });
    return payment;
  }
  append(
    payment: Payment,
    status: Payment['status'],
    operationState: Payment['operationState'],
    at: Date,
    eventId = randomUUID(),
  ) {
    payment.status = status;
    payment.operationState = operationState;
    payment.eventVersion++;
    payment.statusHistory.push({
      eventId,
      version: payment.eventVersion,
      status,
      operationState,
      at,
      actorType: 'SYSTEM',
      actorId: null,
      reasonCode: payment.reconciliationReasonCode,
    });
    return eventId;
  }
  private async appointmentCounter(
    context: TrustedBusinessContext,
    payment: Payment,
    session: ClientSession,
    refund: boolean,
    eventId: string,
    at: Date,
    promote = false,
  ) {
    const appointment = await this.appointments
      .findOne({ businessId: context.businessId, _id: payment.appointmentId })
      .session(session);
    financialAssert(appointment, 'Scoped appointment not found');
    const version = appointment.paymentVersion;
    if (refund)
      appointment.refundedKobo = safeTotal(
        appointment.refundedKobo,
        payment.amountKobo,
      );
    else
      appointment.paidKobo = safeTotal(
        appointment.paidKobo,
        payment.amountKobo,
      );
    const totals = financialAmounts(
      appointment.paidKobo,
      appointment.refundedKobo,
    );
    if (
      !refund &&
      !appointment.depositSatisfiedAt &&
      appointment.depositRequiredKobo > 0 &&
      totals.netRetainedKobo >= appointment.depositRequiredKobo &&
      !['CANCELLED', 'NO_SHOW'].includes(appointment.status) &&
      payment.reconciliationReasonCode !== 'LATE_SUCCESS'
    ) {
      appointment.depositSatisfiedAt = at;
      appointment.depositSatisfiedEventId = eventId;
    }
    appointment.paymentVersion++;
    if (
      promote &&
      appointment.status === 'PENDING_PAYMENT' &&
      totals.netRetainedKobo >= appointment.depositRequiredKobo
    ) {
      appointment.status =
        appointment.confirmationModeSnapshot === 'MANUAL'
          ? 'PENDING'
          : 'CONFIRMED';
      appointment.depositReconcileAfter = null;
    }
    appointment.eventVersion++;
    appointment.statusHistory.push({
      eventId,
      version: appointment.eventVersion,
      status: appointment.status,
      at,
      actorType: 'SYSTEM',
      actorId: null,
      reasonCode: payment.reconciliationReasonCode,
      eventType: refund ? 'REFUND_SUCCEEDED' : 'PAYMENT_SUCCEEDED',
      paymentId: payment._id,
      completionParticipants: null,
    });
    // save uses the lifecycle schema and an explicit payment-version predicate.
    appointment.$where = {
      paymentVersion: version,
      eventVersion: appointment.eventVersion - 1,
    };
    await appointment.save({ session });
  }
  async commitChargeEvidence(
    context: TrustedBusinessContext,
    id: Types.ObjectId,
    evidence: {
      verifiedAt: Date;
      providerPaidAt?: Date;
      providerTransactionId?: string;
      allowDepositPromotion?: boolean;
      reconciliationReasonCode?: string;
    },
    session: ClientSession,
  ) {
    this.transaction(session);
    const payment = await this.find(context, id, session);
    financialAssert(
      payment && payment.kind !== 'REFUND',
      'Scoped charge not found',
    );
    if (payment.status === 'SUCCEEDED') return payment;
    const appointment = await this.appointments
      .findOne({ _id: payment.appointmentId, businessId: context.businessId })
      .session(session);
    financialAssert(appointment, 'Scoped appointment not found');
    if (payment.method !== 'PAYSTACK') {
      financialAssert(
        payment.amountKobo <=
          Math.max(
            0,
            appointment.subtotalKobo -
              (appointment.paidKobo - appointment.refundedKobo),
          ),
        'PAYMENT_BALANCE_CONFLICT',
      );
    }
    payment.verifiedAt = evidence.verifiedAt;
    payment.providerPaidAt = evidence.providerPaidAt ?? null;
    payment.providerTransactionId = evidence.providerTransactionId ?? null;
    payment.activeDepositAttempt = false;
    payment.reconciliationReasonCode =
      evidence.reconciliationReasonCode ?? null;
    if (['CANCELLED', 'NO_SHOW'].includes(appointment.status))
      payment.reconciliationReasonCode = 'LATE_SUCCESS';
    else if (
      payment.reconciliationReasonCode !== 'LATE_SUCCESS' &&
      safeTotal(appointment.paidKobo, payment.amountKobo) -
        appointment.refundedKobo >
        appointment.subtotalKobo
    )
      payment.reconciliationReasonCode = 'OVERPAYMENT';
    const eventId = this.append(
      payment,
      'SUCCEEDED',
      payment.reconciliationReasonCode ? 'REQUIRES_REVIEW' : 'COMPLETE',
      evidence.verifiedAt,
    );
    await payment.save({ session });
    await this.appointmentCounter(
      context,
      payment,
      session,
      false,
      eventId,
      evidence.verifiedAt,
      evidence.allowDepositPromotion,
    );
    return payment;
  }
  private async owner(
    context: TrustedBusinessContext,
    actor: RefundActor,
    session: ClientSession,
  ) {
    const db = this.connection.db!;
    const now = new Date(),
      recent = new Date(+now - 10 * 60_000);
    const business = await db
      .collection('businesses')
      .updateOne(
        { _id: context.businessId, status: 'ACTIVE' },
        { $inc: { catalogueWriteVersion: 1 } },
        { session },
      );
    const user = await db.collection('users').updateOne(
      {
        _id: actor.userId,
        status: 'ACTIVE',
        emailVerifiedAt: { $type: 'date' },
      },
      { $inc: { __v: 1 } },
      { session },
    );
    const member = await db.collection('memberships').updateOne(
      {
        _id: actor.membershipId,
        businessId: context.businessId,
        userId: actor.userId,
        status: 'ACTIVE',
        roles: 'OWNER',
      },
      { $inc: { __v: 1 } },
      { session },
    );
    const proof = await db.collection('authSessions').updateOne(
      {
        _id: actor.sessionId,
        businessId: context.businessId,
        membershipId: actor.membershipId,
        userId: actor.userId,
        revokedAt: null,
        reauthenticatedAt: { $gt: recent, $lte: now },
        mfaVerifiedAt: { $gt: recent, $lte: now },
        idleExpiresAt: { $gt: now },
        absoluteExpiresAt: { $gt: now },
      },
      { $inc: { __v: 1 } },
      { session },
    );
    financialAssert(
      business.matchedCount &&
        user.matchedCount &&
        member.matchedCount &&
        proof.matchedCount,
      'Current owner and recent reauthentication required',
    );
  }
  async reserveRefund(
    context: TrustedBusinessContext,
    intent: PaymentIntent,
    actor: RefundActor,
    session: ClientSession,
    binding?: MerchantBinding,
  ) {
    this.transaction(session);
    await this.owner(context, actor, session); // Before replay, never trust historical authority.
    financialAssert(
      intent.kind === 'REFUND' && intent.recordedByUserId?.equals(actor.userId),
      'Refund actor mismatch',
    );
    const result = await this.insert(context, intent, session, binding);
    if (result.replay) return result;
    const original = await this.find(
      context,
      intent.originalPaymentId!,
      session,
    );
    financialAssert(original, 'Original payment not found');
    financialAmounts(
      original.amountKobo,
      original.refundedKobo,
      safeTotal(original.refundReservedKobo, intent.amountKobo),
    );
    original.refundReservedKobo = safeTotal(
      original.refundReservedKobo,
      intent.amountKobo,
    );
    original.refundVersion++;
    this.append(original, original.status, original.operationState, new Date());
    await original.save({ session });
    const appointment = await this.appointments
      .findOne({ businessId: context.businessId, _id: intent.appointmentId })
      .session(session);
    financialAssert(appointment, 'Scoped appointment not found');
    const paymentVersion = appointment.paymentVersion;
    appointment.paymentVersion++;
    appointment.$where = { paymentVersion };
    await appointment.save({ session });
    return result;
  }
  async settleRefund(
    context: TrustedBusinessContext,
    id: Types.ObjectId,
    outcome: {
      status: 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';
      verifiedAt: Date;
      providerRefundId?: string;
      failureCode?: string;
    },
    session: ClientSession,
  ) {
    this.transaction(session);
    const refund = await this.find(context, id, session);
    financialAssert(
      refund && refund.kind === 'REFUND',
      'Scoped refund not found',
    );
    if (refund.status === 'SUCCEEDED' || refund.status === 'FAILED') {
      financialAssert(
        refund.status === outcome.status,
        'Refund outcome conflict',
      );
      return refund;
    }
    if (outcome.status === 'UNKNOWN') {
      this.append(refund, 'PENDING', 'UNKNOWN', outcome.verifiedAt);
      await refund.save({ session });
      return refund; // Reservation deliberately retained.
    }
    const original = await this.find(
      context,
      refund.originalPaymentId!,
      session,
    );
    financialAssert(
      original &&
        original.status === 'SUCCEEDED' &&
        original.refundReservedKobo >= refund.amountKobo,
      'Refund reservation missing',
    );
    original.refundReservedKobo -= refund.amountKobo;
    original.refundVersion++;
    if (outcome.status === 'SUCCEEDED')
      original.refundedKobo = safeTotal(
        original.refundedKobo,
        refund.amountKobo,
      );
    this.append(
      original,
      original.status,
      original.operationState,
      outcome.verifiedAt,
    );
    await original.save({ session });
    refund.verifiedAt = outcome.verifiedAt;
    refund.providerRefundId = outcome.providerRefundId ?? null;
    refund.failureCode = outcome.failureCode ?? null;
    const eventId = this.append(
      refund,
      outcome.status,
      'COMPLETE',
      outcome.verifiedAt,
    );
    await refund.save({ session });
    if (outcome.status === 'SUCCEEDED')
      await this.appointmentCounter(
        context,
        refund,
        session,
        true,
        eventId,
        outcome.verifiedAt,
      );
    return refund;
  }
  async admitEvent(
    context: TrustedBusinessContext,
    binding: MerchantBinding,
    input: InferSchemaType<typeof PaymentProviderEventSchema>,
    session: ClientSession,
  ) {
    this.transaction(session);
    financialAssert(
      binding.businessId.equals(context.businessId) &&
        input.businessId.equals(context.businessId) &&
        input.merchantConfigId === binding.merchantConfigId &&
        input.providerMode === binding.providerMode,
      'Event merchant scope mismatch',
    );
    if (input.paymentId) {
      const payment = await this.find(context, input.paymentId, session);
      financialAssert(
        payment &&
          payment.merchantConfigId === binding.merchantConfigId &&
          payment.providerMode === binding.providerMode,
        'Event payment relationship mismatch',
      );
    }
    const prior = await this.events
      .findOne({
        businessId: context.businessId,
        merchantConfigId: binding.merchantConfigId,
        providerMode: binding.providerMode,
        dedupKey: input.dedupKey,
      })
      .session(session);
    if (prior) return prior;
    return (await this.events.create([input], { session }))[0];
  }
}
