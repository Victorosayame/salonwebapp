import { jest } from '@jest/globals';
import { type ClientSession, type Model, Types } from 'mongoose';

import { UserStatus } from '../core/core.enums';
import { UserRepository } from './user.repository';
import type { User } from './user.schema';

describe('UserRepository', () => {
  it('deactivates in place without replacing the identity (covers: AC-8 core invariant)', async () => {
    const updateOne = jest.fn(() => Promise.resolve({ matchedCount: 1 }));
    const repository = new UserRepository({
      updateOne,
    } as unknown as Model<User>);
    const userId = new Types.ObjectId();
    const session = {} as ClientSession;

    await repository.updateStatus(userId, UserStatus.Deactivated, session);

    expect(updateOne).toHaveBeenCalledWith(
      { _id: userId },
      { $set: { status: UserStatus.Deactivated }, $inc: { __v: 1 } },
      { session, runValidators: true },
    );
  });
});
