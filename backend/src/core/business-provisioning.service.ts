import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { type Connection, type Model, Types } from 'mongoose';

import {
  Business,
  BusinessDocument,
  BusinessContact,
  BusinessBranding,
  BookingSettings,
  DepositSettings,
  NotificationSettings,
  OpeningDay,
  ServiceCategory,
} from '../businesses/business.schema';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from './core.enums';
import {
  Membership,
  MembershipDocument,
} from '../memberships/membership.schema';
import {
  normalizeNigerianPhone,
  User,
  UserDocument,
} from '../users/user.schema';
import { runTransactionWithRetry } from './transaction';

export interface BootstrapBusinessInput {
  business: {
    name: string;
    slug: string;
    timezone?: string;
    contact: BusinessContact;
    branding?: BusinessBranding;
    serviceCategories?: ServiceCategory[];
    openingHours: OpeningDay[];
    bookingSettings?: BookingSettings;
    depositSettings?: DepositSettings;
    notificationSettings?: NotificationSettings;
  };
  owner: {
    displayName: string;
    email?: string | null;
    phone?: string | null;
    passwordHash?: string | null;
  };
}

export interface BootstrapBusinessResult {
  business: BusinessDocument;
  owner: UserDocument;
  membership: MembershipDocument;
}

@Injectable()
export class BusinessProvisioningService {
  constructor(
    @InjectConnection()
    private readonly connection: Connection,
    @InjectModel(Business.name)
    private readonly businessModel: Model<Business>,
    @InjectModel(User.name)
    private readonly userModel: Model<User>,
    @InjectModel(Membership.name)
    private readonly membershipModel: Model<Membership>,
  ) {}

  bootstrap(input: BootstrapBusinessInput): Promise<BootstrapBusinessResult> {
    return runTransactionWithRetry(this.connection, async (session) => {
      const now = new Date();
      const owner = new this.userModel({
        displayName: input.owner.displayName,
        emailNormalized: input.owner.email ?? null,
        phoneE164: input.owner.phone ?? null,
        passwordHash: input.owner.passwordHash ?? null,
        status: UserStatus.Active,
      });
      await owner.save({ session });

      const contact = {
        ...input.business.contact,
        phoneE164: normalizeNigerianPhone(input.business.contact.phoneE164),
        whatsappE164: input.business.contact.whatsappE164
          ? normalizeNigerianPhone(input.business.contact.whatsappE164)
          : null,
      };
      const business = new this.businessModel({
        ...input.business,
        contact,
        status: BusinessStatus.Active,
        currency: 'NGN',
        createdByUserId: owner._id,
        updatedByUserId: owner._id,
      });
      await business.save({ session });

      const membership = new this.membershipModel({
        businessId: business._id,
        userId: owner._id,
        roles: [MembershipRole.Owner],
        status: MembershipStatus.Active,
        activatedAt: now,
        history: [
          {
            eventId: new Types.ObjectId(),
            previousRoles: [],
            previousStatus: MembershipStatus.Invited,
            nextRoles: [MembershipRole.Owner],
            nextStatus: MembershipStatus.Active,
            actorUserId: owner._id,
            reasonCode: 'BUSINESS_BOOTSTRAP',
            occurredAt: now,
          },
        ],
      });
      await membership.save({ session });

      return { business, owner, membership };
    });
  }
}
