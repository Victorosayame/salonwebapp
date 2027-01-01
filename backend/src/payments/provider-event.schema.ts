import { Schema } from 'mongoose';
import { kobo } from './payment.domain';

const text = { type: String, default: null, maxlength: 128 };
export const PaymentProviderEventSchema = new Schema(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    provider: {
      type: String,
      enum: ['PAYSTACK'],
      required: true,
      immutable: true,
    },
    merchantConfigId: {
      type: String,
      required: true,
      maxlength: 64,
      immutable: true,
    },
    providerMode: {
      type: String,
      enum: ['TEST', 'LIVE'],
      required: true,
      immutable: true,
    },
    dedupKey: {
      type: String,
      required: true,
      match: /^[a-f0-9]{64}$/,
      immutable: true,
    },
    providerEventId: { ...text, immutable: true },
    eventType: {
      type: String,
      required: true,
      enum: [
        'charge.success',
        'refund.pending',
        'refund.processing',
        'refund.processed',
        'refund.failed',
        'refund.needs-attention',
        'IGNORED',
      ],
      immutable: true,
    },
    providerReference: { ...text, immutable: true },
    providerObjectId: { ...text, match: /^\d+$/, immutable: true },
    paymentId: { type: Schema.Types.ObjectId, default: null },
    evidence: {
      type: new Schema(
        {
          amountKobo: {
            type: Number,
            default: null,
            validate: (v: number | null) => v === null || kobo(v),
          },
          currency: { type: String, default: null, maxlength: 8 },
          providerStatus: { ...text, maxlength: 64 },
          occurredAt: { type: Date, default: null },
        },
        { _id: false, strict: 'throw' },
      ),
      required: true,
      immutable: true,
    },
    receivedAt: { type: Date, required: true, immutable: true },
    status: {
      type: String,
      enum: ['PENDING', 'PROCESSED', 'QUARANTINED'],
      default: 'PENDING',
      required: true,
    },
    lastErrorCode: text,
    attemptCount: { type: Number, required: true, default: 0, validate: kobo },
    nextAttemptAt: { type: Date, default: null },
    leaseOwner: text,
    leaseClaimId: text,
    leaseExpiresAt: { type: Date, default: null },
  },
  {
    collection: 'paymentProviderEvents',
    strict: 'throw',
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
    optimisticConcurrency: true,
  },
);
PaymentProviderEventSchema.pre('validate', function () {
  if (
    [this.leaseOwner, this.leaseClaimId, this.leaseExpiresAt].filter(Boolean)
      .length %
      3 !==
    0
  )
    this.invalidate('leaseOwner', 'Incomplete lease');
});
PaymentProviderEventSchema.index(
  { businessId: 1, merchantConfigId: 1, providerMode: 1, dedupKey: 1 },
  { name: 'payment_event_dedup_unique', unique: true },
);
PaymentProviderEventSchema.index(
  { businessId: 1, status: 1, nextAttemptAt: 1, leaseExpiresAt: 1 },
  { name: 'payment_event_due' },
);
