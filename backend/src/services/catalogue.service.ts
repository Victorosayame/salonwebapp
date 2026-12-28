import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Types } from 'mongoose';
import type { ClientSession, Connection, Model } from 'mongoose';
import { authError } from '../auth/auth.errors';
import type { AuthenticatedContext } from '../auth/auth.types';
import { Business, ServiceCategory } from '../businesses/business.schema';
import { BusinessStatus, MembershipRole } from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import { trustedBusinessContext } from '../core/trusted-business-context';
import type {
  CatalogueQuery,
  CategoryDto,
  ServiceDto,
  ServiceQuery,
} from './catalogue.dto';
import {
  CatalogueServiceRecord,
  isBuffer,
  isImageUrl,
  validDeposit,
} from './service.schema';

const invalid = () =>
  authError(400, 'INVALID_CATALOGUE_INPUT', 'Invalid catalogue input.');
const notFound = () =>
  authError(404, 'CATALOGUE_NOT_FOUND', 'Catalogue resource not found.');
const conflict = (code: string, message: string) =>
  authError(409, code, message);

function ownerScope(actor: AuthenticatedContext) {
  if (
    !actor.roles.some(
      (role) =>
        role === MembershipRole.Owner || role === MembershipRole.Manager,
    )
  )
    throw authError(
      403,
      'CATALOGUE_FORBIDDEN',
      'Catalogue access is not permitted.',
    );
  return trustedBusinessContext(actor.businessId);
}

export function versionTag(resource: 'category' | 'service', version: number) {
  return `"${resource}-${version}"`;
}

function checkVersion(
  resource: 'category' | 'service',
  expected: string | undefined,
  version: number,
) {
  if (!expected || !new RegExp(`^"${resource}-[1-9][0-9]*"$`).test(expected))
    throw invalid();
  if (expected !== versionTag(resource, version))
    throw conflict(
      `${resource.toUpperCase()}_VERSION_CONFLICT`,
      'The resource has changed.',
    );
}

function readCursor(
  cursor: string | undefined,
  kind: string,
): { sort: number; id: Types.ObjectId } | undefined {
  if (cursor === undefined) return;
  const match = /^([a-z]+):(\d+):([a-f0-9]{24})$/.exec(
    Buffer.from(cursor, 'base64url').toString(),
  );
  if (
    !match ||
    match[1] !== kind ||
    !/^[A-Za-z0-9_-]+$/.test(cursor) ||
    Buffer.from(match[0]).toString('base64url') !== cursor ||
    !Number.isSafeInteger(Number(match[2])) ||
    (kind === 'service' && Number(match[2]) > 8.64e15)
  )
    throw authError(400, 'INVALID_CURSOR', 'Invalid cursor.');
  return { sort: Number(match[2]), id: new Types.ObjectId(match[3]) };
}

function page<T extends { _id: Types.ObjectId }>(
  rows: T[],
  limit: number,
  kind: string,
  sort: (row: T) => number,
) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      last && rows.length > limit
        ? Buffer.from(
            `${kind}:${sort(last)}:${last._id.toHexString()}`,
          ).toString('base64url')
        : null,
  };
}

function categoryView(row: ServiceCategory) {
  return {
    id: row._id.toHexString(),
    name: row.name,
    slug: row.slug,
    description: row.description,
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    deactivatedAt: row.deactivatedAt?.toISOString() ?? null,
    version: row.version,
  };
}

