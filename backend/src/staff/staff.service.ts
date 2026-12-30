import { assertAppointmentImpact } from '../appointments/appointment-impact';
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types, mongo } from 'mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { authError } from '../auth/auth.errors';
import type { AuthenticatedContext } from '../auth/auth.types';
import { Business } from '../businesses/business.schema';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import { Membership } from '../memberships/membership.schema';
import { CatalogueServiceRecord, isImageUrl } from '../services/service.schema';
import { User } from '../users/user.schema';
import { UserRepository } from '../users/user.repository';
import type {
  StaffAssignmentInput,
  StaffFields,
  StaffPatch,
  StaffQuery,
} from './staff.dto';
import {
  assignmentLimit,
  StaffProfile,
  validDuration,
} from './staff-profile.schema';

export const staffTag = (version: number) => `"staff-profile-${version}"`;
export const staffBadInput = () =>
  authError(400, 'INVALID_STAFF_INPUT', 'Invalid staff input.');
export const staffNotFound = () =>
  authError(404, 'STAFF_RESOURCE_NOT_FOUND', 'Staff resource not found.');
const conflict = (code: string, message: string) =>
  authError(409, code, message);

export function staffPage(cursor?: string) {
  if (cursor === undefined) return {};
  const decoded = Buffer.from(cursor, 'base64url').toString();
  const match = /^(\d+):([a-f0-9]{24})$/.exec(decoded);
  if (
    !match ||
    Buffer.from(decoded).toString('base64url') !== cursor ||
    !Number.isSafeInteger(Number(match[1]))
  )
    throw authError(400, 'INVALID_CURSOR', 'Invalid cursor.');
  const order = Number(match[1]);
  return {
    $or: [
      { sortOrder: { $gt: order } },
      { sortOrder: order, _id: { $gt: new Types.ObjectId(match[2]) } },
    ],
  };
}

export function staffList<
  T extends { _id: Types.ObjectId; sortOrder: number },
  V,
>(rows: T[], limit: number, map: (row: T) => V) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items: items.map(map),
    nextCursor:
      last && rows.length > limit
        ? Buffer.from(`${last.sortOrder}:${last._id.toHexString()}`).toString(
            'base64url',
          )
        : null,
  };
}

function view(row: StaffProfile) {
  return {
    id: row._id.toHexString(),
    displayName: row.displayName,
    slug: row.slug,
    bio: row.bio,
    specialties: row.specialties,
    imageUrl: row.imageUrl,
    sortOrder: row.sortOrder,
    status: row.status,
    version: row.version,
    deactivatedAt: row.deactivatedAt?.toISOString() ?? null,
    serviceAssignments: row.serviceAssignments.map((item) => ({
      id: item._id.toHexString(),
      serviceId: item.serviceId.toHexString(),
      durationMinutes: item.durationMinutes,
      isActive: item.isActive,
      version: item.version,
      deactivatedAt: item.deactivatedAt?.toISOString() ?? null,
    })),
  };
}

