import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import {
  Types,
  type ClientSession,
  type Connection,
  type InferSchemaType,
  type SubdocsToPOJOs,
  type PipelineStage,
} from 'mongoose';
import { authError } from '../auth/auth.errors';
import type { AuthenticatedContext } from '../auth/auth.types';
import type { Business } from '../businesses/business.schema';
import type { Membership } from '../memberships/membership.schema';
import type { User } from '../users/user.schema';
import type { StaffProfile } from '../staff/staff-profile.schema';
import {
  MembershipRole,
  MembershipStatus,
  UserStatus,
  BusinessStatus,
} from '../core/core.enums';
import { AppointmentRepository } from './appointment.repository';
import { AppointmentSchema } from './appointment.schema';
import { BookingService } from './booking.service';
import { fingerprint } from './booking.crypto';
import { canTransition, deriveTiming } from './appointment.domain';
import type {
  AppointmentListQuery,
  AppointmentRescheduleInput,
  AppointmentStatusInput,
} from './appointment-management.dto';

type PlainAppointment = SubdocsToPOJOs<
  InferSchemaType<typeof AppointmentSchema>
>;
type Row = Omit<PlainAppointment, 'scheduleHistory'> & {
  scheduleHistory: (Omit<
    PlainAppointment['scheduleHistory'][number],
    'services'
  > & { services: PlainAppointment['services'] })[];
  _id: Types.ObjectId;
};
const desk = [
  MembershipRole.Owner,
  MembershipRole.Manager,
  MembershipRole.Receptionist,
];
const managers = [MembershipRole.Owner, MembershipRole.Manager];
const unresolved = ['PENDING', 'PENDING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS'];
const fail = (code: string, status = 409) =>
  authError(status, code, 'The appointment request could not be completed.');
export function appointmentVersion(value: string | undefined): number {
  const match = /^"appointment-([1-9]\d{0,9})"$/.exec(value ?? '');
  if (!match || !Number.isSafeInteger(Number(match[1])))
    throw fail('INVALID_APPOINTMENT_VERSION', 400);
  return Number(match[1]);
}
export function enforceAppointmentNotice(
  startAt: Date,
  now: Date,
  minutes: number,
  override: boolean,
) {
  if (!override && startAt.getTime() - now.getTime() < minutes * 60000)
    throw fail('APPOINTMENT_NOTICE_REQUIRED');
}

