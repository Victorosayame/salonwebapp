import { Schema } from 'mongoose';
import {
  assertFinancialTransition,
  assertOperationTransition,
  financialAmounts,
  kobo,
  operationStates,
  paymentKinds,
  paymentStatuses,
  positiveKobo,
  type PaymentStatus,
  type OperationState,
} from './payment.domain';

const id = { type: Schema.Types.ObjectId, required: true, immutable: true };
const nullableId = {
  type: Schema.Types.ObjectId,
  default: null,
  immutable: true,
};
const count = { type: Number, default: 0, validate: kobo, required: true };
const date = { type: Date, default: null };
const text = { type: String, default: null, maxlength: 128 };
const immutableText = { ...text, immutable: true };
const hash = {
  type: String,
  required: true,
  match: /^[a-f0-9]{64}$/,
  immutable: true,
};
const history = new Schema(
  {
    eventId: { type: String, required: true, maxlength: 64 },
    version: { type: Number, required: true, min: 1, validate: kobo },
    status: { type: String, enum: paymentStatuses, required: true },
    operationState: { type: String, enum: operationStates, required: true },
    at: { type: Date, required: true },
    actorType: { type: String, enum: ['USER', 'SYSTEM'], required: true },
    actorId: { type: Schema.Types.ObjectId, default: null },
    reasonCode: text,
  },
  { _id: false, strict: 'throw' },
);

export const PaymentSchema = new Schema(
  {
    businessId: id,
    appointmentId: id,
    kind: { type: String, enum: paymentKinds, required: true, immutable: true },
    originalPaymentId: nullableId,
    amountKobo: {
      type: Number,
      required: true,
      validate: positiveKobo,
      immutable: true,
    },
    currency: {
      type: String,
      enum: ['NGN'],
      default: function (this: { isNew: boolean }) {
        return this.isNew ? 'NGN' : undefined;
      },
      required: true,
      immutable: true,
    },
    method: {
      type: String,
      enum: ['CASH', 'BANK_TRANSFER', 'POS', 'OTHER', 'PAYSTACK'],
      required: true,
      immutable: true,
    },
    status: {
      type: String,
      enum: paymentStatuses,
      default: 'PENDING',
      required: true,
    },
    operationState: {
      type: String,
      enum: operationStates,
      default: 'READY',
      required: true,
    },
    provider: {
      type: String,
      enum: ['PAYSTACK'],
      default: null,
      immutable: true,
    },
    merchantConfigId: { ...immutableText, maxlength: 64 },
    providerMode: {
      type: String,
      enum: ['TEST', 'LIVE'],
      default: null,
      immutable: true,
    },
    providerReference: immutableText,
    providerTransactionId: { ...text, match: /^\d+$/ },
    providerRefundId: { ...text, match: /^\d+$/ },
    refundReference: { ...immutableText, match: /^[a-f0-9]{32}$/ },
    idempotencyKey: hash,
    idempotencyFingerprint: hash,
    depositSnapshot: {
      type: new Schema(
        {
          selection: {
            type: String,
            enum: ['REQUIRED', 'INCLUDE_OPTIONAL'],
            default: null,
          },
          requiredKobo: { type: Number, required: true, validate: kobo },
          optionalKobo: { type: Number, required: true, validate: kobo },
          requestedKobo: { type: Number, required: true, validate: kobo },
          termsFingerprint: hash,
        },
        { _id: false, strict: 'throw' },
      ),
      default: null,
      immutable: true,
    },
    activeDepositAttempt: { type: Boolean, default: false, required: true },
    checkoutUrl: {
      type: String,
      default: null,
      maxlength: 2048,
      select: false,
      validate: (v: string | null) =>
        v === null || /^https:\/\/checkout\.paystack\.com\//.test(v),
    },
    recordedByUserId: nullableId,
    recordedAt: { ...date, immutable: true },
    reasonCode: immutableText,
    note: { ...immutableText, maxlength: 500 },
    verifiedAt: date,
    providerPaidAt: date,
    failureCode: text,
    reconciliationReasonCode: text,
    refundedKobo: count,
    refundReservedKobo: count,
    refundVersion: count,
    eventVersion: { ...count, default: 1, min: 1 },
    statusHistory: { type: [history], required: true },
    attemptCount: count,
    nextAttemptAt: date,
    leaseOwner: text,
    leaseClaimId: text,
    leaseExpiresAt: date,
  },
  {
    collection: 'payments',
    strict: 'throw',
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
    optimisticConcurrency: true,
  },
);

