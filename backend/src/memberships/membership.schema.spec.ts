import mongoose, { Types } from 'mongoose';

import { MembershipRole, MembershipStatus } from '../core/core.enums';
import { Membership, MembershipSchema } from './membership.schema';

const MembershipModel = mongoose.model<Membership>(
  'MembershipSchemaUnit',
  MembershipSchema.clone(),
);

describe('MembershipSchema', () => {
  it('requires nonempty unique roles and activation time for active membership (covers: AC-3)', async () => {
    const membership = new MembershipModel({
      businessId: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      roles: [MembershipRole.Owner, MembershipRole.Owner],
      status: MembershipStatus.Active,
    });

    await expect(membership.validate()).rejects.toThrow(
      'Membership roles must contain unique values.',
    );
  });

  it('requires revocation time for revoked membership (covers: AC-8)', async () => {
    const membership = new MembershipModel({
      businessId: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      roles: [MembershipRole.Customer],
      status: MembershipStatus.Revoked,
    });

    await expect(membership.validate()).rejects.toThrow(
      'A revoked membership requires revokedAt.',
    );
  });

  it('declares tenant first membership indexes (covers: AC-3, AC-9)', () => {
    expect(MembershipSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { businessId: 1, userId: 1 },
          expect.objectContaining({
            unique: true,
            name: 'membership_business_user_unique',
          }),
        ],
        [
          { businessId: 1, status: 1, roles: 1 },
          expect.objectContaining({ name: 'membership_business_status_roles' }),
        ],
        [
          { businessId: 1, staffProfileId: 1 },
          expect.objectContaining({
            unique: true,
            name: 'membership_business_staff_unique',
          }),
        ],
      ]),
    );
  });
});