@Injectable()
export class AppointmentManagementService {
  private readonly repository: AppointmentRepository;
  now() {
    return new Date();
  }
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly booking: BookingService,
  ) {
    this.repository = new AppointmentRepository(connection);
  }
  private async authority(
    actor: AuthenticatedContext,
    session?: ClientSession,
    fence = false,
    servingProfileId?: Types.ObjectId,
  ) {
    const db = this.connection.db!;
    if (fence) {
      const result = await db
        .collection<Business>('businesses')
        .updateOne(
          { _id: actor.businessId, status: BusinessStatus.Active },
          { $inc: { catalogueWriteVersion: 1 } },
          { session },
        );
      if (!result.matchedCount) throw fail('APPOINTMENT_NOT_FOUND', 404);
      const staff = servingProfileId
        ? await db.collection<Membership>('memberships').findOne(
            {
              businessId: actor.businessId,
              staffProfileId: servingProfileId,
              status: MembershipStatus.Active,
              roles: MembershipRole.Staff,
            },
            { session },
          )
        : null;
      if (servingProfileId && !staff)
        throw fail('APPOINTMENT_STAFF_UNAVAILABLE');
      const userIds = [
        ...new Set([
          String(actor.userId),
          ...(staff ? [String(staff.userId)] : []),
        ]),
      ].sort();
      for (const id of userIds) {
        const result = await db.collection<User>('users').updateOne(
          {
            _id: new Types.ObjectId(id),
            status: UserStatus.Active,
            emailVerifiedAt: { $type: 'date' },
          },
          { $inc: { __v: 1 } },
          { session },
        );
        if (!result.matchedCount)
          throw fail(
            id === String(actor.userId)
              ? 'APPOINTMENT_FORBIDDEN'
              : 'APPOINTMENT_STAFF_UNAVAILABLE',
            id === String(actor.userId) ? 403 : 409,
          );
      }
      const members = [
        { id: actor.membershipId, userId: actor.userId },
        ...(staff && !staff._id.equals(actor.membershipId)
          ? [{ id: staff._id, userId: staff.userId }]
          : []),
      ].sort((a, b) => String(a.id).localeCompare(String(b.id)));
      for (const item of members) {
        const result = await db.collection<Membership>('memberships').updateOne(
          {
            _id: item.id,
            userId: item.userId,
            businessId: actor.businessId,
            status: MembershipStatus.Active,
          },
          { $inc: { __v: 1 } },
          { session },
        );
        if (!result.matchedCount) throw fail('APPOINTMENT_FORBIDDEN', 403);
      }
    }
    const business = await db
      .collection<Business>('businesses')
      .findOne(
        { _id: actor.businessId, status: BusinessStatus.Active },
        { session },
      );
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
        userId: actor.userId,
        businessId: actor.businessId,
        status: MembershipStatus.Active,
      },
      { session },
    );
    if (
      !business ||
      !user ||
      !member ||
      ![...desk, MembershipRole.Staff].some((r) => member.roles.includes(r))
    )
      throw fail('APPOINTMENT_FORBIDDEN', 403);
    return { business, member };
  }
  private canRead(row: Row, member: Membership) {
    if (
      !desk.some((r) => member.roles.includes(r)) &&
      !(
        member.roles.includes(MembershipRole.Staff) &&
        member.staffProfileId?.equals(row.staffProfileId)
      )
    )
      throw fail('APPOINTMENT_NOT_FOUND', 404);
  }
  private async row(
    actor: AuthenticatedContext,
    id: string,
    session?: ClientSession,
  ) {
    if (!/^[a-f\d]{24}$/i.test(id)) throw fail('INVALID_BOOKING_INPUT', 400);
    const row = await this.repository.appointments
      .findOne({ _id: new Types.ObjectId(id), businessId: actor.businessId })
      .session(session ?? null)
      .lean();
    if (!row) throw fail('APPOINTMENT_NOT_FOUND', 404);
    return row;
  }
  private projection(row: Row, member: Membership, eventId?: string) {
    const administrative = desk.some((r) => member.roles.includes(r));
    return {
      id: String(row._id),
      reference: row.reference,
      status: row.status,
      source: row.source,
      staffProfileId: String(row.staffProfileId),
      staff: { displayName: row.staffSnapshot.displayName },
      startAt: row.startAt.toISOString(),
      endAt: row.endAt.toISOString(),
      occupiedStartAt: row.occupiedStartAt.toISOString(),
      occupiedEndAt: row.occupiedEndAt.toISOString(),
      timezone: row.timezone,
      services: row.services.map((s) => ({
        serviceId: String(s.serviceId),
        sequence: s.sequence,
        name: s.name,
        priceKobo: s.priceKobo,
        durationMinutes: s.durationMinutes,
        bufferBeforeMinutes: s.bufferBeforeMinutes,
        bufferAfterMinutes: s.bufferAfterMinutes,
      })),
      subtotalKobo: row.subtotalKobo,
      depositRequiredKobo: row.depositRequiredKobo,
      paidKobo: row.paidKobo,
      refundedKobo: row.refundedKobo,
      currency: row.currency,
      ...(administrative
        ? {
            customer: {
              name: row.customerSnapshot.name,
              phoneE164: row.customerSnapshot.phoneE164,
              email: row.customerSnapshot.email,
            },
            statusHistory: row.statusHistory.map((e) => ({
              eventId: e.eventId,
              version: e.version,
              status: e.status,
              at: e.at.toISOString(),
              actorType: e.actorType,
              actorId: e.actorId ? String(e.actorId) : null,
              reasonCode: e.reasonCode,
              completionParticipants: e.completionParticipants
                ? {
                    staffProfileId: String(
                      e.completionParticipants.staffProfileId,
                    ),
                    staffUserId: String(e.completionParticipants.staffUserId),
                    staffMembershipId: String(
                      e.completionParticipants.staffMembershipId,
                    ),
                  }
                : null,
            })),
            scheduleHistory: row.scheduleHistory.map((e) => ({
              eventId: e.eventId,
              version: e.version,
              staffProfileId: String(e.staffProfileId),
              staff: e.staffSnapshot
                ? { displayName: e.staffSnapshot.displayName }
                : null,
              startAt: e.startAt.toISOString(),
              endAt: e.endAt.toISOString(),
              changedAt: e.changedAt.toISOString(),
              services: e.services.map((s) => ({
                serviceId: String(s.serviceId),
                staffServiceAssignmentId: String(s.staffServiceAssignmentId),
                durationMinutes: s.durationMinutes,
                priceKobo: s.priceKobo,
              })),
            })),
          }
        : {}),
      eventVersion: row.eventVersion,
      eventId: eventId ?? row.statusHistory.at(-1)!.eventId,
      updatedAt: row.updatedAt.toISOString(),
    };
  }
  async detail(actor: AuthenticatedContext, id: string) {
    const { member } = await this.authority(actor);
    const row = await this.row(actor, id);
    this.canRead(row, member);
    return this.projection(row, member);
  }
  async list(actor: AuthenticatedContext, query: AppointmentListQuery) {
    const { member } = await this.authority(actor);
    const management = managers.some((r) => member.roles.includes(r));
    const limit = query.limit ?? 25;
    const match: Record<string, unknown> = { businessId: actor.businessId };
    if (query.status) match.status = query.status;
    if (query.staffProfileId)
      match.staffProfileId = new Types.ObjectId(query.staffProfileId);
    if (!desk.some((r) => member.roles.includes(r))) {
      if (
        !member.staffProfileId ||
        (query.staffProfileId &&
          !member.staffProfileId.equals(query.staffProfileId))
      )
        throw fail('APPOINTMENT_FORBIDDEN', 403);
      match.staffProfileId = member.staffProfileId;
    }
    if (query.from || query.to) {
      const from = new Date(query.from ?? ''),
        to = new Date(query.to ?? '');
      if (
        !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(query.from ?? '') ||
        !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(query.to ?? '') ||
        !Number.isFinite(+from) ||
        !Number.isFinite(+to) ||
        to <= from ||
        +to - +from > 31 * 86400000
      )
        throw fail('INVALID_APPOINTMENT_QUERY', 400);
      match.startAt = { $gte: from, $lt: to };
    }
    if (query.needsReview && (!management || !query.from || !query.to))
      throw fail(
        management ? 'INVALID_APPOINTMENT_QUERY' : 'APPOINTMENT_FORBIDDEN',
        management ? 400 : 403,
      );
    const scope = fingerprint([
      String(actor.businessId),
      String(actor.membershipId),
      query.status ?? null,
      query.staffProfileId?.toLowerCase() ?? null,
      query.from ?? null,
      query.to ?? null,
      query.needsReview ?? null,
    ]);
    if (query.cursor) {
      try {
        if (!/^[A-Za-z0-9_-]{1,1024}$/.test(query.cursor)) throw new Error();
        const decoded = Buffer.from(query.cursor, 'base64url');
        if (decoded.toString('base64url') !== query.cursor) throw new Error();
        const cursor = JSON.parse(decoded.toString()) as unknown;
        if (
          !Array.isArray(cursor) ||
          cursor.length !== 3 ||
          cursor[0] !== scope ||
          typeof cursor[1] !== 'string' ||
          typeof cursor[2] !== 'string' ||
          !/^[a-f\d]{24}$/.test(cursor[2])
        )
          throw new Error();
        const start = new Date(cursor[1]);
        if (!Number.isFinite(+start) || start.toISOString() !== cursor[1])
          throw new Error();
        match.$or = [
          { startAt: { $gt: start } },
          { startAt: start, _id: { $gt: new Types.ObjectId(cursor[2]) } },
        ];
      } catch {
        throw fail('INVALID_APPOINTMENT_CURSOR', 400);
      }
    }
    // Eligibility exceptions are derived from current authority. No identity is fabricated or stored.
    const pipeline: PipelineStage[] = [
      { $match: match },
      { $sort: { startAt: 1, _id: 1 } },
    ];
    if (query.needsReview)
      pipeline.push(
        {
          $lookup: {
            from: 'staffProfiles',
            let: { profile: '$staffProfileId', business: '$businessId' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ['$_id', '$$profile'] },
                      { $eq: ['$businessId', '$$business'] },
                      { $eq: ['$status', 'ACTIVE'] },
                    ],
                  },
                },
              },
            ],
            as: '_profile',
          },
        },
        {
          $lookup: {
            from: 'memberships',
            let: { profile: '$staffProfileId', business: '$businessId' },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ['$staffProfileId', '$$profile'] },
                      { $eq: ['$businessId', '$$business'] },
                      { $eq: ['$status', 'ACTIVE'] },
                    ],
                  },
                  roles: 'STAFF',
                },
              },
              {
                $lookup: {
                  from: 'users',
                  localField: 'userId',
                  foreignField: '_id',
                  as: '_user',
                },
              },
              {
                $match: {
                  '_user.status': 'ACTIVE',
                  '_user.emailVerifiedAt': { $type: 'date' },
                },
              },
            ],
            as: '_eligible',
          },
        },
        {
          $match:
            query.needsReview === 'true'
              ? {
                  status: { $in: unresolved },
                  $or: [
                    { _profile: { $size: 0 } },
                    { _eligible: { $size: 0 } },
                  ],
                }
              : {
                  $or: [
                    { status: { $nin: unresolved } },
                    {
                      '_profile.0': { $exists: true },
                      '_eligible.0': { $exists: true },
                    },
                  ],
                },
        },
      );
    pipeline.push(
      { $limit: limit + 1 },
      { $project: { _profile: 0, _eligible: 0 } },
    );
    const rows = await this.repository.appointments
      .aggregate<Row>(pipeline)
      .option({ maxTimeMS: 5000 });
    const more = rows.length > limit;
    const page = rows.slice(0, limit),
      last = page.at(-1);
    return {
      items: page.map((row) => this.projection(row, member)),
      nextCursor:
        more && last
          ? Buffer.from(
              JSON.stringify([
                scope,
                last.startAt.toISOString(),
                String(last._id),
              ]),
            ).toString('base64url')
          : null,
    };
  }
  private async save(previous: Row, next: Row, session: ClientSession) {
    const candidate = new this.repository.appointments(next);
    candidate.$locals.persistedEventVersion = previous.eventVersion;
    await candidate.validate();
    // Controlled CAS bypasses Mongoose's generic immutable-services setter only after full validation.
    const result = await this.repository.appointments.collection.replaceOne(
      {
        _id: previous._id,
        businessId: previous.businessId,
        eventVersion: previous.eventVersion,
        status: previous.status,
      },
      candidate.toObject(),
      { session },
    );
    if (result.matchedCount !== 1) throw fail('APPOINTMENT_VERSION_CONFLICT');
  }
  private assertOperationAccess(
    row: Row,
    member: Membership,
    kind: string,
    input: unknown,
  ) {
    this.canRead(row, member);
    const administrator = managers.some((role) => member.roles.includes(role));
    if (kind === 'RESCHEDULE') {
      const override =
        Array.isArray(input) && input[2] !== null && input[2] !== undefined;
      if (
        !desk.some((role) => member.roles.includes(role)) ||
        (override && !administrator)
      )
        throw fail('APPOINTMENT_FORBIDDEN', 403);
    } else if (
      !administrator &&
      !(
        Array.isArray(input) &&
        ['IN_PROGRESS', 'COMPLETED'].includes(input[0] as string) &&
        member.roles.includes(MembershipRole.Staff) &&
        member.staffProfileId?.equals(row.staffProfileId)
      )
    ) {
      throw fail('APPOINTMENT_FORBIDDEN', 403);
    }
  }
  private async run(
    actor: AuthenticatedContext,
    id: string,
    version: number,
    kind: string,
    input: unknown,
    work: (row: Row, eventId: string, session: ClientSession) => Promise<Row>,
    requestId?: string,
  ) {
    const eventId = fingerprint([
      'APPOINTMENT_EVENT',
      String(actor.businessId),
      String(actor.userId),
      String(actor.membershipId),
      id.toLowerCase(),
      version,
      kind,
      input,
    ]);
    try {
      return await this.booking.runManagementTransaction(
        async (session) => {
          // Reschedule's resolver takes all booking fences in their established order before actor revalidation.
          const row = await this.row(actor, id, session);
          const serving =
            kind === 'STATUS' &&
            Array.isArray(input) &&
            ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(
              input[0] as string,
            );
          const { member } = await this.authority(actor, session);
          this.assertOperationAccess(row, member, kind, input);
          if (row.statusHistory.some((e) => e.eventId === eventId))
            return this.projection(row, member, eventId);
          if (row.eventVersion !== version)
            throw fail('APPOINTMENT_VERSION_CONFLICT');
          if (kind !== 'RESCHEDULE')
            await this.authority(
              actor,
              session,
              true,
              serving ? row.staffProfileId : undefined,
            );
          const next = await work(row, eventId, session);
          await this.save(row, next, session);
          return this.projection(next, member, eventId);
        },
        kind,
        requestId,
      );
    } catch (error: unknown) {
      // Resolve a committed winner after an ambiguous result without applying the event twice.
      const { member } = await this.authority(actor);
      const row = await this.row(actor, id);
      this.assertOperationAccess(row, member, kind, input);
      if (row.statusHistory.some((e) => e.eventId === eventId))
        return this.projection(row, member, eventId);
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      )
        throw fail('BOOKING_SLOT_UNAVAILABLE');
      throw error;
    }
  }
  async status(
    actor: AuthenticatedContext,
    id: string,
    etag: string | undefined,
    input: AppointmentStatusInput,
    requestId?: string,
  ) {
    const version = appointmentVersion(etag);
    return this.run(
      actor,
      id,
      version,
      'STATUS',
      [
        input.status,
        input.reasonCode ?? null,
        input.overrideReasonCode ?? null,
      ],
      async (row, eventId, session) => {
        const { business, member } = await this.authority(actor, session);
        const manager = managers.find((r) => member.roles.includes(r));
        const role =
          manager ??
          (member.roles.includes(MembershipRole.Staff) &&
          member.staffProfileId?.equals(row.staffProfileId)
            ? 'STAFF'
            : '');
        const now = this.now();
        if (
          !manager &&
          !(
            role === 'STAFF' &&
            ['IN_PROGRESS', 'COMPLETED'].includes(input.status)
          )
        )
          throw fail('APPOINTMENT_FORBIDDEN', 403);
        // Payment evidence and its transitions belong to SPEC 0007.
        if (row.status === 'PENDING_PAYMENT' && input.status !== 'CANCELLED')
          throw fail('APPOINTMENT_PAYMENT_UNVERIFIED');
        if (
          !canTransition(
            row.status,
            input.status,
            now,
            row.startAt,
            role,
            row.paidKobo - row.refundedKobo >= row.depositRequiredKobo,
          )
        )
          throw fail('INVALID_APPOINTMENT_TRANSITION');
        if (
          input.overrideReasonCode &&
          (!manager || input.status !== 'CANCELLED')
        )
          throw fail('APPOINTMENT_FORBIDDEN', 403);
        if (input.status === 'CANCELLED') {
          if (
            !input.reasonCode ||
            (row.status === 'IN_PROGRESS' &&
              (!manager || input.reasonCode !== 'MANAGER_EXCEPTION'))
          )
            throw fail('APPOINTMENT_REASON_REQUIRED', 422);
          enforceAppointmentNotice(
            row.startAt,
            now,
            business.bookingSettings.cancellationNoticeMinutes,
            Boolean(input.overrideReasonCode),
          );
        } else if (input.reasonCode) throw fail('INVALID_BOOKING_INPUT', 400);
        let participants: {
          staffProfileId: Types.ObjectId;
          staffUserId: Types.ObjectId;
          staffMembershipId: Types.ObjectId;
        } | null = null;
        if (['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(input.status)) {
          const profile = await this.connection
            .db!.collection<StaffProfile>('staffProfiles')
            .findOne(
              {
                _id: row.staffProfileId,
                businessId: row.businessId,
                status: 'ACTIVE',
              },
              { session },
            );
          const staff = await this.connection
            .db!.collection<Membership>('memberships')
            .findOne(
              {
                businessId: row.businessId,
                staffProfileId: row.staffProfileId,
                roles: MembershipRole.Staff,
                status: MembershipStatus.Active,
              },
              { session },
            );
          if (!profile || !staff) throw fail('APPOINTMENT_STAFF_UNAVAILABLE');
          if (input.status === 'COMPLETED')
            participants = {
              staffProfileId: row.staffProfileId,
              staffUserId: staff.userId,
              staffMembershipId: staff._id,
            };
        }
        const next: Row = {
          ...row,
          status: input.status,
          eventVersion: version + 1,
          updatedAt: now,
          updatedByUserId: actor.userId,
          statusHistory: [
            ...row.statusHistory,
            {
              eventId,
              version: version + 1,
              status: input.status,
              at: now,
              actorType: 'USER',
              actorId: actor.userId,
              reasonCode: input.reasonCode ?? null,
              completionParticipants: participants,
            },
          ],
        };
        if (input.status === 'CANCELLED') {
          next.cancelledAt = now;
          next.cancellationReasonCode = input.reasonCode!;
          await this.repository.reservations.deleteMany(
            {
              businessId: row.businessId,
              appointmentId: row._id,
              state: 'BOOKED',
            },
            { session },
          );
        }
        return next;
      },
      requestId,
    );
  }
  async reschedule(
    actor: AuthenticatedContext,
    id: string,
    etag: string | undefined,
    input: AppointmentRescheduleInput,
    requestId?: string,
  ) {
    const version = appointmentVersion(etag);
    if (!input.startAt && !input.staffProfileId)
      throw fail('INVALID_BOOKING_INPUT', 400);
    const suppliedStart = input.startAt ? new Date(input.startAt) : null;
    if (
      suppliedStart &&
      (!Number.isFinite(+suppliedStart) || +suppliedStart % 900000)
    )
      throw fail('INVALID_BOOKING_INPUT', 400);
    return this.run(
      actor,
      id,
      version,
      'RESCHEDULE',
      [
        suppliedStart?.toISOString() ?? null,
        input.staffProfileId?.toLowerCase() ?? null,
        input.overrideReasonCode ?? null,
      ],
      async (row, eventId, session) => {
        if (
          !['PENDING', 'PENDING_PAYMENT', 'CONFIRMED'].includes(row.status) ||
          row.startAt <= this.now()
        )
          throw fail('INVALID_APPOINTMENT_TRANSITION');
        const target = input.staffProfileId
          ? new Types.ObjectId(input.staffProfileId)
          : row.staffProfileId;
        const start = suppliedStart ?? row.startAt;
        if (target.equals(row.staffProfileId) && +start === +row.startAt)
          throw fail('APPOINTMENT_UNCHANGED');
        const { member, business } = await this.authority(actor, session);
        if (!desk.some((r) => member.roles.includes(r)))
          throw fail('APPOINTMENT_FORBIDDEN', 403);
        if (
          input.overrideReasonCode &&
          !managers.some((r) => member.roles.includes(r))
        )
          throw fail('APPOINTMENT_FORBIDDEN', 403);
        enforceAppointmentNotice(
          row.startAt,
          this.now(),
          business.bookingSettings.cancellationNoticeMinutes,
          Boolean(input.overrideReasonCode),
        );
        const resolved = await this.booking.prepareReschedule(
          row.businessId,
          row,
          target,
          start,
          actor,
          input.overrideReasonCode,
          session,
        );
        const owned = await this.repository.reservations
          .find({
            businessId: row.businessId,
            appointmentId: row._id,
            state: 'BOOKED',
          })
          .session(session)
          .lean();
        const oldTiming = deriveTiming(row.startAt, row.services);
        const group = owned[0]?.reservationId;
        if (
          !group ||
          owned.length !== oldTiming.slots.length ||
          owned.some(
            (r) =>
              r.reservationId !== group ||
              !r.staffProfileId.equals(row.staffProfileId) ||
              r.expiresAt !== null,
          ) ||
          oldTiming.slots.some((s) => !owned.some((r) => +r.slotStartAt === +s))
        )
          throw fail('APPOINTMENT_RESERVATION_INCONSISTENT');
        const keep = new Set(
          target.equals(row.staffProfileId)
            ? resolved.timing.slots.map(Number)
            : [],
        );
        const obsolete = owned.filter((r) => !keep.has(+r.slotStartAt));
        const additional = resolved.timing.slots.filter(
          (s) =>
            !target.equals(row.staffProfileId) ||
            !owned.some((r) => +r.slotStartAt === +s),
        );
        // Insert additions before deleting obsolete rows. Both operations are rolled back on any failure.
        await this.booking.claimReplacementSlots(
          row.businessId,
          target,
          additional,
          group,
          row._id,
          session,
        );
        if (obsolete.length) {
          const deleted = await this.repository.reservations.deleteMany(
            {
              _id: { $in: obsolete.map((r) => r._id) },
              businessId: row.businessId,
              appointmentId: row._id,
              reservationId: group,
              state: 'BOOKED',
            },
            { session },
          );
          if (deleted.deletedCount !== obsolete.length)
            throw fail('APPOINTMENT_RESERVATION_INCONSISTENT');
        }
        const now = this.now();
        return {
          ...row,
          staffProfileId: target,
          staffSnapshot: target.equals(row.staffProfileId)
            ? row.staffSnapshot
            : { displayName: resolved.profile.displayName },
          services: resolved.lines,
          startAt: start,
          ...(row.depositExpiresAt && +start < +row.depositExpiresAt
            ? {
                depositExpiresAt: start,
                depositReconcileAfter: start,
                paymentVersion: row.paymentVersion + 1,
              }
            : {}),
          endAt: resolved.timing.endAt,
          occupiedStartAt: resolved.timing.occupiedStartAt,
          occupiedEndAt: resolved.timing.occupiedEndAt,
          eventVersion: version + 1,
          updatedAt: now,
          updatedByUserId: actor.userId,
          statusHistory: [
            ...row.statusHistory,
            {
              eventId,
              version: version + 1,
              status: row.status,
              at: now,
              actorType: 'USER',
              actorId: actor.userId,
              reasonCode: input.overrideReasonCode ?? 'RESCHEDULED',
              completionParticipants: null,
            },
          ],
          scheduleHistory: [
            ...row.scheduleHistory,
            {
              eventId,
              version: version + 1,
              staffProfileId: row.staffProfileId,
              staffSnapshot: row.staffSnapshot,
              startAt: row.startAt,
              endAt: row.endAt,
              changedAt: now,
              services: row.services,
            },
          ],
        };
      },
      requestId,
    );
  }
}
