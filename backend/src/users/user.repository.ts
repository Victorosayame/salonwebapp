import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, type Types } from 'mongoose';

import { UserStatus } from '../core/core.enums';
import { User, UserDocument } from './user.schema';

@Injectable()
export class UserRepository {
  constructor(
    @InjectModel(User.name)
    private readonly userModel: Model<User>,
  ) {}

  findById(
    userId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findById(userId)
      .session(session ?? null)
      .exec();
  }

  findByNormalizedEmailForAuthentication(
    emailNormalized: string,
    session?: ClientSession,
  ): Promise<UserDocument | null> {
    return this.userModel
      .findOne({ emailNormalized })
      .select('+passwordHash')
      .session(session ?? null)
      .exec();
  }

  async recordSuccessfulLogin(
    userId: Types.ObjectId,
    at: Date,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.userModel.updateOne(
      { _id: userId, status: UserStatus.Active },
      { $set: { lastLoginAt: at } },
      { session },
    );
    if (result.matchedCount !== 1) throw new Error('User is not active.');
  }

  findForAuthenticationById(userId: Types.ObjectId, session?: ClientSession) {
    return this.userModel
      .findById(userId)
      .select('+passwordHash')
      .session(session ?? null)
      .exec();
  }

  async updateStatus(
    userId: Types.ObjectId,
    status: UserStatus,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.userModel.updateOne(
      { _id: userId },
      { $set: { status }, $inc: { __v: 1 } },
      { session, runValidators: true },
    );

    if (result.matchedCount !== 1) {
      throw new Error('User not found.');
    }
  }

  async lockActiveIdentity(
    userId: Types.ObjectId,
    session: ClientSession,
  ): Promise<boolean> {
    const result = await this.userModel.updateOne(
      { _id: userId, status: UserStatus.Active },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    return result.matchedCount === 1;
  }
}
