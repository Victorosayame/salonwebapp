import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { normalizeNigerianPhone } from '../users/user.schema';
import {
  Types,
  type ClientSession,
  type Connection,
  type InferSchemaType,
  type SubdocsToPOJOs,
} from 'mongoose';
import { authError } from '../auth/auth.errors';
import type { AuthenticatedContext } from '../auth/auth.types';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import type { Business } from '../businesses/business.schema';
import type { Membership } from '../memberships/membership.schema';
import type { StaffProfile } from '../staff/staff-profile.schema';
import type { StaffSchedule } from '../scheduling/staff-schedule.schema';
import type { User } from '../users/user.schema';
import type { CatalogueServiceRecord } from '../services/service.schema';
import {
  businessLocalDate,
  effectiveWorkingWindows,
  localClockInstants,
  serviceFitsWindow,
} from '../scheduling/working-time';
import { runTransactionWithRetry } from '../core/transaction';
import { deployDatabaseIndexes } from '../database/migrations';
import { probeTransactions } from '../database/migration-record';
import { AppointmentRepository } from './appointment.repository';
import { ReservationSchema } from './reservation.schema';
import { AppointmentSchema } from './appointment.schema';
import { deriveTiming, initialStatus } from './appointment.domain';
import { pendingDepositDeadline } from '../payments/payment.domain';
import type { PaymentConfig } from '../payments/payment.config';
import { resolveAvailabilityLine } from './availability.domain';
import {
  bookingKey,
  fingerprint,
  signBookingProof,
  verifyBookingProof,
  type BookingKeyring,
} from './booking.crypto';
import type { BookingIntentInput, CreateBookingInput } from './booking.dto';

type HoldRow = InferSchemaType<typeof ReservationSchema>;
type AppointmentRow = InferSchemaType<typeof AppointmentSchema>;
type Intent = {
  serviceIds: string[];
  selection: 'ANY' | 'SPECIFIC';
  requestedStaffProfileId: string | null;
  startAt: Date;
};
const failure = (code = 'BOOKING_SLOT_UNAVAILABLE', status = 409) =>
  authError(status, code, 'The booking request could not be completed.');
const scopeOf = (actor?: AuthenticatedContext) =>
  actor ? actor.userId.toHexString() : 'GUEST';
const plainIntent = (intent: Intent) => [
  intent.serviceIds,
  intent.selection,
  intent.requestedStaffProfileId,
  intent.startAt.toISOString(),
];
export function normalizeBookingIntent(input: BookingIntentInput): Intent {
  if (
    Boolean(input.staffProfileId) === Boolean(input.staffSelection) ||
    !input.serviceIds.length ||
    input.serviceIds.length > 16
  )
    throw failure('INVALID_BOOKING_INPUT', 400);
  const startAt = new Date(input.startAt);
  if (!Number.isFinite(startAt.getTime()) || startAt.getTime() % 900000)
    throw failure('INVALID_BOOKING_INPUT', 400);
  return {
    serviceIds: input.serviceIds.map((id) =>
      new Types.ObjectId(id).toHexString(),
    ),
    selection: input.staffProfileId ? 'SPECIFIC' : 'ANY',
    requestedStaffProfileId: input.staffProfileId?.toLowerCase() ?? null,
    startAt,
  };
}

