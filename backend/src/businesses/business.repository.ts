import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, type Types } from 'mongoose';

import { TrustedBusinessContext } from '../core/trusted-business-context';
import { BusinessStatus } from '../core/core.enums';
import { Business, BusinessDocument } from './business.schema';

@Injectable()
export class BusinessRepository {
  constructor(
    @InjectModel(Business.name)
    private readonly businessModel: Model<Business>,
  ) {}

  findById(
    context: TrustedBusinessContext,
    session?: ClientSession,
  ): Promise<BusinessDocument | null> {
    return this.businessModel
      .findOne({ _id: context.businessId })
      .session(session ?? null)
      .exec();
  }

  findActiveBySlug(slug: string): Promise<BusinessDocument | null> {
    return this.businessModel
      .findOne({ slug: slug.toLowerCase(), status: BusinessStatus.Active })
      .exec();
  }

  findActiveByIds(
    ids: Types.ObjectId[],
    session?: ClientSession,
  ): Promise<BusinessDocument[]> {
    return this.businessModel
      .find({ _id: { $in: ids }, status: BusinessStatus.Active })
      .session(session ?? null)
      .exec();
  }

  async incrementOwnerChangeVersion(
    businessId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.businessModel.updateOne(
      { _id: businessId },
      { $inc: { ownerChangeVersion: 1 } },
      { session },
    );

    if (result.matchedCount !== 1) {
      throw new Error('Business not found.');
    }
  }
}
