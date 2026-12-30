import { assertAppointmentImpact } from '../appointments/appointment-impact';
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { ClientSession, Connection, Model, Types } from 'mongoose';
import { authError } from '../auth/auth.errors';
import type { AuthenticatedContext } from '../auth/auth.types';
import { Business } from '../businesses/business.schema';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import { Membership } from '../memberships/membership.schema';
import { CatalogueServiceRecord } from '../services/service.schema';
import { StaffProfile } from '../staff/staff-profile.schema';
import { User } from '../users/user.schema';
import type { BusinessHoursDto, ReplaceScheduleDto } from './schedule.dto';
import { StaffSchedule } from './staff-schedule.schema';
import {
  businessLocalDate,
  effectiveWorkingWindows,
  serviceFitsWindow,
  validDateRules,
  validStaffRules,
  validWeek,
} from './working-time';

export const invalidSchedule = () =>
  authError(400, 'INVALID_SCHEDULE_INPUT', 'Invalid schedule input.');
const missing = () =>
  authError(404, 'SCHEDULE_RESOURCE_NOT_FOUND', 'Schedule resource not found.');
const forbidden = () =>
  authError(403, 'SCHEDULE_FORBIDDEN', 'Schedule access is restricted.');
const ruleError = () =>
  authError(
    422,
    'INVALID_WORKING_HOURS',
    'Working hours do not meet the schedule rules.',
  );
type Resource = 'business-hours' | 'schedule';
export const scheduleTag = (resource: Resource, version: number) =>
  `"${resource}-${version}"`;
const manager = (actor: AuthenticatedContext) =>
  actor.roles.some(
    (role) => role === MembershipRole.Owner || role === MembershipRole.Manager,
  );

function staleCheck(resource: Resource, current: number, value?: string) {
  if (!value || !new RegExp(`^"${resource}-(0|[1-9][0-9]*)"$`).test(value))
    throw invalidSchedule();
  if (value !== scheduleTag(resource, current))
    throw authError(
      409,
      resource === 'schedule'
        ? 'SCHEDULE_VERSION_CONFLICT'
        : 'BUSINESS_HOURS_VERSION_CONFLICT',
      'The schedule version changed. Reload it and try again.',
    );
}

