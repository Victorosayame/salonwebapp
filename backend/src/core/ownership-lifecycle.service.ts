import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { type Connection, Types } from 'mongoose';
import { AuthorizationInvalidation } from '../auth/authorization-invalidation';

import { BusinessRepository } from '../businesses/business.repository';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from './core.enums';
import { TrustedBusinessContext } from './trusted-business-context';
import { MembershipRepository } from '../memberships/membership.repository';
import { UserRepository } from '../users/user.repository';
import { runTransactionWithRetry } from './transaction';

export interface AuthorizationChange {
  roles: MembershipRole[];
  status: MembershipStatus;
  reasonCode: string;
}

@Injectable()
export class OwnershipLifecycleService {
  constructor(
    @InjectConnection()
    private readonly connection: Connection,
    private readonly businesses: BusinessRepository,
    private readonly memberships: MembershipRepository,
    private readonly users: UserRepository,
    private readonly invalidation?: AuthorizationInvalidation,
  ) {}

  async changeMembershipAuthorization(
    context: TrustedBusinessContext,
    membershipId: Types.ObjectId,
    actorUserId: Types.ObjectId,
    change: AuthorizationChange,
  ): Promise<void> {
    const notify = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const business = await this.businesses.findById(context, session);
        await this.businesses.incrementOwnerChangeVersion(
          context.businessId,
          session,
        );

        const membership = await this.memberships.findById(
          context,
          membershipId,
          session,
        );
        if (!membership) {
          throw new Error('Membership not found in the active business.');
        }

        const changesOwnership =
          membership.roles.includes(MembershipRole.Owner) ||
          change.roles.includes(MembershipRole.Owner);
        if (changesOwnership) {
          const actorMembership = await this.memberships.findByUser(
            context,
            actorUserId,
            session,
          );
          const actorUser = await this.users.findById(actorUserId, session);
          if (
            actorUser?.status !== UserStatus.Active ||
            actorMembership?.status !== MembershipStatus.Active ||
            !actorMembership.roles.includes(MembershipRole.Owner)
          ) {
            throw new Error('Only an active owner can change ownership roles.');
          }

          if (
            membership.roles.includes(MembershipRole.Owner) &&
            membership.userId.equals(actorUserId) &&
            (change.status === MembershipStatus.Suspended ||
              change.status === MembershipStatus.Revoked)
          ) {
            throw new Error(
              'Another active owner must suspend or revoke an owner.',
            );
          }
        }

        if (
          change.status === MembershipStatus.Active &&
          change.roles.includes(MembershipRole.Staff)
        ) {
          throw new Error(
            'STAFF activation is unavailable until SPEC 0005 supplies staff profiles.',
          );
        }

        if (change.status === MembershipStatus.Active) {
          if (
            !(await this.users.lockActiveIdentity(membership.userId, session))
          ) {
            throw new Error(
              'Only an active user can hold an active membership.',
            );
          }
        }

        const currentlyCountsAsOwner =
          membership.status === MembershipStatus.Active &&
          membership.roles.includes(MembershipRole.Owner);
        const willCountAsOwner =
          change.status === MembershipStatus.Active &&
          change.roles.includes(MembershipRole.Owner);

        if (
          currentlyCountsAsOwner &&
          !willCountAsOwner &&
          business?.status === BusinessStatus.Active &&
          (await this.memberships.countOtherActiveOwners(
            context.businessId,
            membership._id,
            session,
          )) === 0
        ) {
          throw new Error('An active business must retain an active owner.');
        }

        if (
          membership.status === change.status &&
          membership.roles.length === change.roles.length &&
          change.roles.every((role) => membership.roles.includes(role))
        )
          return;
        await this.memberships.appendAuthorizationChange(
          context,
          membership._id,
          { roles: membership.roles, status: membership.status },
          { roles: change.roles, status: change.status },
          actorUserId,
          change.reasonCode,
          session,
        );
        if (this.invalidation) {
          const target = await this.users.findById(membership.userId, session);
          return this.invalidation.revoke(
            {
              userId: membership.userId,
              businessId: context.businessId,
              membershipId,
            },
            target?.emailVerifiedAt ? (target.emailNormalized ?? null) : null,
            session,
            actorUserId,
          );
        }
      },
    );
    notify?.();
  }

  async changeUserStatus(
    userId: Types.ObjectId,
    status: UserStatus,
  ): Promise<void> {
    const notify = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        if (status !== UserStatus.Active) {
          const ownerMemberships =
            await this.memberships.findOwnerMembershipsForUser(userId, session);

          for (const membership of ownerMemberships.sort((a, b) =>
            a.businessId
              .toHexString()
              .localeCompare(b.businessId.toHexString()),
          )) {
            await this.businesses.incrementOwnerChangeVersion(
              membership.businessId,
              session,
            );
            const remainingOwners =
              await this.memberships.countOtherActiveOwners(
                membership.businessId,
                membership._id,
                session,
              );
            const business = await this.businesses.findById(
              { businessId: membership.businessId },
              session,
            );
            if (
              business?.status === BusinessStatus.Active &&
              remainingOwners === 0
            ) {
              throw new Error(
                'A user status change cannot remove the last active owner.',
              );
            }
          }
        }
        // Take affected business writes first, then the authoritative identity write.
        // Concurrent active ownership grants also take the identity write.
        await this.users.updateStatus(userId, status, session);
        if (status !== UserStatus.Active && this.invalidation) {
          const target = await this.users.findById(userId, session);
          if (target)
            return this.invalidation.revoke(
              { userId },
              target.emailVerifiedAt ? (target.emailNormalized ?? null) : null,
              session,
            );
        }
      },
    );
    notify?.();
  }
}