@Injectable()
export class StaffService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(StaffProfile.name)
    private readonly profiles: Model<StaffProfile>,
    private readonly users: UserRepository,
  ) {}

  private async business(actor: AuthenticatedContext, session?: ClientSession) {
    if (
      !actor.roles.some(
        (role) =>
          role === MembershipRole.Owner || role === MembershipRole.Manager,
      )
    )
      throw authError(
        403,
        'STAFF_FORBIDDEN',
        'Staff management is restricted.',
      );
    const model = this.connection.model<Business>(Business.name);
    const filter = { _id: actor.businessId, status: BusinessStatus.Active };
    const business = session
      ? await model
          .findOneAndUpdate(
            filter,
            { $inc: { catalogueWriteVersion: 1 } },
            { session, timestamps: false, returnDocument: 'after' },
          )
          .exec()
      : await model.findOne(filter).exec();
    if (!business) throw staffNotFound();
    return business;
  }

  async list(actor: AuthenticatedContext, query: StaffQuery) {
    const business = await this.business(actor);
    if (query.isActive !== undefined) throw staffBadInput();
    const limit = Number(query.limit ?? 25);
    const rows = await this.profiles
      .find({
        businessId: business._id,
        ...(query.status && { status: query.status }),
        ...staffPage(query.cursor),
      })
      .sort({ sortOrder: 1, _id: 1 })
      .limit(limit + 1)
      .exec();
    return staffList(rows, limit, view);
  }

  async detail(actor: AuthenticatedContext, id: string) {
    const business = await this.business(actor);
    const row = await this.profiles
      .findOne({ businessId: business._id, _id: id })
      .exec();
    if (!row) throw staffNotFound();
    return view(row);
  }

  async write(
    actor: AuthenticatedContext,
    input: StaffPatch,
    id?: string,
    tag?: string,
  ) {
    if (
      (!id && (!input.displayName || !input.slug || input.status)) ||
      !Object.values(input).some((value) => value !== undefined)
    )
      throw staffBadInput();
    try {
      return await runTransactionWithRetry(this.connection, async (session) => {
        const business = await this.business(actor, session);
        const row = id
          ? await this.profileVersion(business._id, id, tag, session)
          : new this.profiles({
              businessId: business._id,
              createdByUserId: actor.userId,
            });
        const { status, ...fields } = input;
        this.applyFields(row, fields);
        if (status && status !== row.status) {
          if (row.status === 'PENDING')
            throw conflict(
              'STAFF_ONBOARDING_REQUIRED',
              'Complete staff onboarding first.',
            );
          if (status === 'ACTIVE')
            await this.requireActiveAccount(row, session);
          if (status === 'INACTIVE')
            await assertAppointmentImpact(
              this.connection,
              business,
              session,
              row._id,
              undefined,
              true,
            );
          row.status = status;
          row.deactivatedAt = status === 'INACTIVE' ? new Date() : null;
        }
        row.updatedByUserId = actor.userId;
        if (id) row.version++;
        await row.save({ session });
        return view(row);
      });
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000)
        throw conflict(
          'STAFF_SLUG_CONFLICT',
          'The staff slug is already in use.',
        );
      throw error;
    }
  }

  async assign(
    actor: AuthenticatedContext,
    id: string,
    serviceId: string,
    input: StaffAssignmentInput,
    tag?: string,
  ) {
    if (!validDuration(input.durationMinutes)) throw staffBadInput();
    return runTransactionWithRetry(this.connection, async (session) => {
      const business = await this.business(actor, session);
      const row = await this.profileVersion(business._id, id, tag, session);
      const service = await this.connection
        .model<CatalogueServiceRecord>(CatalogueServiceRecord.name)
        .findOne({ businessId: business._id, _id: serviceId })
        .session(session)
        .exec();
      if (!service) throw staffNotFound();
      const current = row.serviceAssignments.find((item) =>
        item.serviceId.equals(serviceId),
      );
      const isActive = input.isActive ?? true;
      if (
        isActive &&
        (!service.isActive ||
          !business.serviceCategories.some(
            (category) =>
              category._id.equals(service.categoryId) && category.isActive,
          ))
      )
        throw conflict(
          'STAFF_SERVICE_INACTIVE',
          'An active service and category are required.',
        );
      if (
        !current &&
        (!isActive || row.serviceAssignments.length >= assignmentLimit)
      )
        throw conflict(
          'STAFF_ASSIGNMENT_CONFLICT',
          'The assignment cannot be added.',
        );
      const now = new Date();
      const next = {
        _id: current?._id ?? new Types.ObjectId(),
        serviceId: service._id,
        durationMinutes: input.durationMinutes,
        isActive,
        deactivatedAt: isActive ? null : (current?.deactivatedAt ?? now),
        version: (current?.version ?? 0) + 1,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      };
      row.serviceAssignments = current
        ? row.serviceAssignments.map((item) => (item === current ? next : item))
        : [...row.serviceAssignments, next];
      row.version++;
      row.updatedByUserId = actor.userId;
      await row.save({ session });
      return view(row);
    });
  }

  private applyFields(row: StaffProfile, fields: StaffFields) {
    if (fields.imageUrl && !isImageUrl(fields.imageUrl)) throw staffBadInput();
    const specialties = fields.specialties?.map((value) => value.trim());
    if (
      specialties &&
      (specialties.some((value) => !value) ||
        new Set(specialties).size !== specialties.length)
    )
      throw staffBadInput();
    for (const key of [
      'displayName',
      'slug',
      'bio',
      'imageUrl',
      'sortOrder',
    ] as const) {
      const value = fields[key];
      if (value !== undefined)
        (row as StaffProfile & { set(key: string, value: unknown): void }).set(
          key,
          value,
        );
    }
    if (specialties) row.specialties = specialties;
  }

  private async profileVersion(
    businessId: Types.ObjectId,
    id: string,
    tag: string | undefined,
    session: ClientSession,
  ) {
    if (!tag || !/^"staff-profile-[1-9][0-9]*"$/.test(tag))
      throw staffBadInput();
    const row = await this.profiles
      .findOne({ businessId, _id: id })
      .session(session)
      .exec();
    if (!row) throw staffNotFound();
    if (tag !== staffTag(row.version))
      throw conflict(
        'STAFF_PROFILE_VERSION_CONFLICT',
        'The staff profile changed.',
      );
    return row;
  }

  private async requireActiveAccount(
    row: StaffProfile,
    session: ClientSession,
  ) {
    const member = await this.connection
      .model<Membership>(Membership.name)
      .findOne({
        businessId: row.businessId,
        staffProfileId: row._id,
        roles: MembershipRole.Staff,
        status: MembershipStatus.Active,
      })
      .session(session)
      .exec();
    const account =
      member &&
      (await this.connection
        .model<User>(User.name)
        .exists({
          _id: member.userId,
          status: UserStatus.Active,
          emailNormalized: { $type: 'string' },
          emailVerifiedAt: { $type: 'date' },
          passwordHash: { $type: 'string' },
        })
        .session(session)
        .exec());
    if (
      !account ||
      !(await this.users.lockActiveIdentity(account._id, session))
    )
      throw conflict(
        'STAFF_ONBOARDING_REQUIRED',
        'An active verified staff account is required.',
      );
  }
}
