import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection, PipelineStage, Types } from 'mongoose';
import { Business } from '../businesses/business.schema';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import { CatalogueServiceRecord } from '../services/service.schema';
import { StaffProfile } from './staff-profile.schema';
import { staffList, staffNotFound, staffPage } from './staff.service';

type DirectoryServiceRow = Pick<
  CatalogueServiceRecord,
  | '_id'
  | 'slug'
  | 'name'
  | 'description'
  | 'priceKobo'
  | 'imageUrls'
  | 'sortOrder'
  | 'categoryId'
>;
type DirectoryStaffRow = Pick<
  StaffProfile,
  | '_id'
  | 'slug'
  | 'displayName'
  | 'bio'
  | 'specialties'
  | 'imageUrl'
  | 'sortOrder'
> & {
  offerings: (DirectoryServiceRow & { durationMinutes: number })[];
};

@Injectable()
export class DirectoryService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly config: ConfigService,
  ) {}

  private async business() {
    const slug = this.config.get<string>('DEFAULT_BUSINESS_SLUG');
    const business =
      slug &&
      (await this.connection
        .model<Business>(Business.name)
        .findOne({ slug, status: BusinessStatus.Active })
        .exec());
    if (!business) throw staffNotFound();
    return business;
  }

  private roster(
    businessId: Types.ObjectId,
    categoryIds: Types.ObjectId[],
  ): PipelineStage[] {
    return [
      {
        $match: {
          businessId,
          status: 'ACTIVE',
          'serviceAssignments.isActive': true,
        },
      },
      {
        $lookup: {
          from: 'memberships',
          localField: '_id',
          foreignField: 'staffProfileId',
          as: 'account',
          pipeline: [
            {
              $match: {
                businessId,
                roles: MembershipRole.Staff,
                status: MembershipStatus.Active,
              },
            },
            {
              $lookup: {
                from: 'users',
                localField: 'userId',
                foreignField: '_id',
                as: 'verified',
                pipeline: [
                  {
                    $match: {
                      status: UserStatus.Active,
                      emailNormalized: { $type: 'string' },
                      emailVerifiedAt: { $type: 'date' },
                      passwordHash: { $type: 'string' },
                    },
                  },
                  { $project: { _id: 1 } },
                ],
              },
            },
            { $match: { 'verified.0': { $exists: true } } },
            { $limit: 1 },
            { $project: { _id: 1 } },
          ],
        },
      },
      { $match: { 'account.0': { $exists: true } } },
      {
        $lookup: {
          from: 'services',
          localField: 'serviceAssignments.serviceId',
          foreignField: '_id',
          as: 'services',
          pipeline: [
            {
              $match: {
                businessId,
                isActive: true,
                categoryId: { $in: categoryIds },
              },
            },
            {
              $project: {
                slug: 1,
                name: 1,
                description: 1,
                priceKobo: 1,
                imageUrls: 1,
                sortOrder: 1,
                categoryId: 1,
              },
            },
          ],
        },
      },
      {
        $set: {
          offerings: {
            $map: {
              input: {
                $filter: {
                  input: '$services',
                  cond: {
                    $in: [
                      '$$this._id',
                      {
                        $map: {
                          input: {
                            $filter: {
                              input: '$serviceAssignments',
                              cond: '$$this.isActive',
                            },
                          },
                          in: '$$this.serviceId',
                        },
                      },
                    ],
                  },
                },
              },
              as: 'service',
              in: {
                $mergeObjects: [
                  '$$service',
                  {
                    durationMinutes: {
                      $let: {
                        vars: {
                          assignment: {
                            $first: {
                              $filter: {
                                input: '$serviceAssignments',
                                cond: {
                                  $eq: ['$$this.serviceId', '$$service._id'],
                                },
                              },
                            },
                          },
                        },
                        in: '$$assignment.durationMinutes',
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      },
      { $match: { 'offerings.0': { $exists: true } } },
      {
        $project: {
          slug: 1,
          displayName: 1,
          bio: 1,
          specialties: 1,
          imageUrl: 1,
          sortOrder: 1,
          offerings: 1,
        },
      },
    ];
  }

  async staff(slug?: string, cursor?: string, limit = 25) {
    const business = await this.business();
    const rows = await this.connection
      .model<StaffProfile>(StaffProfile.name)
      .aggregate<DirectoryStaffRow>([
        {
          $match: {
            businessId: business._id,
            ...(slug && { slug }),
            ...staffPage(cursor),
          },
        },
        ...this.roster(
          business._id,
          business.serviceCategories
            .filter((category) => category.isActive)
            .map(({ _id }) => _id),
        ),
        { $sort: { sortOrder: 1, _id: 1 } },
        { $limit: slug ? 1 : limit + 1 },
      ])
      .exec();
    const view = (row: DirectoryStaffRow) => ({
      id: row._id.toHexString(),
      slug: row.slug,
      displayName: row.displayName,
      bio: row.bio,
      specialties: row.specialties,
      imageUrl: row.imageUrl,
      bookingEligible: false,
      services: row.offerings.map((item) => ({
        id: item._id.toHexString(),
        slug: item.slug,
        name: item.name,
        priceKobo: item.priceKobo,
        currency: business.currency,
        durationMinutes: item.durationMinutes,
      })),
    });
    if (!slug) return staffList(rows, limit, view);
    if (!rows[0]) throw staffNotFound();
    return view(rows[0]);
  }

  async services(slug?: string, cursor?: string, limit = 25) {
    const business = await this.business();
    const activeCategories = business.serviceCategories.filter(
      (category) => category.isActive,
    );
    type PublicOffer = DirectoryServiceRow & {
      minDurationMinutes: number;
      maxDurationMinutes: number;
    };
    const categoryIds = activeCategories.map(({ _id }) => _id);
    const rows = await this.connection
      .model<StaffProfile>(StaffProfile.name)
      .aggregate<PublicOffer>([
        ...this.roster(business._id, categoryIds),
        { $unwind: '$offerings' },
        ...(slug ? [{ $match: { 'offerings.slug': slug } }] : []),
        {
          $group: {
            _id: '$offerings._id',
            service: { $first: '$offerings' },
            minDurationMinutes: { $min: '$offerings.durationMinutes' },
            maxDurationMinutes: { $max: '$offerings.durationMinutes' },
          },
        },
        {
          $replaceWith: {
            $mergeObjects: [
              '$service',
              {
                minDurationMinutes: '$minDurationMinutes',
                maxDurationMinutes: '$maxDurationMinutes',
              },
            ],
          },
        },
        { $match: staffPage(cursor) },
        { $sort: { sortOrder: 1, _id: 1 } },
        { $limit: slug ? 1 : limit + 1 },
      ])
      .exec();
    const view = (row: PublicOffer) => ({
      id: row._id.toHexString(),
      slug: row.slug,
      name: row.name,
      description: row.description,
      priceKobo: row.priceKobo,
      currency: business.currency,
      imageUrls: row.imageUrls,
      minDurationMinutes: row.minDurationMinutes,
      maxDurationMinutes: row.maxDurationMinutes,
      categorySlug: activeCategories.find((category) =>
        category._id.equals(row.categoryId),
      )?.slug,
    });
    if (!slug) return staffList(rows, limit, view);
    if (!rows[0]) throw staffNotFound();
    return view(rows[0]);
  }
}
