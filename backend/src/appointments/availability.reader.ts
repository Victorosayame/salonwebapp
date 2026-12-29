import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { Types, type Connection } from 'mongoose';
import type { Business } from '../businesses/business.schema';
import type { StaffProfile } from '../staff/staff-profile.schema';
import type { Membership } from '../memberships/membership.schema';
import type { User } from '../users/user.schema';
import type { CatalogueServiceRecord } from '../services/service.schema';
import type { StaffSchedule } from '../scheduling/staff-schedule.schema';
import { authError } from '../auth/auth.errors';
import {
  availabilityTooLarge,
  resolveAvailabilityLine,
  type AvailabilityCandidate,
  type OccupiedInterval,
} from './availability.domain';
import type { AvailabilityQuery } from './availability.dto';

@Injectable()
export class AvailabilityReader {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: ConfigService,
  ) {}
  async read(query: AvailabilityQuery, now: Date) {
    const db = this.connection.db!;
    if (!this.config.get<string>('DEFAULT_BUSINESS_SLUG'))
      throw authError(404, 'AVAILABILITY_NOT_FOUND', 'Availability not found.');
    const business = await db.collection<Business>('businesses').findOne({
      slug: this.config.get<string>('DEFAULT_BUSINESS_SLUG'),
      status: BusinessStatus.Active,
    });
    if (!business)
      throw authError(404, 'AVAILABILITY_NOT_FOUND', 'Availability not found.');
    const businessId = business._id;
    const services = await db
      .collection<CatalogueServiceRecord>('services')
      .find({
        businessId,
        _id: { $in: query.serviceIds.map((id) => new Types.ObjectId(id)) },
        isActive: true,
        categoryId: {
          $in: business.serviceCategories
            .filter((c) => c.isActive)
            .map((c) => c._id),
        },
      })
      .toArray();
    if (
      services.length !==
      new Set(query.serviceIds.map((id) => id.toLowerCase())).size
    )
      throw authError(404, 'AVAILABILITY_NOT_FOUND', 'Availability not found.');
    const profiles = await db
      .collection<StaffProfile>('staffProfiles')
      .find({
        businessId,
        status: 'ACTIVE',
        ...(query.staffProfileId
          ? { _id: new Types.ObjectId(query.staffProfileId) }
          : {}),
      })
      .sort({ sortOrder: 1, _id: 1 })
      .limit(201)
      .toArray();
    if (profiles.length > 200) throw availabilityTooLarge();
    const profileIds = profiles.map((p) => p._id);
    const memberships = await db
      .collection<Membership>('memberships')
      .find({
        businessId,
        staffProfileId: { $in: profileIds },
        roles: MembershipRole.Staff,
        status: MembershipStatus.Active,
      })
      .limit(1001)
      .toArray();
    if (memberships.length > 1000) throw availabilityTooLarge();
    const users = await db
      .collection<User>('users')
      .find(
        {
          _id: { $in: memberships.map((m) => m.userId) },
          status: UserStatus.Active,
          emailNormalized: { $type: 'string' },
          emailVerifiedAt: { $type: 'date' },
          passwordHash: { $type: 'string' },
        },
        { projection: { _id: 1 } },
      )
      .toArray();
    const verified = new Set(users.map((u) => u._id.toHexString()));
    const schedules = await db
      .collection<StaffSchedule>('staffSchedules')
      .find({
        businessId,
        staffProfileId: { $in: profileIds },
        timezone: business.timezone,
      })
      .toArray();
    const candidates: AvailabilityCandidate[] = [];
    for (const profile of profiles) {
      if (
        !memberships.some(
          (m) =>
            m.staffProfileId?.equals(profile._id) &&
            verified.has(m.userId.toHexString()),
        )
      )
        continue;
      const schedule = schedules.find((s) =>
        s.staffProfileId.equals(profile._id),
      );
      if (!schedule) continue;
      const assignments = query.serviceIds.map((id) =>
        profile.serviceAssignments.find(
          (a) => a.isActive && a.serviceId.toHexString() === id.toLowerCase(),
        ),
      );
      if (assignments.some((a) => !a)) continue;
      candidates.push({
        id: profile._id.toHexString(),
        displayName: profile.displayName,
        sortOrder: profile.sortOrder,
        schedule,
        lines: assignments.map((assignment, i) =>
          resolveAvailabilityLine(
            services.find(
              (s) => s._id.toHexString() === query.serviceIds[i].toLowerCase(),
            )!,
            assignment!.durationMinutes,
            business,
          ),
        ),
      });
    }
    // Two UTC days on either side cover every IANA offset and prior occupied spans.
    const from = new Date(
      Date.parse(query.fromDate + 'T00:00:00Z') - 2 * 86400000,
    );
    const to = new Date(Date.parse(query.toDate + 'T00:00:00Z') + 3 * 86400000);
    const selectedIds = candidates.map((c) => new Types.ObjectId(c.id));
    interface Reservation {
      staffProfileId: Types.ObjectId;
      slotStartAt: Date;
    }
    const reservations = await db
      .collection<Reservation>('slotReservations')
      .find(
        {
          businessId,
          staffProfileId: { $in: selectedIds },
          slotStartAt: { $gte: from, $lt: to },
          $or: [
            { state: 'BOOKED' },
            { state: 'HOLD', expiresAt: { $gt: now } },
          ],
        },
        { projection: { staffProfileId: 1, slotStartAt: 1 } },
      )
      .limit(100001)
      .toArray();
    interface AppointmentSpan {
      staffProfileId: Types.ObjectId;
      occupiedStartAt: Date;
      occupiedEndAt: Date;
    }
    const appointments = await db
      .collection<AppointmentSpan>('appointments')
      .find(
        {
          businessId,
          staffProfileId: { $in: selectedIds },
          status: {
            $in: [
              'PENDING',
              'PENDING_PAYMENT',
              'CONFIRMED',
              'IN_PROGRESS',
              'COMPLETED',
              'NO_SHOW',
            ],
          },
          occupiedStartAt: { $lt: to },
          occupiedEndAt: { $gt: from },
        },
        {
          projection: {
            staffProfileId: 1,
            occupiedStartAt: 1,
            occupiedEndAt: 1,
          },
        },
      )
      .limit(100001)
      .toArray();
    if (reservations.length > 100000 || appointments.length > 100000)
      throw availabilityTooLarge();
    const occupied: OccupiedInterval[] = reservations.map((r) => ({
      staffProfileId: r.staffProfileId.toHexString(),
      start: r.slotStartAt.getTime(),
      end: r.slotStartAt.getTime() + 900000,
    }));
    occupied.push(
      ...appointments.map((a) => ({
        staffProfileId: a.staffProfileId.toHexString(),
        start: a.occupiedStartAt.getTime(),
        end: a.occupiedEndAt.getTime(),
      })),
    );
    return { business, candidates, occupied };
  }
}
