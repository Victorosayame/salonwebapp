import { jest } from '@jest/globals';
import { Types, type Connection, type Model } from 'mongoose';
import type { AuthenticatedContext } from '../auth/auth.types';
import { Business } from '../businesses/business.schema';
import { MembershipRole } from '../core/core.enums';
import { Membership } from '../memberships/membership.schema';
import type { UserRepository } from '../users/user.repository';
import { User } from '../users/user.schema';
import type { StaffProfile } from './staff-profile.schema';
import { StaffService } from './staff.service';

describe('staff profile reactivation', () => {
  it.each([true, false])(
    'saves only after acquiring the active identity write (acquired: %s)',
    async (identityActive) => {
      const businessId = new Types.ObjectId();
      const userId = new Types.ObjectId();
      const writes: string[] = [];
      const profile = {
        _id: new Types.ObjectId(),
        status: 'INACTIVE',
        version: 1,
        serviceAssignments: [],
        save: jest.fn(() => {
          writes.push('profile');
          return Promise.resolve();
        }),
      };
      const query = <T>(value: T) => ({
        session: () => ({ exec: () => Promise.resolve(value) }),
      });
      const session = {
        withTransaction: <T>(work: () => Promise<T>) => work(),
        endSession: () => Promise.resolve(),
      };
      const lookup = {
        [Business.name]: {
          findOneAndUpdate: () => ({
            exec: () => {
              writes.push('business');
              return Promise.resolve({ _id: businessId });
            },
          }),
        },
        [Membership.name]: { findOne: () => query({ userId }) },
        [User.name]: { exists: () => query({ _id: userId }) },
      };
      const connection = {
        startSession: () => Promise.resolve(session),
        model: (name: string) => lookup[name],
      } as unknown as Connection;
      const profiles = {
        findOne: () => query(profile),
      } as unknown as Model<StaffProfile>;
      const lockActiveIdentity = jest.fn(() => {
        writes.push('user');
        return Promise.resolve(identityActive);
      });
      const users = { lockActiveIdentity } as unknown as UserRepository;
      const actor = {
        businessId,
        userId: new Types.ObjectId(),
        roles: [MembershipRole.Owner],
      } as AuthenticatedContext;
      const result = new StaffService(connection, profiles, users).write(
        actor,
        { status: 'ACTIVE' },
        profile._id.toHexString(),
        '"staff-profile-1"',
      );

      if (identityActive) {
        await expect(result).resolves.toMatchObject({
          id: profile._id.toHexString(),
          status: 'ACTIVE',
          version: 2,
        });
        expect(writes).toEqual(['business', 'user', 'profile']);
      } else {
        await expect(result).rejects.toMatchObject({
          response: { code: 'STAFF_ONBOARDING_REQUIRED' },
        });
        expect(writes).toEqual(['business', 'user']);
        expect(profile).toMatchObject({ status: 'INACTIVE', version: 1 });
      }
      expect(lockActiveIdentity).toHaveBeenCalledWith(userId, session);
    },
  );
});
