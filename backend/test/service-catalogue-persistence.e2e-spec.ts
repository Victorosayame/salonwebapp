import mongoose, { Types, type Connection } from 'mongoose';
import type { AuthenticatedContext } from '../src/auth/auth.types';
import { Business, BusinessSchema } from '../src/businesses/business.schema';
import { MembershipRole } from '../src/core/core.enums';
import {
  migrationCollection,
  probeTransactions,
  type MigrationRecord,
} from '../src/database/migration-record';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { CatalogueService } from '../src/services/catalogue.service';
import {
  CatalogueServiceRecord,
  CatalogueServiceSchema,
} from '../src/services/service.schema';
import { isolatedTestDatabaseName } from './test-database-name';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('An authorized test URI is required.');

(uri ? describe : describe.skip)('catalogue retaining Atlas', () => {
  const actor = {
    userId: new Types.ObjectId(),
    businessId: new Types.ObjectId(),
    roles: [MembershipRole.Owner],
  } as AuthenticatedContext;
  const other = {
    ...actor,
    businessId: new Types.ObjectId(),
    roles: [MembershipRole.Manager],
  };
  const fixtureIds = [actor.businessId, other.businessId];
  let connection: Connection;
  let db: NonNullable<Connection['db']>;
  let catalogue: CatalogueService;
  let ledgerAfterMigration: unknown;
  let ownsFixtures = false;
  const ledger = () =>
    db
      .collection<MigrationRecord>(migrationCollection)
      .find()
      .sort({ migrationId: 1 })
      .toArray();

  beforeAll(async () => {
    const expected = 'salon_test_002';
    if (
      !uri ||
      process.env.AUTH_PERSISTENCE_TEST_DATABASE !== expected ||
      isolatedTestDatabaseName(uri) !== expected ||
      new mongoose.mongo.MongoClient(uri).options.dbName !== expected ||
      (process.env.MONGODB_URI &&
        new mongoose.mongo.MongoClient(process.env.MONGODB_URI).options
          .dbName === expected)
    )
      throw new Error('Use only the exact authorized retaining test database.');
    connection = mongoose.createConnection(uri, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 10000,
    });
    try {
      await connection.asPromise();
    } catch {
      throw new Error(
        'Could not connect to the authorized retaining database.',
      );
    }
    if (connection.db?.databaseName !== expected)
      throw new Error('Wrong connected test target.');
    db = connection.db;
    expect(
      await deployDatabaseIndexes(
        db,
        'verify',
        'catalogue-preflight',
        'auth-baseline',
      ),
    ).toEqual({ verified: 39, created: 0 });
    const before = await ledger();
    expect(
      before
        .slice(0, 2)
        .map(({ migrationId, checksum }) => [migrationId, checksum]),
    ).toEqual([
      [
        '0001-core-indexes',
        '9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc',
      ],
      [
        '0002-auth-indexes',
        'e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870',
      ],
    ]);
    expect(before.slice(0, 3).map(({ migrationId }) => migrationId)).toEqual(
      before.length === 2
        ? ['0001-core-indexes', '0002-auth-indexes']
        : [
            '0001-core-indexes',
            '0002-auth-indexes',
            '0003-services-staff-schedules',
          ],
    );
    await probeTransactions(connection);
    const applied = await deployDatabaseIndexes(
      db,
      'create',
      'catalogue-test',
      'catalogue-baseline',
    );
    expect(applied.verified).toBe(42);
    expect(applied.created).toBeLessThanOrEqual(before.length === 2 ? 3 : 0);
    ledgerAfterMigration = await ledger();
    expect((await ledger()).slice(0, 2)).toEqual(before.slice(0, 2));
    expect(
      await deployDatabaseIndexes(
        db,
        'create',
        'catalogue-replay',
        'catalogue-baseline',
      ),
    ).toEqual({ verified: 42, created: 0 });
    const businesses = connection.model(Business.name, BusinessSchema);
    catalogue = new CatalogueService(
      businesses,
      connection.model(CatalogueServiceRecord.name, CatalogueServiceSchema),
      connection,
    );
    ownsFixtures = true;
    for (const id of fixtureIds) {
      await businesses.create({
        _id: id,
        name: 'Fictional catalogue fixture',
        slug: 'catalogue-' + id.toHexString(),
        contact: { phoneE164: '+2348012345678' },
        openingHours: Array.from({ length: 7 }, (_, day) => ({
          isoWeekday: day + 1,
          intervals: [],
        })),
      });
    }
  }, 180_000);

  afterAll(async () => {
    try {
      if (ownsFixtures) {
        await db
          .collection('services')
          .deleteMany({ businessId: { $in: fixtureIds } });
        await db
          .collection('businesses')
          .deleteMany({ _id: { $in: fixtureIds } });
        expect(
          await db
            .collection('services')
            .countDocuments({ businessId: { $in: fixtureIds } }),
        ).toBe(0);
        expect(
          await db
            .collection('businesses')
            .countDocuments({ _id: { $in: fixtureIds } }),
        ).toBe(0);
        expect(
          await deployDatabaseIndexes(
            db,
            'verify',
            'catalogue-postflight',
            'catalogue-baseline',
          ),
        ).toEqual({ verified: 42, created: 0 });
        expect(await ledger()).toEqual(ledgerAfterMigration);
      }
    } finally {
      await connection?.close();
    }
  }, 180_000);

  it('persists priced services, isolates tenants and preserves ids across lifecycle edits (AC-01, AC-03, AC-12)', async () => {
    const category = await catalogue.writeCategory(actor, {
      name: 'Haircuts',
      slug: 'haircuts',
    });
    const input = {
      categoryId: category.id,
      priceKobo: 300000,
      name: 'Classic haircut',
      slug: 'classic-cut',
    };
    const created = await catalogue.writeService(actor, input);
    expect(created).toMatchObject({ priceKobo: 300000, currency: 'NGN' });
    expect(created).not.toHaveProperty('createdByUserId');
    await expect(catalogue.writeService(other, input)).rejects.toMatchObject({
      status: 404,
    });
    await expect(catalogue.getService(other, created.id)).rejects.toMatchObject(
      { status: 404 },
    );
    await expect(catalogue.writeService(actor, input)).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      catalogue.writeCategory(
        actor,
        { isActive: false },
        category.id,
        '"category-1"',
      ),
    ).rejects.toMatchObject({ status: 409 });
    const inactive = await catalogue.writeService(
      actor,
      { isActive: false },
      created.id,
      '"service-1"',
    );
    expect(inactive).toMatchObject({
      id: created.id,
      isActive: false,
      version: 2,
    });
    const archived = await catalogue.writeCategory(
      actor,
      { isActive: false },
      category.id,
      '"category-1"',
    );
    expect(archived).toMatchObject({ id: category.id, isActive: false });
    await expect(
      catalogue.writeService(
        actor,
        { isActive: true },
        created.id,
        '"service-2"',
      ),
    ).rejects.toMatchObject({ status: 409 });
    await catalogue.writeCategory(
      actor,
      { isActive: true },
      category.id,
      '"category-2"',
    );
    await expect(
      catalogue.writeService(
        actor,
        { isActive: true },
        created.id,
        '"service-2"',
      ),
    ).resolves.toMatchObject({ id: created.id, isActive: true, version: 3 });
  });

  it('allows only one concurrent update with the same version (AC-03, AC-12)', async () => {
    const category = await catalogue.writeCategory(other, {
      name: 'Styling',
      slug: 'styling',
    });
    const outcomes = await Promise.allSettled([
      catalogue.writeCategory(
        other,
        { name: 'Hair styling' },
        category.id,
        '"category-1"',
      ),
      catalogue.writeCategory(
        other,
        { name: 'Hair design' },
        category.id,
        '"category-1"',
      ),
    ]);
    expect(
      outcomes.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    const failure = outcomes.find((result) => result.status === 'rejected');
    expect(failure).toMatchObject({ reason: { status: 409 } });
    expect((await catalogue.listCategories(other, {})).items).toEqual([
      expect.objectContaining({ id: category.id, version: 2 }),
    ]);
  });
});
