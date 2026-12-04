import { jest } from '@jest/globals';
import { type ClientSession, type Model, Types } from 'mongoose';

import { MembershipRole, MembershipStatus } from '../core/core.enums';
import { Membership } from './membership.schema';
import { MembershipRepository } from './membership.repository';

describe('MembershipRepository', () => {
  it('always includes trusted business scope when reading by id (covers: AC-6)', async () => {
    const exec = jest.fn<() => Promise<null>>().mockResolvedValue(null);
    const session = jest.fn(() => ({ exec }));
    const findOne = jest.fn(() => ({ session }));
    const repository = new MembershipRepository({
      findOne,
    } as unknown as Model<Membership>);
    const businessId = new Types.ObjectId();
    const membershipId = new Types.ObjectId();

    await repository.findById({ businessId }, membershipId);

    expect(findOne).toHaveBeenCalledWith({
      _id: membershipId,
      businessId,
    });
  });

  it('always includes trusted business scope when reading by user (covers: AC-6)', async () => {
    const exec = jest.fn<() => Promise<null>>().mockResolvedValue(null);
    const session = jest.fn(() => ({ exec }));
    const findOne = jest.fn(() => ({ session }));
    const repository = new MembershipRepository({
      findOne,
    } as unknown as Model<Membership>);
    const businessId = new Types.ObjectId();
    const userId = new Types.ObjectId();

    await repository.findByUser({ businessId }, userId);

    expect(findOne).toHaveBeenCalledWith({ businessId, userId });
  });

  it.each(Object.values(MembershipRole))(
    'revokes %s in place with scoped append-only history (covers: AC-6, AC-8, AC-10)',
    async (role) => {
      const updateOne = jest.fn<
        (filter: object, update: object) => Promise<{ matchedCount: number }>
      >(() => Promise.resolve({ matchedCount: 1 }));
      const repository = new MembershipRepository({
        updateOne,
      } as unknown as Model<Membership>);
      const businessId = new Types.ObjectId();
      const membershipId = new Types.ObjectId();
      const actorUserId = new Types.ObjectId();
      const session = {} as ClientSession;

      await repository.appendAuthorizationChange(
        { businessId },
        membershipId,
        { roles: [role], status: MembershipStatus.Active },
        { roles: [role], status: MembershipStatus.Revoked },
        actorUserId,
        'MEMBERSHIP_REVOKED',
        session,
      );

      const [filter, update] = updateOne.mock.calls[0];
      expect(filter).toEqual({ _id: membershipId, businessId });
      expect(update).toMatchObject({
        $set: { roles: [role], status: MembershipStatus.Revoked },
        $push: {
          history: {
            previousRoles: [role],
            previousStatus: MembershipStatus.Active,
            nextRoles: [role],
            nextStatus: MembershipStatus.Revoked,
            actorUserId,
            reasonCode: 'MEMBERSHIP_REVOKED',
          },
        },
      });
      expect(update).toHaveProperty('$push.history.occurredAt');
      expect(update).toHaveProperty('$push.history.eventId');
      expect(update).not.toHaveProperty('$set.history');
      expect(update).not.toHaveProperty('$set._id');
    },
  );
});
