import { jest } from '@jest/globals';
import { type Connection, Types } from 'mongoose';

import { BusinessRepository } from '../businesses/business.repository';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from './core.enums';
import { MembershipRepository } from '../memberships/membership.repository';
import { UserRepository } from '../users/user.repository';
import { OwnershipLifecycleService } from './ownership-lifecycle.service';

function transactionConnection(): Connection {
  return {
    startSession: jest.fn(() =>
      Promise.resolve({
        withTransaction: (work: () => Promise<void>) => work(),
        endSession: jest.fn(() => Promise.resolve()),
      }),
    ),
  } as unknown as Connection;
}

describe('OwnershipLifecycleService', () => {
  const businessId = new Types.ObjectId();
  const ownerUserId = new Types.ObjectId();
  const ownerMembershipId = new Types.ObjectId();

  function createService(overrides?: {
    remainingOwners?: number;
    targetUserStatus?: UserStatus;
  }) {
    const membership = {
      _id: ownerMembershipId,
      businessId,
      userId: ownerUserId,
      roles: [MembershipRole.Owner],
      status: MembershipStatus.Active,
    };
    const businesses = {
      findById: jest.fn(() =>
        Promise.resolve({ status: BusinessStatus.Active }),
      ),
      incrementOwnerChangeVersion: jest.fn(() => Promise.resolve()),
    } as unknown as BusinessRepository;
    const memberships = {
      findById: jest.fn(() => Promise.resolve(membership)),
      findByUser: jest.fn(() => Promise.resolve(membership)),
      countOtherActiveOwners: jest.fn(() =>
        Promise.resolve(overrides?.remainingOwners ?? 0),
      ),
      appendAuthorizationChange: jest.fn(() => Promise.resolve()),
      findOwnerMembershipsForUser: jest.fn(() => Promise.resolve([membership])),
    };
    const users = {
      findById: jest.fn(() => Promise.resolve({ status: UserStatus.Active })),
      lockActiveIdentity: jest.fn(() =>
        Promise.resolve(
          (overrides?.targetUserStatus ?? UserStatus.Active) ===
            UserStatus.Active,
        ),
      ),
      updateStatus: jest.fn(() => Promise.resolve()),
    } as unknown as UserRepository;

    return {
      service: new OwnershipLifecycleService(
        transactionConnection(),
        businesses,
        memberships as unknown as MembershipRepository,
        users,
      ),
      businesses,
      memberships,
      users,
    };
  }

  it('rejects removal of the last active owner (covers: AC-4)', async () => {
    const { service, memberships } = createService();

    await expect(
      service.changeMembershipAuthorization(
        { businessId },
        ownerMembershipId,
        ownerUserId,
        {
          roles: [MembershipRole.Manager],
          status: MembershipStatus.Active,
          reasonCode: 'OWNER_ROLE_REMOVED',
        },
      ),
    ).rejects.toThrow('An active business must retain an active owner.');
    expect(memberships.appendAuthorizationChange).not.toHaveBeenCalled();
  });

  it('appends prior and next authorization when another owner remains (covers: AC-10)', async () => {
    const { service, memberships } = createService({ remainingOwners: 1 });

    await service.changeMembershipAuthorization(
      { businessId },
      ownerMembershipId,
      ownerUserId,
      {
        roles: [MembershipRole.Manager],
        status: MembershipStatus.Active,
        reasonCode: 'OWNER_ROLE_REMOVED',
      },
    );

    expect(memberships.appendAuthorizationChange).toHaveBeenCalledWith(
      { businessId },
      ownerMembershipId,
      { roles: [MembershipRole.Owner], status: MembershipStatus.Active },
      { roles: [MembershipRole.Manager], status: MembershipStatus.Active },
      ownerUserId,
      'OWNER_ROLE_REMOVED',
      expect.anything(),
    );
  });

  it.each([MembershipStatus.Suspended, MembershipStatus.Revoked])(
    'requires another active owner to move an owner to %s (covers: AC-4)',
    async (status) => {
      const { service, memberships } = createService({ remainingOwners: 1 });
      const change = {
        roles: [MembershipRole.Owner],
        status,
        reasonCode: 'OWNER_STATUS_CHANGE',
      };
      await expect(
        service.changeMembershipAuthorization(
          { businessId },
          ownerMembershipId,
          ownerUserId,
          change,
        ),
      ).rejects.toThrow(
        'Another active owner must suspend or revoke an owner.',
      );
      expect(memberships.appendAuthorizationChange).not.toHaveBeenCalled();

      const otherOwner = new Types.ObjectId();
      memberships.findByUser.mockResolvedValueOnce({
        _id: new Types.ObjectId(),
        businessId,
        userId: otherOwner,
        roles: [MembershipRole.Owner],
        status: MembershipStatus.Active,
      });
      await expect(
        service.changeMembershipAuthorization(
          { businessId },
          ownerMembershipId,
          otherOwner,
          change,
        ),
      ).resolves.toBeUndefined();
      expect(memberships.appendAuthorizationChange).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects active membership for an inactive user (covers: AC-3)', async () => {
    const { service } = createService({
      remainingOwners: 1,
      targetUserStatus: UserStatus.Deactivated,
    });

    await expect(
      service.changeMembershipAuthorization(
        { businessId },
        ownerMembershipId,
        ownerUserId,
        {
          roles: [MembershipRole.Owner],
          status: MembershipStatus.Active,
          reasonCode: 'OWNER_REFRESH',
        },
      ),
    ).rejects.toThrow('Only an active user can hold an active membership.');
  });

  it('blocks STAFF activation until same business staff profiles exist (covers: AC-3)', async () => {
    const { service } = createService({ remainingOwners: 1 });

    await expect(
      service.changeMembershipAuthorization(
        { businessId },
        ownerMembershipId,
        ownerUserId,
        {
          roles: [MembershipRole.Owner, MembershipRole.Staff],
          status: MembershipStatus.Active,
          reasonCode: 'ADD_STAFF',
        },
      ),
    ).rejects.toThrow('STAFF activation is unavailable until SPEC 0005');
  });

  it('rejects suspension of a global user who is the last owner (covers: AC-4)', async () => {
    const { service } = createService();

    await expect(
      service.changeUserStatus(ownerUserId, UserStatus.Suspended),
    ).rejects.toThrow(
      'A user status change cannot remove the last active owner.',
    );
  });
});