@Injectable()
export class BookingService implements OnModuleInit {
  private readonly repository: AppointmentRepository;
  private readonly logger = new Logger(BookingService.name);
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: ConfigService,
  ) {
    this.repository = new AppointmentRepository(connection);
  }
  private ring(): BookingKeyring {
    const value = this.config.get<BookingKeyring | null>('BOOKING_KEYRING');
    if (!value) throw failure('BOOKING_NOT_CONFIGURED', 503);
    return value;
  }
  async onModuleInit() {
    if (!this.config.get<BookingKeyring | null>('BOOKING_KEYRING')) return;
    await deployDatabaseIndexes(
      this.connection.db!,
      'verify',
      'booking-startup',
    );
    await probeTransactions(this.connection);
  }
  private async business(
    actor?: AuthenticatedContext,
    session?: ClientSession,
    publicContext = true,
  ) {
    const row = await this.connection
      .db!.collection<Business>('businesses')
      .findOne(
        {
          ...(actor && !publicContext
            ? { _id: actor.businessId }
            : { slug: this.config.get<string>('DEFAULT_BUSINESS_SLUG') ?? '' }),
          status: BusinessStatus.Active,
        },
        { session },
      );
    if (!row) throw failure('BOOKING_NOT_FOUND', 404);
    if (actor && !actor.businessId.equals(row._id))
      throw failure('BOOKING_FORBIDDEN', 403);
    return row;
  }
  private async actorFence(
    business: Business,
    actor: AuthenticatedContext | undefined,
    session: ClientSession,
    staff: Membership,
  ) {
    const db = this.connection.db!;
    const ids = [
      ...new Set([
        staff.userId.toHexString(),
        ...(actor ? [actor.userId.toHexString()] : []),
      ]),
    ].sort();
    for (const id of ids) {
      const result = await db.collection<User>('users').updateOne(
        {
          _id: new Types.ObjectId(id),
          status: UserStatus.Active,
          emailVerifiedAt: { $type: 'date' },
          passwordHash: { $type: 'string' },
          emailNormalized: { $type: 'string' },
        },
        { $inc: { __v: 1 } },
        { session },
      );
      if (result.matchedCount !== 1) {
        if (actor?.userId.toHexString() === id)
          throw failure('BOOKING_FORBIDDEN', 403);
        throw failure();
      }
    }
    const memberships = [
      staff._id,
      ...(actor && !actor.membershipId.equals(staff._id)
        ? [actor.membershipId]
        : []),
    ].sort((a, b) => a.toHexString().localeCompare(b.toHexString()));
    for (const id of memberships) {
      const result = await db.collection<Membership>('memberships').updateOne(
        {
          _id: id,
          businessId: business._id,
          userId: id.equals(staff._id) ? staff.userId : actor!.userId,
          status: MembershipStatus.Active,
        },
        { $inc: { __v: 1 } },
        { session },
      );
      if (result.matchedCount !== 1) throw failure('BOOKING_FORBIDDEN', 403);
    }
  }
  private async authorize(
    actor: AuthenticatedContext | undefined,
    source: string,
    business: Business,
    session?: ClientSession,
  ) {
    if (!actor) {
      if (source !== 'ONLINE') throw failure('BOOKING_FORBIDDEN', 403);
      return;
    }
    const member = await this.connection
      .db!.collection<Membership>('memberships')
      .findOne(
        {
          _id: actor.membershipId,
          userId: actor.userId,
          businessId: business._id,
          status: MembershipStatus.Active,
        },
        { session },
      );
    const required =
      source === 'ONLINE'
        ? [MembershipRole.Customer]
        : [
            MembershipRole.Owner,
            MembershipRole.Manager,
            MembershipRole.Receptionist,
          ];
    const user = await this.connection
      .db!.collection<User>('users')
      .findOne(
        { _id: actor.userId, status: UserStatus.Active },
        { session, projection: { _id: 1 } },
      );
    if (
      !member ||
      !user ||
      !required.some((role) => member.roles.includes(role))
    )
      throw failure('BOOKING_FORBIDDEN', 403);
  }
  private inputHash(intent: Intent, actor?: AuthenticatedContext) {
    return fingerprint([scopeOf(actor), 'ONLINE', ...plainIntent(intent)]);
  }
  private async resolve(
    businessId: Types.ObjectId,
    profileId: Types.ObjectId,
    intent: Intent,
    actor: AuthenticatedContext | undefined,
    source: string,
    override: string | undefined,
    session: ClientSession,
    original?: Pick<
      SubdocsToPOJOs<AppointmentRow>,
      'services' | 'staffProfileId'
    >,
  ) {
    const db = this.connection.db!;
    const locked = await db
      .collection<Business>('businesses')
      .updateOne(
        { _id: businessId, status: BusinessStatus.Active },
        { $inc: { catalogueWriteVersion: 1 } },
        { session },
      );
    if (!locked.matchedCount) throw failure('BOOKING_NOT_FOUND', 404);
    const business = (await db
      .collection<Business>('businesses')
      .findOne({ _id: businessId }, { session }))!;
    const member = await db.collection<Membership>('memberships').findOne(
      {
        businessId,
        staffProfileId: profileId,
        roles: MembershipRole.Staff,
        status: MembershipStatus.Active,
      },
      { session },
    );
    if (!member) throw failure();
    await this.actorFence(business, actor, session, member);
    await this.authorize(actor, source, business, session);
    const schedule = await db
      .collection<StaffSchedule>('staffSchedules')
      .findOne(
        { businessId, staffProfileId: profileId, timezone: business.timezone },
        { session },
      );
    if (!schedule) throw failure();
    const fence = await db
      .collection<StaffSchedule>('staffSchedules')
      .updateOne(
        {
          _id: schedule._id,
          businessId,
          staffProfileId: profileId,
          version: schedule.version,
        },
        { $inc: { reservationFence: 1 } },
        { session },
      );
    if (fence.matchedCount !== 1) throw failure();
    const profile = await db
      .collection<StaffProfile>('staffProfiles')
      .findOne({ _id: profileId, businessId, status: 'ACTIVE' }, { session });
    if (!profile) throw failure();
    const services = await db
      .collection<CatalogueServiceRecord>('services')
      .find(
        {
          businessId,
          _id: { $in: intent.serviceIds.map((id) => new Types.ObjectId(id)) },
          isActive: true,
          categoryId: {
            $in: business.serviceCategories
              .filter((c) => c.isActive)
              .map((c) => c._id),
          },
        },
        { session },
      )
      .toArray();
    const lines = intent.serviceIds.map((id, sequence) => {
      const service = services.find((s) => s._id.toHexString() === id);
      const assignment = profile.serviceAssignments.find(
        (a) => a.isActive && a.serviceId.toHexString() === id,
      );
      if (!service || !assignment) throw failure();
      const previous = original?.services[sequence];
      if (previous) {
        return {
          ...previous,
          staffServiceAssignmentId: original.staffProfileId.equals(profileId)
            ? previous.staffServiceAssignmentId
            : assignment._id,
          durationMinutes: original.staffProfileId.equals(profileId)
            ? previous.durationMinutes
            : assignment.durationMinutes,
        };
      }
      const line = resolveAvailabilityLine(
        service,
        assignment.durationMinutes,
        business,
      );
      return {
        serviceId: service._id,
        staffServiceAssignmentId: assignment._id,
        sequence,
        name: line.name,
        priceKobo: line.priceKobo,
        durationMinutes: line.durationMinutes,
        bufferBeforeMinutes: line.bufferBeforeMinutes,
        bufferAfterMinutes: line.bufferAfterMinutes,
        categoryName: business.serviceCategories.find((c) =>
          c._id.equals(service.categoryId),
        )!.name,
        depositPolicy: line.depositPolicy,
      };
    });
    let timing: ReturnType<typeof deriveTiming>;
    try {
      timing = deriveTiming(intent.startAt, lines);
    } catch {
      throw failure();
    }
    const date = businessLocalDate(intent.startAt, business.timezone);
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: business.timezone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(intent.startAt);
    const minute =
      Number(parts.find((p) => p.type === 'hour')!.value) * 60 +
      Number(parts.find((p) => p.type === 'minute')!.value);
    if (
      localClockInstants(date, minute, business.timezone).length !== 1 ||
      !serviceFitsWindow(
        effectiveWorkingWindows(business, schedule, date),
        date,
        business.timezone,
        minute,
        (timing.endAt.getTime() - intent.startAt.getTime()) / 60000,
        lines[0].bufferBeforeMinutes,
        lines.at(-1)!.bufferAfterMinutes,
      )
    )
      throw failure();
    const now = new Date();
    const today = businessLocalDate(now, business.timezone);
    const last = new Date(
      Date.parse(today + 'T00:00Z') +
        (business.bookingSettings.bookingHorizonDays - 1) * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    if (
      !(actor && source !== 'ONLINE' && override) &&
      (intent.startAt.getTime() <
        now.getTime() + business.bookingSettings.minimumNoticeMinutes * 60000 ||
        date < today ||
        date > last)
    )
      throw failure('BOOKING_POLICY_CONFLICT');
    const subtotalKobo = lines.reduce((sum, line) => sum + line.priceKobo, 0);
    const depositRequiredKobo = lines.reduce(
      (sum, line) =>
        sum +
        (line.depositPolicy.mode === 'REQUIRED'
          ? line.depositPolicy.amountKobo
          : 0),
      0,
    );
    if (
      !Number.isSafeInteger(subtotalKobo) ||
      !Number.isSafeInteger(depositRequiredKobo)
    )
      throw failure('BOOKING_CONFIGURATION_INVALID', 503);
    const resolvedFingerprint = fingerprint([
      this.inputHash(intent, actor),
      profile._id.toHexString(),
      profile.displayName,
      business.timezone,
      business.bookingSettings.confirmationMode,
      lines.map((line) => [
        line.serviceId.toHexString(),
        line.staffServiceAssignmentId.toHexString(),
        line.name,
        line.categoryName,
        line.priceKobo,
        line.durationMinutes,
        line.bufferBeforeMinutes,
        line.bufferAfterMinutes,
        line.depositPolicy,
      ]),
      timing.slots.map((s) => s.toISOString()),
    ]);
    return {
      business,
      profile,
      lines,
      timing,
      subtotalKobo,
      depositRequiredKobo,
      resolvedFingerprint,
    };
  }
  /** Internal management integration. The caller owns the appointment CAS. */
  async prepareReschedule(
    businessId: Types.ObjectId,
    original: Pick<
      SubdocsToPOJOs<AppointmentRow>,
      'services' | 'staffProfileId' | 'timezone'
    > & { _id: Types.ObjectId },
    profileId: Types.ObjectId,
    startAt: Date,
    actor: AuthenticatedContext,
    override: string | undefined,
    session: ClientSession,
  ) {
    const result = await this.resolve(
      businessId,
      profileId,
      {
        serviceIds: original.services.map((s) => s.serviceId.toHexString()),
        selection: 'SPECIFIC',
        requestedStaffProfileId: profileId.toHexString(),
        startAt,
      },
      actor,
      'STAFF',
      override,
      session,
      original,
    );
    if (result.business.timezone !== original.timezone)
      throw failure('APPOINTMENT_TERMS_CHANGED');
    await this.available(
      businessId,
      profileId,
      result.timing,
      session,
      undefined,
      original._id,
    );
    return {
      ...result,
      lines: original.services.map((line, i) => ({
        ...line,
        staffServiceAssignmentId: result.lines[i].staffServiceAssignmentId,
        durationMinutes: result.lines[i].durationMinutes,
      })),
    };
  }
  runManagementTransaction<T>(
    work: (session: ClientSession) => Promise<T>,
    operation: string,
    requestId?: string,
  ) {
    this.ring();
    return this.transaction(work, operation, requestId);
  }
  claimReplacementSlots(
    businessId: Types.ObjectId,
    profileId: Types.ObjectId,
    slots: Date[],
    reservationId: string,
    appointmentId: Types.ObjectId,
    session: ClientSession,
  ) {
    return this.allocate(businessId, profileId, slots, reservationId, session, {
      state: 'BOOKED',
      appointmentId,
      expiresAt: null,
    });
  }
  private async transaction<T>(
    work: (session: ClientSession) => Promise<T>,
    operation = 'BOOKING',
    requestId: string = randomUUID(),
  ): Promise<T> {
    let attempts = 0;
    try {
      const result = await runTransactionWithRetry(
        this.connection,
        async (session) => {
          if (++attempts > 5) throw failure('BOOKING_RETRY_REQUIRED', 503);
          if (attempts > 1)
            await new Promise((resolve) =>
              setTimeout(resolve, Math.min(50 * 2 ** (attempts - 2), 400)),
            );
          return work(session);
        },
        { timeoutMS: 15000 },
      );
      this.logger.debug({
        event: 'BOOKING_TRANSACTION',
        requestId,
        operation,
        attempts,
        code: 'COMMITTED',
      });
      return result;
    } catch (error) {
      const body = error instanceof HttpException ? error.getResponse() : null;
      const code =
        body &&
        typeof body === 'object' &&
        'code' in body &&
        typeof body.code === 'string' &&
        /^[A-Z0-9_]{1,80}$/.test(body.code)
          ? body.code
          : 'BOOKING_TRANSACTION_FAILED';
      this.logger.warn({
        event: 'BOOKING_TRANSACTION',
        requestId,
        operation,
        attempts,
        code,
      });
      throw error;
    }
  }
  private async candidates(businessId: Types.ObjectId, intent: Intent) {
    if (intent.selection === 'SPECIFIC')
      return [new Types.ObjectId(intent.requestedStaffProfileId!)];
    const profiles = await this.connection
      .db!.collection<StaffProfile>('staffProfiles')
      .find({ businessId, status: 'ACTIVE' }, { projection: { _id: 1 } })
      .sort({ sortOrder: 1, _id: 1 })
      .limit(201)
      .toArray();
    if (profiles.length > 200) throw failure('BOOKING_CAPACITY_EXCEEDED', 503);
    return profiles.map((p) => p._id);
  }
  private async available(
    businessId: Types.ObjectId,
    profileId: Types.ObjectId,
    timing: ReturnType<typeof deriveTiming>,
    session: ClientSession,
    reservationId?: string,
    excludeAppointmentId?: Types.ObjectId,
  ) {
    const overlap = await this.repository.appointments
      .exists({
        businessId,
        staffProfileId: profileId,
        ...(excludeAppointmentId ? { _id: { $ne: excludeAppointmentId } } : {}),
        status: { $ne: 'CANCELLED' },
        occupiedStartAt: { $lt: timing.occupiedEndAt },
        occupiedEndAt: { $gt: timing.occupiedStartAt },
      })
      .session(session);
    if (overlap) throw failure();
    const slots = await this.repository.reservations
      .find({
        businessId,
        staffProfileId: profileId,
        slotStartAt: { $in: timing.slots },
        ...(reservationId ? { reservationId: { $ne: reservationId } } : {}),
        ...(excludeAppointmentId
          ? { appointmentId: { $ne: excludeAppointmentId } }
          : {}),
        $or: [
          { state: 'BOOKED' },
          { state: 'HOLD', expiresAt: { $gt: new Date() } },
        ],
      })
      .session(session);
    if (slots.length) throw failure();
  }
  private async allocate(
    businessId: Types.ObjectId,
    profileId: Types.ObjectId,
    slots: Date[],
    reservationId: string,
    session: ClientSession,
    extra: Partial<HoldRow>,
  ) {
    // Conditional takeover keeps unique slot keys in place until transaction commit.
    const now = new Date();
    for (let i = 0; i < slots.length; i++) {
      const key = {
        businessId,
        staffProfileId: profileId,
        slotStartAt: slots[i],
      };
      const existing = await this.repository.reservations
        .findOne(key)
        .session(session);
      const values = {
        ...key,
        reservationId,
        ...extra,
        holdIntent: i === 0 ? extra.holdIntent : null,
        holdInputFingerprint: i === 0 ? extra.holdInputFingerprint : null,
        isHoldAnchor: extra.state === 'HOLD' && i === 0,
        createdAt: now,
        updatedAt: now,
      };
      const candidate = new this.repository.reservations(values);
      await candidate.validate();
      if (existing) {
        const replaced = await this.connection
          .db!.collection('slotReservations')
          .replaceOne(
            {
              _id: existing._id,
              ...key,
              state: 'HOLD',
              reservationId: existing.reservationId,
              expiresAt: { $lte: now },
              $expr: { $lte: ['$expiresAt', '$$NOW'] },
            },
            { ...candidate.toObject(), _id: existing._id },
            { session },
          );
        if (!replaced.matchedCount) throw failure();
      } else await candidate.save({ session });
    }
  }
  private reconstruct(anchor: HoldRow): Intent {
    const held = anchor.holdIntent;
    if (
      !held ||
      !anchor.holdInputFingerprint ||
      !Array.isArray(held.serviceIds) ||
      !held.serviceIds.length ||
      held.serviceIds.some((id) => !(id instanceof Types.ObjectId)) ||
      held.serviceIds.length > 16 ||
      !['SPECIFIC', 'ANY'].includes(held.selection) ||
      (held.selection === 'SPECIFIC') !==
        Boolean(held.requestedStaffProfileId) ||
      !(held.startAt instanceof Date) ||
      !Number.isFinite(held.startAt.getTime()) ||
      (held.requestedStaffProfileId != null &&
        !(held.requestedStaffProfileId instanceof Types.ObjectId)) ||
      held.startAt.getTime() % 900000
    )
      throw failure('HOLD_INTENT_REQUIRED');
    return {
      serviceIds: held.serviceIds.map((id) => id.toHexString()),
      selection: held.selection,
      requestedStaffProfileId:
        held.requestedStaffProfileId?.toHexString() ?? null,
      startAt: held.startAt,
    };
  }
  private async holdView(
    anchor: HoldRow,
    ring: BookingKeyring,
    session?: ClientSession,
  ) {
    const rows = await this.repository.reservations
      .find({
        businessId: anchor.businessId,
        reservationId: anchor.reservationId,
      })
      .sort({ slotStartAt: 1 })
      .session(session ?? null);
    if (
      !rows.length ||
      rows.some(
        (row, i) =>
          row.state !== 'HOLD' ||
          !row.staffProfileId.equals(anchor.staffProfileId) ||
          row.expiresAt?.getTime() !== anchor.expiresAt?.getTime() ||
          (i > 0 &&
            row.slotStartAt.getTime() - rows[i - 1].slotStartAt.getTime() !==
              900000),
      )
    )
      throw failure('HOLD_INCOMPLETE');

    return {
      reservationId: anchor.reservationId,
      occupiedStartAt: rows[0].slotStartAt.toISOString(),
      occupiedEndAt: new Date(
        rows.at(-1)!.slotStartAt.getTime() + 900000,
      ).toISOString(),
      staffProfileId: anchor.staffProfileId.toHexString(),
      expiresAt: anchor.expiresAt!.toISOString(),
      holdToken: signBookingProof(
        {
          purpose: 'HOLD',
          businessId: anchor.businessId.toHexString(),
          subject: anchor.reservationId,
          version: anchor.holdTokenVersion!,
          expiry: anchor.expiresAt!.getTime(),
          fingerprint: anchor.holdRequestFingerprint ?? null,
        },
        ring,
      ),
    };
  }
  async hold(
    input: BookingIntentInput,
    key: string | undefined,
    actor?: AuthenticatedContext,
    requestId: string = randomUUID(),
  ) {
    const ring = this.ring(),
      intent = normalizeBookingIntent(input),
      business = await this.business(actor);
    await this.authorize(actor, 'ONLINE', business);
    const digest = bookingKey(
        key,
        business._id.toHexString(),
        scopeOf(actor),
        'HOLD',
      ),
      hash = this.inputHash(intent, actor);
    const prior = await this.repository.reservations.findOne({
      businessId: business._id,
      holdIdempotencyKey: digest,
      isHoldAnchor: true,
    });
    if (
      prior &&
      (prior.state === 'BOOKED' || prior.expiresAt!.getTime() > Date.now())
    ) {
      if (prior.holdInputFingerprint !== hash)
        throw failure('IDEMPOTENCY_CONFLICT');
      if (prior.state === 'BOOKED') throw failure('HOLD_ALREADY_CONSUMED');
      this.reconstruct(prior);
      return this.holdView(prior, ring);
    }
    if (prior)
      await this.transaction(
        (session) =>
          this.repository.reservations.deleteMany(
            {
              businessId: business._id,
              reservationId: prior.reservationId,
              state: 'HOLD',
              expiresAt: { $lte: new Date() },
            },
            { session },
          ),
        'HOLD_RECLAIM',
        requestId,
      );
    for (const profileId of await this.candidates(business._id, intent)) {
      try {
        return await this.transaction(
          async (session) => {
            const existing = await this.repository.reservations
              .findOne({
                businessId: business._id,
                holdIdempotencyKey: digest,
                isHoldAnchor: true,
              })
              .session(session);
            if (
              existing &&
              (existing.state === 'BOOKED' ||
                existing.expiresAt!.getTime() > Date.now())
            ) {
              if (existing.holdInputFingerprint !== hash)
                throw failure('IDEMPOTENCY_CONFLICT');
              if (existing.state === 'BOOKED')
                throw failure('HOLD_ALREADY_CONSUMED');
              this.reconstruct(existing);
              return this.holdView(existing, ring, session);
            }
            if (existing) throw failure('HOLD_EXPIRED_RETRY', 503);
            const resolved = await this.resolve(
              business._id,
              profileId,
              intent,
              actor,
              'ONLINE',
              undefined,
              session,
            );
            await this.available(
              business._id,
              profileId,
              resolved.timing,
              session,
            );
            const reservationId = randomUUID(),
              expiresAt = new Date(Date.now() + 300000);
            await this.allocate(
              business._id,
              profileId,
              resolved.timing.slots,
              reservationId,
              session,
              {
                state: 'HOLD',
                appointmentId: null,
                expiresAt,
                holdIdempotencyKey: digest,
                holdInputFingerprint: hash,
                holdRequestFingerprint: resolved.resolvedFingerprint,
                holdTokenVersion: 1,
                holdIntent: {
                  serviceIds: intent.serviceIds.map(
                    (id) => new Types.ObjectId(id),
                  ),
                  selection: intent.selection,
                  requestedStaffProfileId: intent.requestedStaffProfileId
                    ? new Types.ObjectId(intent.requestedStaffProfileId)
                    : null,
                  startAt: intent.startAt,
                },
              },
            );
            const anchor = await this.repository.reservations
              .findOne({
                businessId: business._id,
                reservationId,
                isHoldAnchor: true,
              })
              .session(session);
            return this.holdView(anchor!, ring, session);
          },
          'HOLD',
          requestId,
        );
      } catch (error) {
        if (this.candidateConflict(error) && intent.selection === 'ANY')
          continue;
        {
          const winner = await this.repository.reservations.findOne({
            businessId: business._id,
            holdIdempotencyKey: digest,
            isHoldAnchor: true,
          });
          if (winner) {
            if (winner.holdInputFingerprint !== hash)
              throw failure('IDEMPOTENCY_CONFLICT');
            if (winner.state === 'BOOKED')
              throw failure('HOLD_ALREADY_CONSUMED');
            if (winner.expiresAt!.getTime() > Date.now())
              return this.holdView(winner, ring);
          }
        }
        if (this.duplicate(error) && intent.selection === 'ANY') continue;
        throw this.duplicate(error) ? failure() : error;
      }
    }
    throw failure();
  }
  private duplicate(error: unknown) {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    );
  }
  private candidateConflict(error: unknown) {
    if (!(error instanceof HttpException)) return false;
    const body = error.getResponse();
    return (
      typeof body === 'object' &&
      body !== null &&
      'code' in body &&
      body.code === 'BOOKING_SLOT_UNAVAILABLE'
    );
  }

  async release(
    reservationId: string,
    token: string | undefined,
    actor?: AuthenticatedContext,
    requestId: string = randomUUID(),
  ) {
    const proof = verifyBookingProof(token, 'HOLD', this.ring()),
      business = await this.business(actor);
    if (
      proof.businessId !== business._id.toHexString() ||
      proof.subject !== reservationId
    )
      throw failure('INVALID_HOLD_TOKEN', 401);
    return this.transaction(
      async (session) => {
        await this.repository.reservations.deleteMany(
          {
            businessId: business._id,
            reservationId,
            state: 'HOLD',
            holdRequestFingerprint: proof.fingerprint,
            holdTokenVersion: proof.version,
            expiresAt: new Date(proof.expiry),
          },
          { session },
        );
        return { released: true };
      },
      'HOLD_RELEASE',
      requestId,
    );
  }
  private appointmentView(
    row: AppointmentRow & { _id: Types.ObjectId },
    ring: BookingKeyring,
    issue = true,
  ) {
    return {
      id: row._id.toHexString(),
      reference: row.reference,
      staff: {
        id: row.staffProfileId.toHexString(),
        displayName: row.staffSnapshot.displayName,
      },
      status: row.status,
      startAt: row.startAt.toISOString(),
      endAt: row.endAt.toISOString(),
      timezone: row.timezone,
      currency: row.currency,
      services: row.services.map((line) => ({
        serviceId: line.serviceId.toHexString(),
        name: line.name,
        priceKobo: line.priceKobo,
        durationMinutes: line.durationMinutes,
        bufferBeforeMinutes: line.bufferBeforeMinutes,
        bufferAfterMinutes: line.bufferAfterMinutes,
      })),
      subtotalKobo: row.subtotalKobo,
      depositRequiredKobo: row.depositRequiredKobo,
      ...(issue &&
      !row.customerUserId &&
      row.guestAccessVersion === 1 &&
      row.guestAccessExpiresAt &&
      row.guestAccessExpiresAt.getTime() > Date.now()
        ? {
            accessToken: signBookingProof(
              {
                purpose: 'APPOINTMENT',
                businessId: row.businessId.toHexString(),
                subject: row._id.toHexString(),
                version: 1,
                expiry: row.guestAccessExpiresAt.getTime(),
                fingerprint: null,
              },
              ring,
            ),
          }
        : {}),
    };
  }
  async create(
    input: CreateBookingInput,
    key: string | undefined,
    holdToken?: string,
    actor?: AuthenticatedContext,
    source: 'ONLINE' | 'STAFF' | 'WALK_IN' = 'ONLINE',
    override?: string,
    requestId: string = randomUUID(),
  ) {
    const ring = this.ring(),
      business = await this.business(actor, undefined, source === 'ONLINE');
    await this.authorize(actor, source, business);
    let phone: string;
    try {
      phone = normalizeNigerianPhone(input.customer.phone);
    } catch {
      throw failure('INVALID_BOOKING_INPUT', 400);
    }
    const contact = {
      name: input.customer.name.trim(),
      phoneE164: phone,
      ...(input.customer.email
        ? { email: input.customer.email.trim().toLowerCase() }
        : {}),
    };
    if (
      !contact.name ||
      !phone ||
      Boolean(holdToken) !== Boolean(input.reservationId) ||
      (!holdToken && !input.intent)
    )
      throw failure('INVALID_BOOKING_INPUT', 400);
    const original = input.intent
      ? normalizeBookingIntent(input.intent)
      : undefined;
    const digest = bookingKey(
      key,
      business._id.toHexString(),
      scopeOf(actor),
      'CREATE',
    );
    const hash = fingerprint([
      source,
      scopeOf(actor),
      contact.name,
      contact.phoneE164,
      contact.email ?? null,
      override ?? null,
      holdToken
        ? [
            input.reservationId,
            fingerprint([holdToken]),
            original ? plainIntent(original) : null,
          ]
        : plainIntent(original!),
    ]);
    const replay = async () => {
      const row = await this.repository.appointments.findOne({
        businessId: business._id,
        idempotencyKey: digest,
      });
      if (!row) return;
      if (row.idempotencyFingerprint !== hash)
        throw failure('IDEMPOTENCY_CONFLICT');
      return this.appointmentView(row, ring);
    };
    const winner = await replay();
    if (winner) return winner;
    const proof = holdToken
      ? verifyBookingProof(holdToken, 'HOLD', ring)
      : undefined;
    if (
      proof &&
      (proof.businessId !== business._id.toHexString() ||
        proof.subject !== input.reservationId)
    )
      throw failure('INVALID_HOLD_TOKEN', 401);
    const anchor = proof
      ? await this.repository.reservations.findOne({
          businessId: business._id,
          reservationId: proof.subject,
          isHoldAnchor: true,
        })
      : null;
    if (proof && !anchor) throw failure('HOLD_INCOMPLETE');
    const intent = anchor ? this.reconstruct(anchor) : original!;
    if (
      anchor &&
      original &&
      fingerprint(plainIntent(original)) !== fingerprint(plainIntent(intent))
    )
      throw failure('HOLD_INTENT_MISMATCH');
    const candidates = anchor
      ? [anchor.staffProfileId]
      : await this.candidates(business._id, intent);
    for (const profileId of candidates) {
      try {
        return await this.transaction(
          async (session) => {
            const existing = await this.repository.appointments
              .findOne({ businessId: business._id, idempotencyKey: digest })
              .session(session);
            if (existing) {
              if (existing.idempotencyFingerprint !== hash)
                throw failure('IDEMPOTENCY_CONFLICT');
              return this.appointmentView(existing, ring);
            }
            const resolved = await this.resolve(
              business._id,
              profileId,
              intent,
              actor,
              source,
              override,
              session,
            );
            const { timing, lines, subtotalKobo, depositRequiredKobo } =
              resolved;
            if (proof) {
              const held = await this.repository.reservations
                .find({
                  businessId: business._id,
                  reservationId: proof.subject,
                })
                .sort({ slotStartAt: 1 })
                .session(session);
              const current = held.find((r) => r.isHoldAnchor);
              if (
                !current ||
                current.state !== 'HOLD' ||
                current.holdTokenVersion !== proof.version ||
                current.holdRequestFingerprint !== proof.fingerprint ||
                current.expiresAt?.getTime() !== proof.expiry ||
                current.expiresAt.getTime() <= Date.now()
              )
                throw failure('HOLD_EXPIRED');
              const storedIntent = this.reconstruct(current);
              if (
                current.holdInputFingerprint !==
                  this.inputHash(storedIntent, actor) ||
                fingerprint(plainIntent(storedIntent)) !==
                  fingerprint(plainIntent(intent)) ||
                !current.staffProfileId.equals(profileId)
              )
                throw failure('HOLD_INTENT_MISMATCH');
              if (
                resolved.resolvedFingerprint !== current.holdRequestFingerprint
              )
                throw failure('HOLD_TERMS_CHANGED');
              if (
                held.length !== timing.slots.length ||
                held.some(
                  (r, i) =>
                    r.state !== 'HOLD' ||
                    !r.staffProfileId.equals(profileId) ||
                    r.slotStartAt.getTime() !== timing.slots[i].getTime() ||
                    r.expiresAt?.getTime() !== proof.expiry,
                )
              )
                throw failure('HOLD_INCOMPLETE');
            }
            await this.available(
              business._id,
              profileId,
              timing,
              session,
              proof?.subject,
            );
            const id = new Types.ObjectId(),
              reservationId = proof?.subject ?? randomUUID(),
              now = new Date();
            if (proof) {
              const converted = await this.repository.reservations.updateMany(
                {
                  businessId: business._id,
                  reservationId,
                  state: 'HOLD',
                  expiresAt: { $eq: new Date(proof.expiry), $gt: now },
                  $expr: { $gt: ['$expiresAt', '$$NOW'] },
                  holdRequestFingerprint: proof.fingerprint,
                  holdTokenVersion: proof.version,
                },
                {
                  $set: { state: 'BOOKED', appointmentId: id, expiresAt: null },
                },
                { session },
              );
              if (converted.modifiedCount !== timing.slots.length)
                throw failure('HOLD_EXPIRED');
            } else
              await this.allocate(
                business._id,
                profileId,
                timing.slots,
                reservationId,
                session,
                { state: 'BOOKED', appointmentId: id, expiresAt: null },
              );
            const status = initialStatus(
              resolved.business.bookingSettings.confirmationMode,
              depositRequiredKobo,
            );
            const mode = lines.some((l) => l.depositPolicy.mode === 'REQUIRED')
              ? 'REQUIRED'
              : lines.some((l) => l.depositPolicy.mode === 'OPTIONAL')
                ? 'OPTIONAL'
                : 'NONE';
            const record = new this.repository.appointments({
              _id: id,
              businessId: business._id,
              reference: randomUUID(),
              idempotencyKey: digest,
              idempotencyFingerprint: hash,
              source,
              overrideReasonCode: override ?? null,
              customerUserId:
                source === 'ONLINE' && actor ? actor.userId : null,
              customerSnapshot: contact,
              guestAccessVersion: 1,
              guestAccessExpiresAt: new Date(
                timing.endAt.getTime() + 30 * 86400000,
              ),
              staffProfileId: profileId,
              staffSnapshot: { displayName: resolved.profile.displayName },
              services: lines,
              startAt: intent.startAt,
              endAt: timing.endAt,
              occupiedStartAt: timing.occupiedStartAt,
              occupiedEndAt: timing.occupiedEndAt,
              timezone: resolved.business.timezone,
              status,
              confirmationModeSnapshot:
                resolved.business.bookingSettings.confirmationMode,
              subtotalKobo,
              depositRequiredKobo,
              depositPolicySnapshot: {
                mode,
                requiredKobo: depositRequiredKobo,
              },
              paidKobo: 0,
              refundedKobo: 0,
              paymentVersion: 0,
              ...(this.config
                .get<PaymentConfig | null>('PAYMENT_CONFIG')
                ?.businessId.equals(business._id) && depositRequiredKobo > 0
                ? {
                    createdAt: now,
                    depositExpiresAt: pendingDepositDeadline(
                      now,
                      intent.startAt,
                      depositRequiredKobo,
                    ),
                    depositExpiryPolicySnapshot: { minutes: 15, version: 1 },
                    depositReconcileAfter: pendingDepositDeadline(
                      now,
                      intent.startAt,
                      depositRequiredKobo,
                    ),
                  }
                : {}),
              eventVersion: 1,
              statusHistory: [
                {
                  eventId: randomUUID(),
                  version: 1,
                  status,
                  at: now,
                  actorType: actor ? 'USER' : 'GUEST',
                  actorId: actor?.userId ?? null,
                },
              ],
              createdByUserId: actor?.userId ?? null,
              updatedByUserId: actor?.userId ?? null,
            });
            await record.save({ session });
            return this.appointmentView(record, ring);
          },
          'CREATE',
          requestId,
        );
      } catch (error) {
        const recovered = await replay();
        if (recovered) return recovered;
        if (
          !anchor &&
          intent.selection === 'ANY' &&
          (this.candidateConflict(error) || this.duplicate(error))
        )
          continue;
        throw this.duplicate(error) ? failure() : error;
      }
    }
    throw failure();
  }
  async lookup(
    reference: string,
    token?: string,
    actor?: AuthenticatedContext,
  ) {
    const ring = this.ring(),
      business = await this.business(actor);
    const proof = token
      ? verifyBookingProof(token, 'APPOINTMENT', ring)
      : undefined;
    if (!proof && !actor) throw failure('INVALID_APPOINTMENT_TOKEN', 401);
    const row = await this.repository.appointments.findOne({
      businessId: business._id,
      reference,
    });
    if (
      !row ||
      (proof
        ? proof.businessId !== business._id.toHexString() ||
          proof.subject !== row._id.toHexString() ||
          proof.version !== row.guestAccessVersion ||
          proof.expiry !== row.guestAccessExpiresAt?.getTime()
        : !row.customerUserId?.equals(actor!.userId))
    )
      throw failure('BOOKING_NOT_FOUND', 404);
    return this.appointmentView(row, ring, false);
  }
}
