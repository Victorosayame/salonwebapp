import { ConfigService } from '@nestjs/config';
import { Types, type Connection } from 'mongoose';
import { Business, BusinessSchema } from '../src/businesses/business.schema';
import {
  Membership,
  MembershipSchema,
} from '../src/memberships/membership.schema';
import { User, UserSchema } from '../src/users/user.schema';
import {
  StaffProfile,
  StaffProfileSchema,
} from '../src/staff/staff-profile.schema';
import {
  StaffSchedule,
  StaffScheduleSchema,
} from '../src/scheduling/staff-schedule.schema';
import {
  CatalogueServiceRecord,
  CatalogueServiceSchema,
} from '../src/services/service.schema';
import { BookingService } from '../src/appointments/booking.service';
import { availabilityFixture } from './availability-fixture';
import {
  MembershipRole,
  MembershipStatus,
  ConfirmationMode,
} from '../src/core/core.enums';
import type { AuthenticatedContext } from '../src/auth/auth.types';
import { businessLocalDate } from '../src/scheduling/working-time';

export async function bookingFixture(connection: Connection) {
  const businessId = new Types.ObjectId(),
    categoryId = new Types.ObjectId();
  const ownerId = new Types.ObjectId(),
    customerId = new Types.ObjectId();
  const staffIds = [new Types.ObjectId(), new Types.ObjectId()],
    userIds = [new Types.ObjectId(), new Types.ObjectId()];
  const businesses = connection.model<Business>(Business.name, BusinessSchema),
    members = connection.model<Membership>(Membership.name, MembershipSchema),
    users = connection.model<User>(User.name, UserSchema),
    profiles = connection.model<StaffProfile>(
      StaffProfile.name,
      StaffProfileSchema,
    ),
    schedules = connection.model<StaffSchedule>(
      StaffSchedule.name,
      StaffScheduleSchema,
    ),
    services = connection.model<CatalogueServiceRecord>(
      CatalogueServiceRecord.name,
      CatalogueServiceSchema,
    );
  const calendar = availabilityFixture().candidate.schedule;
  const slug = 'booking-' + businessId.toHexString();
  try {
    await businesses.create({
      _id: businessId,
      name: 'Fictional booking salon',
      slug,
      contact: { phoneE164: '+2348012345678' },
      openingHours: calendar.weeklyRules,
      serviceCategories: [
        {
          _id: categoryId,
          name: 'Fictional category',
          slug: 'demo',
          sortOrder: 0,
          isActive: true,
        },
      ],
      bookingSettings: { confirmationMode: ConfirmationMode.Automatic },
    });
    const serviceRecords = await services.create(
      [0, 1].map((i) => ({
        businessId,
        categoryId,
        name: 'Fictional service ' + i,
        slug: 'demo-' + i,
        priceKobo: 10000,
        bufferBeforeMinutes: i ? 15 : 0,
        bufferAfterMinutes: 0,
        depositPolicy: {
          mode: 'INHERIT' as const,
          amountType: null,
          amountValue: null,
        },
        createdByUserId: ownerId,
        updatedByUserId: ownerId,
      })),
    );
    for (const id of [ownerId, customerId, ...userIds])
      await users.create({
        _id: id,
        displayName: 'Fictional fixture user',
        emailNormalized: id.toHexString() + '@example.test',
        emailVerifiedAt: new Date(),
        passwordHash: '$argon2id$fictional-unusable-test-hash',
      });
    const owner = await members.create({
      businessId,
      userId: ownerId,
      roles: [MembershipRole.Owner],
      status: MembershipStatus.Active,
      activatedAt: new Date(),
    });
    const customer = await members.create({
      businessId,
      userId: customerId,
      roles: [MembershipRole.Customer],
      status: MembershipStatus.Active,
      activatedAt: new Date(),
    });
    for (let i = 0; i < 2; i++) {
      await profiles.create({
        _id: staffIds[i],
        businessId,
        displayName: 'Fictional professional ' + i,
        slug: 'demo-' + i,
        status: 'ACTIVE',
        sortOrder: i,
        serviceAssignments: serviceRecords.map((s) => ({
          serviceId: s._id,
          durationMinutes: i ? 45 : 30,
          isActive: true,
        })),
        createdByUserId: ownerId,
        updatedByUserId: ownerId,
      });
      await members.create({
        businessId,
        userId: userIds[i],
        staffProfileId: staffIds[i],
        roles: [MembershipRole.Staff],
        status: MembershipStatus.Active,
        activatedAt: new Date(),
      });
      await schedules.create({
        businessId,
        staffProfileId: staffIds[i],
        timezone: 'Africa/Lagos',
        ...calendar,
        createdByUserId: ownerId,
        updatedByUserId: ownerId,
      });
    }
    const config = new ConfigService({
      DEFAULT_BUSINESS_SLUG: slug,
      BOOKING_KEYRING: {
        currentKeyId: 'test',
        keys: new Map([['test', Buffer.alloc(32, 9)]]),
      },
    });
    const booking = new BookingService(connection, config);
    await booking.onModuleInit();
    const date = businessLocalDate(
      new Date(Date.now() + 2 * 86400000),
      'Africa/Lagos',
    );
    const intent = (
      hour = 10,
      any = false,
      serviceIds = [serviceRecords[0]._id.toHexString()],
    ) => ({
      serviceIds,
      ...(any
        ? { staffSelection: 'ANY' as const }
        : { staffProfileId: staffIds[0].toHexString() }),
      startAt: date + 'T' + String(hour).padStart(2, '0') + ':00:00+01:00',
    });
    const actor = {
      businessId,
      userId: ownerId,
      membershipId: owner._id,
      roles: [MembershipRole.Owner],
    } as AuthenticatedContext;
    const customerActor = {
      businessId,
      userId: customerId,
      membershipId: customer._id,
      roles: [MembershipRole.Customer],
    } as AuthenticatedContext;
    return {
      businessId,
      actor,
      customerActor,
      staffIds,
      userIds,
      allUserIds: [ownerId, customerId, ...userIds],
      businesses,
      members,
      users,
      profiles,
      schedules,
      services,
      serviceRecords,
      booking,
      config,
      date,
      intent,
      calendar,
      contact: { name: 'Fictional guest', phone: '+2348012345678' },
    };
  } catch (error) {
    for (const name of [
      'services',
      'staffProfiles',
      'staffSchedules',
      'memberships',
    ])
      await connection.db!.collection(name).deleteMany({ businessId });
    await businesses.deleteOne({ _id: businessId });
    await users.deleteMany({ _id: { $in: [ownerId, customerId, ...userIds] } });
    throw error;
  }
}