function serviceView(row: CatalogueServiceRecord, currency: 'NGN') {
  return {
    id: row._id.toHexString(),
    categoryId: row.categoryId.toHexString(),
    name: row.name,
    slug: row.slug,
    description: row.description,
    priceKobo: row.priceKobo,
    currency,
    bufferBeforeMinutes: row.bufferBeforeMinutes,
    bufferAfterMinutes: row.bufferAfterMinutes,
    imageUrls: row.imageUrls,
    depositPolicy: {
      mode: row.depositPolicy.mode,
      amountType: row.depositPolicy.amountType,
      amountValue: row.depositPolicy.amountValue,
    },
    sortOrder: row.sortOrder,
    isActive: row.isActive,
    deactivatedAt: row.deactivatedAt?.toISOString() ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class CatalogueService {
  constructor(
    @InjectModel(Business.name) private readonly businesses: Model<Business>,
    @InjectModel(CatalogueServiceRecord.name)
    private readonly services: Model<CatalogueServiceRecord>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  private async business(actor: AuthenticatedContext, session?: ClientSession) {
    const { businessId } = ownerScope(actor);
    const filter = { _id: businessId, status: BusinessStatus.Active };
    // Serialize category deactivation against service creation and reactivation.
    const business = session
      ? await this.businesses
          .findOneAndUpdate(
            filter,
            { $inc: { catalogueWriteVersion: 1 } },
            { session, returnDocument: 'after', timestamps: false },
          )
          .exec()
      : await this.businesses.findOne(filter).exec();
    if (!business) throw notFound();
    return business;
  }

  async listCategories(actor: AuthenticatedContext, query: CatalogueQuery) {
    const business = await this.business(actor);
    const cursor = readCursor(query.cursor, 'category');
    const compare = (a: string, b: string) => (a < b ? -1 : a === b ? 0 : 1);
    const rows = [...business.serviceCategories]
      .filter(
        (row) =>
          query.isActive === undefined ||
          row.isActive === (query.isActive === 'true'),
      )
      .filter(
        (row) =>
          !cursor ||
          row.sortOrder > cursor.sort ||
          (row.sortOrder === cursor.sort &&
            compare(row._id.toHexString(), cursor.id.toHexString()) > 0),
      )
      .sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          compare(a._id.toHexString(), b._id.toHexString()),
      );
    const result = page(
      rows,
      Number(query.limit ?? 25),
      'category',
      (row) => row.sortOrder,
    );
    return {
      items: result.items.map(categoryView),
      nextCursor: result.nextCursor,
    };
  }

  async writeCategory(
    actor: AuthenticatedContext,
    input: CategoryDto,
    id?: string,
    expected?: string,
  ) {
    if (
      id
        ? !Object.values(input).some((value) => value !== undefined)
        : !input.name || !input.slug || input.isActive !== undefined
    )
      throw invalid();
    return runTransactionWithRetry(this.connection, async (session) => {
      const business = await this.business(actor, session);
      const categories = business.serviceCategories;
      const current = id
        ? categories.find(({ _id }) => _id.equals(id))
        : undefined;
      if (id && !current) throw notFound();
      if (current) checkVersion('category', expected, current.version);
      if (
        input.slug &&
        categories.some((row) => row !== current && row.slug === input.slug)
      )
        throw conflict(
          'CATEGORY_SLUG_CONFLICT',
          'The category slug is already in use.',
        );
      if (
        current?.isActive &&
        input.isActive === false &&
        (await this.services
          .exists({
            businessId: business._id,
            categoryId: current._id,
            isActive: true,
          })
          .session(session))
      )
        throw conflict(
          'CATEGORY_HAS_ACTIVE_SERVICES',
          'Deactivate the category services first.',
        );
      const isActive = input.isActive ?? current?.isActive ?? true;
      const value: ServiceCategory = {
        _id: current?._id ?? new Types.ObjectId(),
        name: input.name ?? current?.name ?? '',
        slug: input.slug ?? current?.slug ?? '',
        description: input.description ?? current?.description ?? '',
        sortOrder: input.sortOrder ?? current?.sortOrder ?? 0,
        isActive,
        deactivatedAt: isActive ? null : (current?.deactivatedAt ?? new Date()),
        version: (current?.version ?? 0) + 1,
      };
      business.serviceCategories = current
        ? categories.map((row) => (row === current ? value : row))
        : [...categories, value];
      business.updatedByUserId = actor.userId;
      await business.save({ session });
      return categoryView(value);
    });
  }

  async listServices(actor: AuthenticatedContext, query: ServiceQuery) {
    const business = await this.business(actor);
    const { categoryId, isActive } = query;
    if (
      categoryId &&
      !business.serviceCategories.some(({ _id }) => _id.equals(categoryId))
    )
      throw notFound();
    const cursor = readCursor(query.cursor, 'service');
    const limit = Number(query.limit ?? 25);
    const rows = await this.services
      .find({
        businessId: business._id,
        ...(categoryId && { categoryId }),
        ...(isActive !== undefined && { isActive: isActive === 'true' }),
        ...(cursor && {
          $or: [
            { updatedAt: { $lt: new Date(cursor.sort) } },
            { updatedAt: new Date(cursor.sort), _id: { $lt: cursor.id } },
          ],
        }),
      })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(limit + 1)
      .exec();
    const result = page(rows, limit, 'service', (row) =>
      row.updatedAt.getTime(),
    );
    return {
      items: result.items.map((row) => serviceView(row, business.currency)),
      nextCursor: result.nextCursor,
    };
  }

  async getService(actor: AuthenticatedContext, id: string) {
    const business = await this.business(actor);
    const row = await this.services
      .findOne({ businessId: business._id, _id: id })
      .exec();
    if (!row) throw notFound();
    return serviceView(row, business.currency);
  }

  async writeService(
    actor: AuthenticatedContext,
    input: ServiceDto,
    id?: string,
    expected?: string,
  ) {
    if (
      id
        ? !Object.values(input).some((value) => value !== undefined)
        : !input.name ||
          !input.slug ||
          !input.categoryId ||
          input.priceKobo === undefined ||
          input.isActive !== undefined
    )
      throw invalid();
    try {
      return await runTransactionWithRetry(this.connection, async (session) => {
        const business = await this.business(actor, session);
        const row = id
          ? await this.services
              .findOne({ businessId: business._id, _id: id })
              .session(session)
              .exec()
          : new this.services({
              businessId: business._id,
              createdByUserId: actor.userId,
              depositPolicy: { mode: 'INHERIT' },
            });
        if (!row) throw notFound();
        if (id) checkVersion('service', expected, row.version);
        const { categoryId, depositPolicy, ...fields } = input;
        row.set(
          Object.fromEntries(
            Object.entries(fields).filter(([, value]) => value !== undefined),
          ),
        );
        if (categoryId) row.categoryId = new Types.ObjectId(categoryId);
        const category = business.serviceCategories.find(({ _id }) =>
          _id.equals(row.categoryId),
        );
        if (!category) throw notFound();
        if (row.isActive && !category.isActive)
          throw conflict('CATEGORY_INACTIVE', 'The category is inactive.');
        if (depositPolicy !== undefined) {
          if (!depositPolicy || Array.isArray(depositPolicy)) throw invalid();
          row.depositPolicy = {
            mode: depositPolicy.mode,
            amountType: depositPolicy.amountType ?? null,
            amountValue: depositPolicy.amountValue ?? null,
          };
        }
        if (
          !validDeposit(row.depositPolicy, row.priceKobo) ||
          !isBuffer(row.bufferBeforeMinutes) ||
          !isBuffer(row.bufferAfterMinutes) ||
          !row.imageUrls.every(isImageUrl)
        )
          throw invalid();
        row.deactivatedAt = row.isActive
          ? null
          : (row.deactivatedAt ?? new Date());
        row.updatedByUserId = actor.userId;
        if (id) row.version++;
        await row.save({ session });
        return serviceView(row, business.currency);
      });
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 11000
      )
        throw conflict(
          'SERVICE_SLUG_CONFLICT',
          'The service slug is already in use.',
        );
      throw error;
    }
  }
}