@Injectable()
export class SchedulingService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(StaffSchedule.name)
    private readonly schedules: Model<StaffSchedule>,
  ) {}

  private businessModel() {
    return this.connection.model<Business>(Business.name);
  }

  private async business(actor: AuthenticatedContext, session?: ClientSession) {
    const filter = { _id: actor.businessId, status: BusinessStatus.Active };
    const model = this.businessModel();
    const row = session
      ? await model
          .findOneAndUpdate(
            filter,
            { $inc: { catalogueWriteVersion: 1 } },
            { session, returnDocument: 'after', timestamps: false },
          )
          .exec()
      : await model.findOne(filter).exec();
    if (!row) throw missing();
    return row;
  }

  async getBusinessHours(actor: AuthenticatedContext) {
    if (!manager(actor)) throw forbidden();
    return this.businessView(await this.business(actor));
  }

  async replaceBusinessHours(
    actor: AuthenticatedContext,
    input: BusinessHoursDto,
    expected?: string,
  ) {
    if (!manager(actor)) throw forbidden();
    if (!validWeek(input.openingHours) || !validDateRules(input.closures))
      throw ruleError();
    return runTransactionWithRetry(this.connection, async (session) => {
      const business = await this.business(actor, session);
      staleCheck('business-hours', business.hoursVersion, expected);
      business.openingHours = input.openingHours;
      business.closures = input.closures;
      business.hoursVersion++;
      business.updatedByUserId = actor.userId;
      await assertAppointmentImpact(this.connection, business, session);
      await business.save({ session });
      return this.businessView(business);
    });
  }

  async getStaffSchedule(actor: AuthenticatedContext, id: string) {
    if (!manager(actor)) {
      if (!actor.roles.includes(MembershipRole.Staff)) throw forbidden();
      const linked = await this.connection
        .model<Membership>(Membership.name)
        .exists({
          _id: actor.membershipId,
          userId: actor.userId,
          businessId: actor.businessId,
          staffProfileId: id,
          roles: MembershipRole.Staff,
          status: MembershipStatus.Active,
        })
        .exec();
      if (!linked) throw missing();
    }
    const business = await this.business(actor);
    const profile = await this.profile(business._id, id);
    const row = await this.schedules
      .findOne({ businessId: business._id, staffProfileId: profile._id })
      .exec();
    return row
      ? this.staffView(row)
      : { configured: false as const, version: 0, timezone: business.timezone };
  }

  async replaceStaffSchedule(
    actor: AuthenticatedContext,
    id: string,
    input: ReplaceScheduleDto,
    expected?: string,
  ) {
    if (!manager(actor)) throw forbidden();
    if (!validStaffRules(input.weeklyRules, input.breaks, input.exceptions))
      throw ruleError();
    const now = new Date();
    return runTransactionWithRetry(this.connection, async (session) => {
      const business = await this.business(actor, session);
      if (
        input.timezone !== business.timezone ||
        input.effectiveFromLocalDate !==
          businessLocalDate(now, business.timezone)
      )
        throw ruleError();
      const profile = await this.profile(business._id, id, session);
      const scope = { businessId: business._id, staffProfileId: profile._id };
      const current = await this.schedules
        .findOne(scope)
        .session(session)
        .exec();
      staleCheck('schedule', current?.version ?? 0, expected);
      const row =
        current ??
        new this.schedules({ ...scope, createdByUserId: actor.userId });
      row.set({
        ...input,
        version: (current?.version ?? 0) + 1,
        updatedByUserId: actor.userId,
      });
      await assertAppointmentImpact(
        this.connection,
        business,
        session,
        profile._id,
        row,
      );
      await row.save({ session });
      return this.staffView(row);
    });
  }

  // This is a dated working-window check. SPEC 0006 adds locks, slots and booking policy.
  async isStaffServiceEligible(
    businessId: Types.ObjectId,
    staffProfileId: Types.ObjectId,
    serviceId: Types.ObjectId,
    date: string,
    localStartMinute: number,
    session?: ClientSession,
  ) {
    const business = await this.businessModel()
      .findOne({ _id: businessId, status: BusinessStatus.Active })
      .session(session ?? null)
      .exec();
    if (!business) return false;
    const row = await this.schedules
      .findOne({ businessId, staffProfileId })
      .session(session ?? null)
      .exec();
    if (!row || row.timezone !== business.timezone) return false;
    const profile = await this.connection
      .model<StaffProfile>(StaffProfile.name)
      .findOne({ _id: staffProfileId, businessId, status: 'ACTIVE' })
      .session(session ?? null)
      .exec();
    const assignment = profile?.serviceAssignments.find(
      (item) => item.isActive && item.serviceId.equals(serviceId),
    );
    if (!assignment) return false;
    const service = await this.connection
      .model<CatalogueServiceRecord>(CatalogueServiceRecord.name)
      .findOne({ _id: serviceId, businessId, isActive: true })
      .session(session ?? null)
      .exec();
    if (
      !service ||
      !business.serviceCategories.some(
        (category) =>
          category.isActive && category._id.equals(service.categoryId),
      )
    )
      return false;
    const member = await this.connection
      .model<Membership>(Membership.name)
      .findOne({
        businessId,
        staffProfileId,
        roles: MembershipRole.Staff,
        status: MembershipStatus.Active,
      })
      .session(session ?? null)
      .exec();
    if (
      !member ||
      !(await this.connection
        .model<User>(User.name)
        .exists({
          _id: member.userId,
          status: UserStatus.Active,
          emailNormalized: { $type: 'string' },
          emailVerifiedAt: { $type: 'date' },
          passwordHash: { $type: 'string' },
        })
        .session(session ?? null)
        .exec())
    )
      return false;
    return serviceFitsWindow(
      effectiveWorkingWindows(business, row, date),
      date,
      business.timezone,
      localStartMinute,
      assignment.durationMinutes,
      service.bufferBeforeMinutes,
      service.bufferAfterMinutes,
    );
  }

  private async profile(
    businessId: Types.ObjectId,
    id: string,
    session?: ClientSession,
  ) {
    const row = await this.connection
      .model<StaffProfile>(StaffProfile.name)
      .findOne({
        _id: id,
        businessId,
      })
      .session(session ?? null)
      .exec();
    if (!row) throw missing();
    return row;
  }

  private businessView(row: Business) {
    const interval = ({ start, end }: { start: string; end: string }) => ({
      start,
      end,
    });
    return {
      timezone: row.timezone,
      version: row.hoursVersion,
      openingHours: row.openingHours.map(({ isoWeekday, intervals }) => ({
        isoWeekday,
        intervals: intervals.map(interval),
      })),
      closures: row.closures.map(({ date, intervals }) => ({
        date,
        intervals: intervals.map(interval),
      })),
    };
  }

  private staffView(row: StaffSchedule) {
    const project = ({ start, end }: { start: string; end: string }) => ({
      start,
      end,
    });
    const day = ({
      isoWeekday,
      intervals,
    }: StaffSchedule['weeklyRules'][number]) => ({
      isoWeekday,
      intervals: intervals.map(project),
    });
    return {
      configured: true as const,
      version: row.version,
      timezone: row.timezone,
      effectiveFromLocalDate: row.effectiveFromLocalDate,
      weeklyRules: row.weeklyRules.map(day),
      breaks: row.breaks.map(day),
      exceptions: row.exceptions.map(({ date, kind, intervals, reason }) => ({
        date,
        kind,
        intervals: intervals.map(project),
        ...(reason && { reason }),
      })),
    };
  }
}
