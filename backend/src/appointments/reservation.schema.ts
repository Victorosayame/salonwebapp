import { Schema } from 'mongoose';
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