PaymentSchema.post('init', function (doc) {
  doc.$locals.previousFinancialState = {
    status: doc.status,
    operationState: doc.operationState,
    history: JSON.stringify(doc.statusHistory),
    providerTransactionId: doc.providerTransactionId,
    providerRefundId: doc.providerRefundId,
    providerPaidAt: doc.providerPaidAt?.getTime(),
    verifiedAt: doc.verifiedAt?.getTime(),
  };
});
PaymentSchema.post('save', function (doc) {
  doc.$locals.previousFinancialState = {
    status: doc.status,
    operationState: doc.operationState,
    history: JSON.stringify(doc.statusHistory),
    providerTransactionId: doc.providerTransactionId,
    providerRefundId: doc.providerRefundId,
    providerPaidAt: doc.providerPaidAt?.getTime(),
    verifiedAt: doc.verifiedAt?.getTime(),
  };
});
PaymentSchema.pre('validate', function () {
  const fail = (path: string, message: string) =>
    this.invalidate(path, message);
  const gateway = this.method === 'PAYSTACK';
  if (
    gateway !==
    Boolean(
      this.provider === 'PAYSTACK' &&
      this.merchantConfigId &&
      this.providerMode,
    )
  )
    fail('provider', 'Invalid merchant binding');
  if (
    !gateway &&
    [
      this.provider,
      this.merchantConfigId,
      this.providerMode,
      this.providerReference,
      this.providerTransactionId,
      this.providerRefundId,
      this.refundReference,
    ].some((v) => v !== null)
  )
    fail('provider', 'Offline evidence has no provider fields');
  if ((this.kind === 'REFUND') !== Boolean(this.originalPaymentId))
    fail('originalPaymentId', 'Invalid refund linkage');
  if (
    gateway &&
    this.kind === 'REFUND' &&
    (!this.refundReference || this.providerReference)
  )
    fail('refundReference', 'Refund needs its own reference');
  if (
    gateway &&
    this.kind !== 'REFUND' &&
    (!this.providerReference ||
      this.refundReference ||
      !this.depositSnapshot ||
      this.kind !== 'DEPOSIT')
  )
    fail('providerReference', 'Online scope is deposit only');
  if (!gateway && (!this.recordedByUserId || !this.recordedAt))
    fail('recordedByUserId', 'Manual evidence requires actor and time');
  if (
    this.isNew &&
    gateway &&
    this.kind === 'DEPOSIT' &&
    !this.depositSnapshot?.selection
  )
    fail(
      'depositSnapshot.selection',
      'New online intents require a deposit selection',
    );
  if (this.kind === 'REFUND' && (!this.reasonCode || !this.recordedByUserId))
    fail('reasonCode', 'Refund requires actor and reason');
  if (
    this.activeDepositAttempt &&
    (!gateway || this.kind !== 'DEPOSIT' || this.status !== 'PENDING')
  )
    fail('activeDepositAttempt', 'Invalid active attempt');
  if (
    this.status === 'SUCCEEDED' &&
    gateway &&
    (!this.verifiedAt ||
      (this.kind === 'REFUND'
        ? !this.providerRefundId
        : !this.providerTransactionId || !this.providerPaidAt))
  )
    fail('verifiedAt', 'Verified provider evidence required');
  if (
    this.status !== 'PENDING' &&
    this.operationState !== 'COMPLETE' &&
    this.operationState !== 'REQUIRES_REVIEW'
  )
    fail('operationState', 'Terminal evidence requires a completed operation');
  if (this.status === 'FAILED' && !this.failureCode)
    fail('failureCode', 'Definitive failure needs evidence');
  if (
    this.depositSnapshot &&
    this.depositSnapshot.requestedKobo !== this.amountKobo
  )
    fail('depositSnapshot', 'Amount differs from snapshot');
  try {
    financialAmounts(
      this.amountKobo,
      this.refundedKobo,
      this.refundReservedKobo,
    );
  } catch {
    fail('refundedKobo', 'Refund limits exceeded');
  }
  if (
    (this.refundedKobo || this.refundReservedKobo) &&
    (this.kind === 'REFUND' || this.status !== 'SUCCEEDED')
  )
    fail('refundedKobo', 'Only successful charges carry refund counters');
  if (
    [this.leaseOwner, this.leaseClaimId, this.leaseExpiresAt].filter(Boolean)
      .length %
      3 !==
    0
  )
    fail('leaseOwner', 'Incomplete lease');
  const events = this.statusHistory;
  if (
    !events.length ||
    events.some((e, i) => e.version !== i + 1) ||
    new Set(events.map((e) => e.eventId)).size !== events.length ||
    events.at(-1)?.version !== this.eventVersion ||
    events.at(-1)?.status !== this.status ||
    events.at(-1)?.operationState !== this.operationState
  )
    fail('statusHistory', 'Invalid lifecycle history');
  const previous = this.$locals.previousFinancialState as
    | {
        status: PaymentStatus;
        operationState: OperationState;
        history: string;
        providerTransactionId: string | null;
        providerRefundId: string | null;
        providerPaidAt?: number;
        verifiedAt?: number;
      }
    | undefined;
  if (previous) {
    const oldHistory = JSON.parse(previous.history) as unknown[];
    if (JSON.stringify(events.slice(0, oldHistory.length)) !== previous.history)
      fail('statusHistory', 'History cannot be rewritten');
    if (
      (previous.status !== this.status ||
        previous.operationState !== this.operationState) &&
      events.length === oldHistory.length
    )
      fail('statusHistory', 'Transition requires an event');
    try {
      if (previous.status !== this.status)
        assertFinancialTransition(
          previous.status,
          this.status,
          Boolean(gateway ? this.verifiedAt : this.recordedAt),
        );
      assertOperationTransition(previous.operationState, this.operationState);
    } catch {
      fail('status', 'Invalid financial lifecycle transition');
    }
    for (const field of ['providerTransactionId', 'providerRefundId'] as const)
      if (previous[field] && previous[field] !== this[field])
        fail(field, 'Verified reference is immutable');
    for (const field of ['providerPaidAt', 'verifiedAt'] as const)
      if (
        previous[field] !== undefined &&
        previous[field] !== this[field]?.getTime()
      )
        fail(field, 'Verified time is immutable');
  }
});
// Query updates bypass document lifecycle validation. All financial writes use validated documents in a transaction.
PaymentSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne'],
  function () {
    throw new Error('Use controlled financial document transactions');
  },
);

