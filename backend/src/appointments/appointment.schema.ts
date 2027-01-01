import { Schema, Types } from 'mongoose';
import { deriveTiming, grid, money, statuses } from './appointment.domain';

const id = { type: Schema.Types.ObjectId, required: true };
const amount = { type: Number, required: true, validate: money };
const minutes = { type: Number, required: true, validate: grid };
const options = { _id: false, strict: 'throw' as const };
const deposit = new Schema(
  {
    mode: {
      type: String,
      required: true,
      enum: ['NONE', 'OPTIONAL', 'REQUIRED'],
    },
    source: { type: String, required: true, enum: ['BUSINESS', 'SERVICE'] },
    amountType: { type: String, enum: ['FIXED', 'PERCENTAGE'], default: null },
    amountValue: {
      type: Number,
      default: null,
      validate: (n: number | null) => n === null || money(n),
    },
    amountKobo: amount,
  },
  options,
);
const line = new Schema(
  {
    serviceId: id,
    staffServiceAssignmentId: id,
    sequence: amount,
    name: { type: String, required: true },
    categoryName: { type: String, required: true },
    priceKobo: amount,
    durationMinutes: minutes,
    bufferBeforeMinutes: minutes,
    bufferAfterMinutes: minutes,
    depositPolicy: { type: deposit, required: true },
  },
  options,
);
const event = new Schema(
  {
    eventId: { type: String, required: true },
    version: amount,
    status: { type: String, enum: statuses, required: true },
    at: { type: Date, required: true },
    actorType: {
      type: String,
      required: true,
      enum: ['USER', 'GUEST', 'SYSTEM'],
    },
    actorId: { type: Schema.Types.ObjectId, default: null },
    reasonCode: { type: String, default: null },
    eventType: {
      type: String,
      enum: [
        'BOOKING_CREATED',
        'STATUS_CHANGED',
        'RESCHEDULED',
        'PAYMENT_SUCCEEDED',
        'REFUND_SUCCEEDED',
        'DEPOSIT_EXPIRED',
      ],
      default: null,
    },
    paymentId: { type: Schema.Types.ObjectId, default: null },
    completionParticipants: {
      type: new Schema(
        { staffProfileId: id, staffUserId: id, staffMembershipId: id },
        options,
      ),
      default: null,
    },
  },
  options,
);
export const AppointmentSchema = new Schema(
  {
    businessId: { ...id, immutable: true },
    reference: { type: String, required: true, immutable: true },
    idempotencyKey: { type: String, default: null, immutable: true },
    idempotencyFingerprint: { type: String, default: null, immutable: true },
    source: {
      type: String,
      required: true,
      enum: ['ONLINE', 'STAFF', 'WALK_IN'],
      immutable: true,
    },
    overrideReasonCode: { type: String, default: null },
    customerUserId: {
      type: Schema.Types.ObjectId,
      default: null,
      immutable: true,
    },
    customerSnapshot: {
      type: new Schema(
        {
          name: { type: String, required: true },
          phoneE164: {
            type: String,
            required: true,
            match: /^\+[1-9]\d{7,14}$/,
          },
          email: String,
        },
        options,
      ),
      required: true,
      immutable: true,
    },
    guestAccessVersion: {
      type: Number,
      default: null,
      validate: (n: number | null) => n === null || (money(n) && n >= 1),
    },
    guestAccessExpiresAt: { type: Date, default: null },
    staffProfileId: id,
    staffSnapshot: {
      type: new Schema(
        { displayName: { type: String, required: true } },
        options,
      ),
      required: true,
    },
    services: { type: [line], required: true, immutable: true },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    occupiedStartAt: { type: Date, required: true },
    occupiedEndAt: { type: Date, required: true },
    timezone: {
      type: String,
      required: true,
      immutable: true,
      validate: (v: string) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: v });
          return true;
        } catch {
          return false;
        }
      },
    },
    status: { type: String, required: true, enum: statuses },
    confirmationModeSnapshot: {
      type: String,
      required: true,
      immutable: true,
      enum: ['MANUAL', 'AUTOMATIC'],
    },
    subtotalKobo: { ...amount, immutable: true },
    depositRequiredKobo: { ...amount, immutable: true },
    depositPolicySnapshot: {
      type: new Schema(
        {
          mode: {
            type: String,
            required: true,
            enum: ['NONE', 'OPTIONAL', 'REQUIRED'],
          },
          requiredKobo: amount,
        },
        options,
      ),
      required: true,
      immutable: true,
    },
    paidKobo: { ...amount, default: 0 },
    refundedKobo: { ...amount, default: 0 },
    paymentVersion: { ...amount, default: 0 },
    depositSatisfiedAt: { type: Date, default: null },
    depositSatisfiedEventId: { type: String, default: null },
    depositExpiresAt: { type: Date, default: null, immutable: true },
    depositExpiryPolicySnapshot: {
      type: new Schema(
        {
          minutes: { type: Number, enum: [15], required: true },
          version: { type: Number, enum: [1], required: true },
        },
        options,
      ),
      default: null,
      immutable: true,
    },
    depositReconcileAfter: { type: Date, default: null },
    depositLeaseOwner: { type: String, default: null, maxlength: 128 },
    depositLeaseClaimId: { type: String, default: null, maxlength: 128 },
    depositLeaseExpiresAt: { type: Date, default: null },
    currency: {
      type: String,
      required: true,
      enum: ['NGN'],
      default: function (this: { isNew: boolean }) {
        return this.isNew ? 'NGN' : undefined;
      },
      immutable: true,
    },
    eventVersion: { ...amount, min: 1, default: 1 },
    statusHistory: { type: [event], required: true },
    scheduleHistory: {
      type: [
        new Schema(
          {
            eventId: { type: String, required: true },
            version: amount,
            staffProfileId: id,
            staffSnapshot: {
              type: new Schema(
                { displayName: { type: String, required: true } },
                options,
              ),
              default: null,
            },
            startAt: { type: Date, required: true },
            endAt: { type: Date, required: true },
            changedAt: { type: Date, required: true },
            services: [line],
          },
          options,
        ),
      ],
      default: [],
    },
    cancelledAt: { type: Date, default: null },
    cancellationReasonCode: { type: String, default: null },
    createdByUserId: { type: Schema.Types.ObjectId, default: null },
    updatedByUserId: { type: Schema.Types.ObjectId, default: null },
  },
  {
    collection: 'appointments',
    strict: 'throw',
    timestamps: true,
    autoCreate: false,
    autoIndex: false,
  },
);
AppointmentSchema.post('init', function (doc) {
  doc.$locals.depositSatisfied = doc.depositSatisfiedAt
    ? [doc.depositSatisfiedAt.getTime(), doc.depositSatisfiedEventId]
    : null;
  doc.$locals.history = JSON.stringify([
    doc.statusHistory,
    doc.scheduleHistory,
  ]);
  doc.$locals.persistedEventVersion = doc.eventVersion;
});
AppointmentSchema.pre(
  ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne'],
  function () {
    const update: unknown = this.getUpdate();
    if (!update || typeof update !== 'object') return;
    const historyPath = (key: string) =>
      /^(statusHistory|scheduleHistory|depositSatisfiedAt|depositSatisfiedEventId)(\.|$)/.test(
        key,
      );
    if (
      Array.isArray(update) ||
      Object.entries(update as Record<string, unknown>).some(
        ([key, value]) =>
          historyPath(key) ||
          (key.startsWith('$') &&
            value &&
            typeof value === 'object' &&
            Object.entries(value as Record<string, unknown>).some(
              ([path, target]) =>
                historyPath(path) ||
                (key === '$rename' &&
                  typeof target === 'string' &&
                  historyPath(target)),
            )),
      )
    )
      throw new Error(
        'History is immutable outside controlled lifecycle transactions',
      );
  },
);
AppointmentSchema.pre('validate', function () {
  const originalSatisfied = this.$locals.depositSatisfied as
    [number, string] | null | undefined;
  if (
    originalSatisfied &&
    (this.depositSatisfiedAt?.getTime() !== originalSatisfied[0] ||
      this.depositSatisfiedEventId !== originalSatisfied[1])
  )
    this.invalidate(
      'depositSatisfiedAt',
      'Historical deposit satisfaction is immutable',
    );
  if (
    Boolean(this.depositSatisfiedAt) !== Boolean(this.depositSatisfiedEventId)
  )
    this.invalidate(
      'depositSatisfiedAt',
      'Historical satisfaction requires its event',
    );
  if (
    this.depositSatisfiedEventId &&
    !this.statusHistory.some(
      (e) =>
        e.eventId === this.depositSatisfiedEventId &&
        e.eventType === 'PAYMENT_SUCCEEDED',
    )
  )
    this.invalidate(
      'depositSatisfiedEventId',
      'Satisfaction requires payment history',
    );
  if (
    this.depositExpiresAt &&
    (this.depositRequiredKobo <= 0 ||
      !this.depositExpiryPolicySnapshot ||
      +this.depositExpiresAt > +this.startAt)
  )
    this.invalidate('depositExpiresAt', 'Invalid required deposit deadline');
  if (!this.depositExpiresAt && this.depositExpiryPolicySnapshot)
    this.invalidate('depositExpiryPolicySnapshot', 'Deadline required');
  if (
    [
      this.depositLeaseOwner,
      this.depositLeaseClaimId,
      this.depositLeaseExpiresAt,
    ].filter(Boolean).length %
      3 !==
    0
  )
    this.invalidate('depositLeaseOwner', 'Incomplete deposit lease');
  const captured = this.$locals.history as string | undefined;
  if (captured) {
    const [status, schedule] = JSON.parse(captured) as [unknown[], unknown[]];
    if (
      JSON.stringify(this.statusHistory.slice(0, status.length)) !==
        JSON.stringify(status) ||
      JSON.stringify(this.scheduleHistory.slice(0, schedule.length)) !==
        JSON.stringify(schedule)
    )
      this.invalidate('statusHistory', 'History is immutable');
  }
  for (const e of this.statusHistory) {
    if (
      e.version >
        ((this.$locals.persistedEventVersion as number | undefined) ?? 0) &&
      e.status === 'COMPLETED' &&
      !e.completionParticipants &&
      !(
        ['PAYMENT_SUCCEEDED', 'REFUND_SUCCEEDED'].includes(e.eventType ?? '') &&
        this.statusHistory.some(
          (prior) => prior.version < e.version && prior.status === 'COMPLETED',
        )
      )
    )
      this.invalidate(
        'statusHistory',
        'New completion requires participant evidence',
      );
    if (
      e.completionParticipants &&
      (e.status !== 'COMPLETED' ||
        !e.completionParticipants.staffProfileId.equals(this.staffProfileId))
    )
      this.invalidate('statusHistory', 'Invalid completion participants');
  }
  for (const e of this.scheduleHistory)
    if (
      e.version >
        ((this.$locals.persistedEventVersion as number | undefined) ?? 0) &&
      !e.staffSnapshot
    )
      this.invalidate(
        'scheduleHistory',
        'New reschedule requires previous staff snapshot',
      );
  for (const e of this.scheduleHistory) {
    if (
      e.version <=
      ((this.$locals.persistedEventVersion as number | undefined) ?? 0)
    )
      continue;
    if (
      !e.services.length ||
      !this.statusHistory.some(
        (status) =>
          status.eventId === e.eventId && status.version === e.version,
      )
    )
      this.invalidate(
        'scheduleHistory',
        'Reschedule requires matching lifecycle event and prior services',
      );
  }
  if (
    !this.isNew &&
    ['services', 'customerSnapshot', 'depositPolicySnapshot'].some((path) =>
      this.isModified(path),
    )
  )
    this.invalidate('services', 'Historical snapshots cannot be changed');

  if (
    this.source === 'ONLINE' &&
    (!this.idempotencyKey || !this.idempotencyFingerprint)
  )
    this.invalidate('idempotencyKey', 'Retry evidence required');
  try {
    const timing = deriveTiming(this.startAt, this.services);
    for (const key of ['endAt', 'occupiedStartAt', 'occupiedEndAt'] as const)
      if (this[key]?.getTime() !== timing[key].getTime())
        this.invalidate(key, 'Timing mismatch');
    if (
      this.services.some((l, i) => l.sequence !== i) ||
      this.subtotalKobo !== this.services.reduce((s, l) => s + l.priceKobo, 0)
    )
      this.invalidate('services', 'Invalid sequence or subtotal');
    let required = 0;
    for (const l of this.services) {
      const d = l.depositPolicy;
      const calculated =
        d.mode === 'NONE'
          ? 0
          : d.amountType === 'FIXED'
            ? d.amountValue
            : d.amountType === 'PERCENTAGE' &&
                money(d.amountValue!) &&
                d.amountValue! <= 10000
              ? Number(
                  (BigInt(l.priceKobo) * BigInt(d.amountValue!) + 5000n) /
                    10000n,
                )
              : -1;
      if (
        calculated !== d.amountKobo ||
        calculated > l.priceKobo ||
        (d.mode === 'NONE' && (d.amountType !== null || d.amountValue !== null))
      )
        this.invalidate('services', 'Invalid deposit snapshot');
      if (d.mode === 'REQUIRED') required += d.amountKobo;
    }
    if (required !== this.depositRequiredKobo)
      this.invalidate('depositRequiredKobo', 'Deposit mismatch');
    const mode = this.services.some((l) => l.depositPolicy?.mode === 'REQUIRED')
      ? 'REQUIRED'
      : this.services.some((l) => l.depositPolicy?.mode === 'OPTIONAL')
        ? 'OPTIONAL'
        : 'NONE';
    if (
      mode !== this.depositPolicySnapshot?.mode ||
      required !== this.depositPolicySnapshot?.requiredKobo
    )
      this.invalidate('depositPolicySnapshot', 'Policy mismatch');
    if (this.refundedKobo > this.paidKobo)
      this.invalidate('refundedKobo', 'Refund exceeds payments');
    if (
      ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(this.status) &&
      this.paidKobo - this.refundedKobo < required &&
      !this.depositSatisfiedAt
    )
      this.invalidate('status', 'Unmet deposit');
    if (
      !this.statusHistory.length ||
      this.statusHistory.at(-1)?.status !== this.status ||
      this.statusHistory.at(-1)?.version !== this.eventVersion ||
      this.statusHistory.some((e, i) => e.version !== i + 1) ||
      new Set(this.statusHistory.map((e) => e.eventId)).size !==
        this.statusHistory.length
    )
      this.invalidate('statusHistory', 'Invalid event history');
    if (
      !this.customerUserId &&
      (!this.guestAccessVersion || !this.guestAccessExpiresAt)
    )
      this.invalidate('guestAccessVersion', 'Guest grant metadata required');
    if (
      this.status === 'CANCELLED' &&
      (!this.cancelledAt || !this.cancellationReasonCode)
    )
      this.invalidate('cancelledAt', 'Cancellation evidence required');
  } catch {
    this.invalidate('services', 'Invalid appointment invariants');
  }
});
AppointmentSchema.index(
  { businessId: 1, reference: 1 },
  { name: 'appointment_business_reference_unique', unique: true },
);
AppointmentSchema.index(
  { businessId: 1, idempotencyKey: 1 },
  {
    name: 'appointment_business_retry_unique',
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
AppointmentSchema.index(
  { businessId: 1, staffProfileId: 1, startAt: 1, status: 1 },
  { name: 'appointment_staff_start_status' },
);
AppointmentSchema.index(
  { businessId: 1, status: 1, startAt: 1 },
  { name: 'appointment_status_start' },
);
AppointmentSchema.index(
  { businessId: 1, customerUserId: 1, startAt: -1 },
  { name: 'appointment_customer_start' },
);
AppointmentSchema.index(
  { businessId: 1, 'customerSnapshot.phoneE164': 1, startAt: -1 },
  { name: 'appointment_phone_start' },
);
export type Appointment = { _id: Types.ObjectId };
