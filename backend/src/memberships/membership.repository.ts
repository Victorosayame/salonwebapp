import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';

import { MembershipRole, MembershipStatus } from '../core/core.enums';
import { TrustedBusinessContext } from '../core/trusted-business-context';
import { Membership, MembershipDocument } from './membership.schema';

@Injectable()
export class MembershipRepository {
  constructor(
    @InjectModel(Membership.name)
    private readonly membershipModel: Model<Membership>,
  ) {}

  findById(
    context: TrustedBusinessContext,
    membershipId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MembershipDocument | null> {
    return this.membershipModel
      .findOne({ _id: membershipId, businessId: context.businessId })
      .session(session ?? null)
      .exec();
  }

  findByUser(
    context: TrustedBusinessContext,
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MembershipDocument | null> {
    return this.membershipModel
      .findOne({ businessId: context.businessId, userId })
      .session(session ?? null)
      .exec();
  }

  findActiveByUser(
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<MembershipDocument[]> {
    return this.membershipModel
      .find({ userId, status: MembershipStatus.Active })
      .sort({ businessId: 1 })
      .session(session ?? null)
      .exec();
  }

  findOwnerMembershipsForUser(
    userId: Types.ObjectId,
    session: ClientSession,
  ): Promise<MembershipDocument[]> {
    return this.membershipModel
      .find({
        userId,
        status: MembershipStatus.Active,
        roles: MembershipRole.Owner,
      })
      .sort({ businessId: 1 })
      .session(session)
      .exec();
  }

  async countOtherActiveOwners(
    businessId: Types.ObjectId,
    excludedMembershipId: Types.ObjectId,
    session: ClientSession,
  ): Promise<number> {
    const rows = await this.membershipModel
      .aggregate<{ count: number }>([
        {
          $match: {
            _id: { $ne: excludedMembershipId },
            businessId,
            status: MembershipStatus.Active,
            roles: MembershipRole.Owner,
          },
        },
        {
          $lookup: {
            from: 'users',
            localField: 'userId',
            foreignField: '_id',
            as: 'user',
          },
        },
        { $unwind: '$user' },
        { $match: { 'user.status': 'ACTIVE' } },
        { $count: 'count' },
      ])
      .session(session);

    return rows[0]?.count ?? 0;
  }

  async appendAuthorizationChange(
    context: TrustedBusinessContext,
    membershipId: Types.ObjectId,
    previous: Pick<Membership, 'roles' | 'status'>,
    next: Pick<Membership, 'roles' | 'status'>,
    actorUserId: Types.ObjectId,
    reasonCode: string,
    session: ClientSession,
  ): Promise<void> {
    const now = new Date();
    const result = await this.membershipModel.updateOne(
      { _id: membershipId, businessId: context.businessId },
      {
        $set: {
          roles: next.roles,
          status: next.status,
          activatedAt:
            next.status === MembershipStatus.Active ? now : undefined,
          revokedAt: next.status === MembershipStatus.Revoked ? now : null,
        },
        $push: {
          history: {
            eventId: new Types.ObjectId(),
            previousRoles: previous.roles,
            previousStatus: previous.status,
            nextRoles: next.roles,
            nextStatus: next.status,
            actorUserId,
            reasonCode,
            occurredAt: now,
          },
        },
      },
      { session, runValidators: true },
    );

    if (result.matchedCount !== 1) {
      throw new Error('Membership not found in the active business.');
    }
  }
}