PaymentSchema.index(
  { businessId: 1, idempotencyKey: 1 },
  { name: 'payment_business_retry_unique', unique: true },
);
PaymentSchema.index(
  { businessId: 1, merchantConfigId: 1, providerMode: 1, providerReference: 1 },
  {
    name: 'payment_merchant_reference_unique',
    unique: true,
    partialFilterExpression: { providerReference: { $type: 'string' } },
  },
);
PaymentSchema.index(
  {
    businessId: 1,
    merchantConfigId: 1,
    providerMode: 1,
    providerTransactionId: 1,
  },
  {
    name: 'payment_merchant_transaction_unique',
    unique: true,
    partialFilterExpression: {
      providerTransactionId: { $type: 'string' },
      kind: { $in: ['DEPOSIT', 'BALANCE', 'FULL'] },
    },
  },
);
PaymentSchema.index(
  { businessId: 1, appointmentId: 1, activeDepositAttempt: 1 },
  {
    name: 'payment_active_deposit_unique',
    unique: true,
    partialFilterExpression: { activeDepositAttempt: true },
  },
);
PaymentSchema.index(
  { businessId: 1, appointmentId: 1, createdAt: -1, _id: -1 },
  { name: 'payment_appointment_created' },
);
PaymentSchema.index(
  { businessId: 1, status: 1, createdAt: -1, _id: -1 },
  { name: 'payment_status_created' },
);
PaymentSchema.index(
  { businessId: 1, originalPaymentId: 1 },
  { name: 'payment_original' },
);
PaymentSchema.index(
  { businessId: 1, operationState: 1, nextAttemptAt: 1, leaseExpiresAt: 1 },
  { name: 'payment_reconcile_due' },
);
PaymentSchema.index(
  { businessId: 1, merchantConfigId: 1, providerMode: 1, refundReference: 1 },
  {
    name: 'payment_merchant_refund_unique',
    unique: true,
    partialFilterExpression: { refundReference: { $type: 'string' } },
  },
);
