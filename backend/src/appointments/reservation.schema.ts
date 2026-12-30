import { Schema } from 'mongoose';
const HoldIntentSchema = new Schema(
  {
    serviceIds: {
      type: [Schema.Types.ObjectId],
      required: true,
      validate: (ids: unknown[]) => ids.length >= 1 && ids.length <= 16,
    },
    selection: { type: String, required: true, enum: ['SPECIFIC', 'ANY'] },
    requestedStaffProfileId: { type: Schema.Types.ObjectId, default: null },
    startAt: {
      type: Date,
      required: true,
      validate: (date: Date) =>
        Number.isFinite(date.getTime()) && date.getTime() % 900000 === 0,
    },
  },
  { _id: false, strict: 'throw' },
);
HoldIntentSchema.pre('validate', function () {
  if ((this.selection === 'SPECIFIC') !== Boolean(this.requestedStaffProfileId))
    this.invalidate('selection', 'Inconsistent professional selection');
});
export const ReservationSchema = new Schema(
  {
    businessId: {
      type: Schema.Types.ObjectId,
      required: true,
      immutable: true,
    },
    staffProfileId: { type: Schema.Types.ObjectId, required: true },
    slotStartAt: {
      type: Date,
      required: true,
      validate: (d: Date) =>
        Number.isFinite(d.getTime()) && d.getTime() % 900000 === 0,
    },
    reservationId: { type: String, required: true },
    state: { type: String, enum: ['HOLD', 'BOOKED'], required: true },
    appointmentId: { type: Schema.Types.ObjectId, default: null },
    holdIdempotencyKey: { type: String, default: null },
    holdRequestFingerprint: { type: String, default: null },
    holdInputFingerprint: {
      type: String,
      immutable: true,
      default: null,
      match: /^[a-f0-9]{64}$/,
    },
    holdIntent: { type: HoldIntentSchema, immutable: true, default: null },
    holdTokenVersion: { type: Number, default: null },
    isHoldAnchor: { type: Boolean, required: true, default: false },
    expiresAt: { type: Date, default: null },
  },
  {
    collection: 'slotReservations',
    strict: 'throw',
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
  },
);
ReservationSchema.pre('validate', function () {
  if (
    this.holdIntent?.selection === 'SPECIFIC' &&
    !this.holdIntent.requestedStaffProfileId?.equals(this.staffProfileId)
  )
    this.invalidate(
      'holdIntent',
      'Specific selection must match its actual owner',
    );
  if (
    !this.isNew &&
    (this.isModified('holdIntent') || this.isModified('holdInputFingerprint'))
  )
    this.invalidate('holdIntent', 'Original hold intent is immutable');
  if (
    this.isNew &&
    this.state === 'HOLD' &&
    this.isHoldAnchor &&
    (!this.holdIntent || !this.holdInputFingerprint)
  )
    this.invalidate('holdIntent', 'An anchor requires original intent');
  if (
    this.state === 'BOOKED' &&
    (!this.appointmentId || this.expiresAt !== null)
  )
    this.invalidate('expiresAt', 'Booked reservations never expire');
  if (
    this.state === 'HOLD' &&
    (this.appointmentId ||
      !this.expiresAt ||
      !this.holdIdempotencyKey ||
      !this.holdRequestFingerprint ||
      !Number.isSafeInteger(this.holdTokenVersion) ||
      this.holdTokenVersion! < 1)
  )
    this.invalidate('state', 'Incomplete hold');
});
ReservationSchema.index(
  { businessId: 1, staffProfileId: 1, slotStartAt: 1 },
  { name: 'reservation_staff_slot_unique', unique: true },
);
ReservationSchema.index(
  { businessId: 1, reservationId: 1 },
  { name: 'reservation_group' },
);
ReservationSchema.index(
  { businessId: 1, appointmentId: 1 },
  { name: 'reservation_appointment' },
);
ReservationSchema.index(
  { expiresAt: 1 },
  { name: 'reservation_expiry_ttl', expireAfterSeconds: 0 },
);
ReservationSchema.index(
  { businessId: 1, holdIdempotencyKey: 1 },
  {
    name: 'reservation_hold_retry_unique',
    unique: true,
    partialFilterExpression: {
      isHoldAnchor: true,
      holdIdempotencyKey: { $exists: true },
    },
  },
);
