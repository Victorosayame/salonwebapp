import mongoose, { type Connection, type Model, Types } from 'mongoose';

import { BusinessRepository } from '../src/businesses/business.repository';
import { Business, BusinessSchema } from '../src/businesses/business.schema';
import { BusinessProvisioningService } from '../src/core/business-provisioning.service';
import {
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../src/core/core.enums';
import { OwnershipLifecycleService } from '../src/core/ownership-lifecycle.service';
import { MembershipRepository } from '../src/memberships/membership.repository';
import {
  Membership,
  MembershipSchema,
} from '../src/memberships/membership.schema';
import { UserRepository } from '../src/users/user.repository';
import { User, UserSchema } from '../src/users/user.schema';
import { manageCoreIndexes } from '../src/database/core-indexes';
import {
  migrationCollection,
  probeTransactions,
  type MigrationRecord,
} from '../src/database/migration-record';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { isolatedTestDatabaseName } from './test-database-name';
import {
  openRootAtlasConnection,
  rootAtlasTestDatabase,
} from './root-atlas-test-target';

const testUri = process.env.CORE_PERSISTENCE_TEST_MONGODB_URI;
const useRootAtlas = process.env.CORE_PERSISTENCE_USE_ROOT_ATLAS === '1';
const describeWithMongo = testUri || useRootAtlas ? describe : describe.skip;

const openingHours = Array.from({ length: 7 }, (_, index) => ({
  isoWeekday: index + 1,
  intervals: [],
}));

describeWithMongo('Core persistence integration', () => {
  let connection: Connection;
  let sourceConnection: Connection | undefined;
  let approvedDatabaseName: string | undefined;
  let BusinessModel: Model<Business>;
  let UserModel: Model<User>;
  let MembershipModel: Model<Membership>;
  let provisioning: BusinessProvisioningService;
  let ownership: OwnershipLifecycleService;
  let businesses: BusinessRepository;
  let memberships: MembershipRepository;
  let ownsRunLock = false;
  let ownsCoreCollections = false;
  const runLock = '__core_persistence_test_run';
  const coreCollections = [
    'businesses',
    'users',
    'memberships',
    migrationCollection,
  ];

  beforeAll(async () => {
    if (useRootAtlas && testUri) {
      throw new Error('Choose exactly one integration database source.');
    }
    if (!useRootAtlas && (!testUri || testUri === process.env.MONGODB_URI)) {
      throw new Error(
        'Set separate test credentials for a disposable salon_test_<runid> database.',
      );
    }

    approvedDatabaseName = useRootAtlas
      ? rootAtlasTestDatabase
      : isolatedTestDatabaseName(testUri ?? '');
    try {
      sourceConnection = useRootAtlas
        ? openRootAtlasConnection()
        : mongoose.createConnection(testUri ?? '', {
            autoIndex: false,
            autoCreate: false,
            serverSelectionTimeoutMS: 5_000,
          });
    } catch (error: unknown) {
      if (useRootAtlas) throw error;
      throw new Error('Invalid isolated MongoDB test configuration.');
    }
    await sourceConnection.asPromise().catch((error: unknown) => {
      if (
        error instanceof mongoose.mongo.MongoServerError &&
        (error.code === 18 || error.code === 8000)
      ) {
        throw new Error('Atlas rejected the configured database credentials.');
      }
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error.code === 'ECONNREFUSED' ||
          error.code === 'ENOTFOUND' ||
          error.code === 'ETIMEOUT')
      ) {
        throw new Error(
          'Could not resolve or reach Atlas. Check DNS and network access.',
        );
      }
      throw new Error(
        'Unable to connect to the isolated MongoDB test database.',
      );
    });
    if (
      useRootAtlas &&
      sourceConnection.db?.databaseName === approvedDatabaseName
    ) {
      throw new Error(
        'Refusing to test against the configured development database.',
      );
    }
    // Keep the original URI and authentication database. Only the test handle
    // has models, issues database commands, or participates in cleanup.
    connection = useRootAtlas
      ? sourceConnection.useDb(approvedDatabaseName)
      : sourceConnection;
    const db = connection.db;
    if (!db || db.databaseName !== approvedDatabaseName) {
      throw new Error(
        'The connected database does not match the approved test database.',
      );
    }
    const collections = await db
      .listCollections({}, { nameOnly: true })
      .toArray()
      .catch((error: unknown) => {
        if (
          error instanceof mongoose.mongo.MongoServerError &&
          error.code === 13
        ) {
          throw new Error(
            'MongoDB credentials lack listCollections permission on the isolated test database.',
          );
        }
        throw new Error(
          'Could not inspect the isolated test database before writing.',
        );
      });
    if (collections.length !== 0) {
      throw new Error('The integration suite requires an empty test database.');
    }
    // A second run racing the empty check cannot claim the same database.
    await db.createCollection(runLock);
    ownsRunLock = true;
    if (
      (await db.listCollections({}, { nameOnly: true }).toArray()).some(
        ({ name }) => name !== runLock,
      )
    ) {
      throw new Error('The test database changed during setup.');
    }
    ownsCoreCollections = true;
    try {
      await probeTransactions(connection);
    } catch {
      throw new Error(
        'The test deployment must support transactional writes and aborts.',
      );
    }
    await deployDatabaseIndexes(db, 'create', 'integration-test');
    BusinessModel = connection.model(Business.name, BusinessSchema);
    UserModel = connection.model(User.name, UserSchema);
    MembershipModel = connection.model(Membership.name, MembershipSchema);

    businesses = new BusinessRepository(BusinessModel);
    const users = new UserRepository(UserModel);
    memberships = new MembershipRepository(MembershipModel);
    provisioning = new BusinessProvisioningService(
      connection,
      BusinessModel,
      UserModel,
      MembershipModel,
    );
    ownership = new OwnershipLifecycleService(
      connection,
      businesses,
      memberships,
      users,
    );
  }, 60_000);

  afterEach(async () => {
    if (!BusinessModel || !UserModel || !MembershipModel) return;
    await Promise.all([
      BusinessModel.deleteMany({}),
      UserModel.deleteMany({}),
      MembershipModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    if (connection) {
      try {
        const db = connection.db;
        if (db && db.databaseName === approvedDatabaseName && ownsRunLock) {
          const collections = await db
            .listCollections({}, { nameOnly: true })
            .toArray();
          try {
            if (ownsCoreCollections) {
              for (const { name } of collections) {
                if (coreCollections.includes(name))
                  await db.dropCollection(name);
              }
            }
          } finally {
            await db.dropCollection(runLock);
          }
        }
      } finally {
        await sourceConnection?.close();
      }
    } else {
      await sourceConnection?.close();
    }
  }, 30_000);

  it('verifies all schema indexes and can reapply without creating duplicates (covers: AC-9)', async () => {
    const db = connection.db!;
    await expect(manageCoreIndexes(db, 'verify')).resolves.toEqual({
      created: 0,
      verified: 8,
    });
    await expect(manageCoreIndexes(db, 'create')).resolves.toEqual({
      created: 0,
      verified: 8,
    });
    await expect(
      deployDatabaseIndexes(db, 'verify', 'integration-test'),
    ).resolves.toEqual({
      created: 0,
      verified: 9,
    });
    await expect(
      deployDatabaseIndexes(db, 'create', 'integration-test'),
    ).resolves.toEqual({
      created: 0,
      verified: 9,
    });
    await probeTransactions(connection);
    const records = await db
      .collection<MigrationRecord>(migrationCollection)
      .find()
      .toArray();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      migrationId: '0001-core-indexes',
      appliedBy: 'integration-test',
    });
    expect(records[0].checksum).toMatch(/^[a-f0-9]{64}$/);
  });

  async function bootstrap(slug: string, phone: string) {
    return provisioning.bootstrap({
      business: {
        name: `Demo ${slug}`,
        slug,
        contact: {
          phoneE164: phone,
          email: null,
          whatsappE164: phone,
          address: {
            line1: null,
            line2: null,
            city: 'Lagos',
            state: 'Lagos',
            countryCode: 'NG',
          },
        },
        openingHours,
      },
      owner: {
        displayName: `Owner ${slug}`,
        phone,
      },
    });
  }

  it('creates a business and first active owner atomically (covers: AC-1, AC-3, AC-4)', async () => {
    const result = await bootstrap('first-salon', '08012345678');

    expect(result.business.ownerChangeVersion).toBe(0);
    expect(result.owner.phoneE164).toBe('+2348012345678');
    expect(result.membership).toMatchObject({
      businessId: result.business._id,
      userId: result.owner._id,
      roles: [MembershipRole.Owner],
      status: MembershipStatus.Active,
    });
    expect(result.membership.history).toHaveLength(1);
  });

  it('enforces identity, membership, and staff link uniqueness indexes (covers: AC-3, AC-9)', async () => {
    const result = await bootstrap('unique-salon', '08012345678');

    await expect(
      UserModel.create({
        displayName: 'Duplicate Identity',
        phoneE164: '08012345678',
      }),
    ).rejects.toMatchObject({ code: 11000 });
    await expect(
      MembershipModel.create({
        businessId: result.business._id,
        userId: result.owner._id,
        roles: [MembershipRole.Customer],
        status: MembershipStatus.Invited,
      }),
    ).rejects.toMatchObject({ code: 11000 });

    const staffProfileId = new Types.ObjectId();
    const firstUser = await UserModel.create({
      displayName: 'First Staff',
      emailNormalized: 'first@example.test',
    });
    await expect(
      UserModel.create({
        displayName: 'Duplicate Email',
        emailNormalized: 'FIRST@example.test',
      }),
    ).rejects.toMatchObject({ code: 11000 });
    const secondUser = await UserModel.create({
      displayName: 'Second Staff',
      emailNormalized: 'second@example.test',
    });
    await MembershipModel.create({
      businessId: result.business._id,
      userId: firstUser._id,
      roles: [MembershipRole.Customer],
      status: MembershipStatus.Invited,
      staffProfileId,
    });
    await expect(
      MembershipModel.create({
        businessId: result.business._id,
        userId: secondUser._id,
        roles: [MembershipRole.Customer],
        status: MembershipStatus.Invited,
        staffProfileId,
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('does not return a membership through another business context (covers: AC-6)', async () => {
    const first = await bootstrap('tenant-one', '08012345678');
    const second = await bootstrap('tenant-two', '08022345678');

    await expect(
      memberships.findById(
        { businessId: first.business._id },
        second.membership._id,
      ),
    ).resolves.toBeNull();
    await expect(
      ownership.changeMembershipAuthorization(
        { businessId: first.business._id },
        second.membership._id,
        first.owner._id,
        {
          roles: [MembershipRole.Manager],
          status: MembershipStatus.Active,
          reasonCode: 'OWNER_ROLE_REMOVED',
        },
      ),
    ).rejects.toThrow('Membership not found in the active business.');
    const untouched = await MembershipModel.findById(
      second.membership._id,
    ).orFail();
    expect(untouched.roles).toEqual([MembershipRole.Owner]);
  });

  it('rolls back the owner insert when the business slug conflicts (covers: AC-4)', async () => {
    await bootstrap('rollback-salon', '08012345678');
    await expect(
      bootstrap('rollback-salon', '08022345678'),
    ).rejects.toMatchObject({ code: 11000 });
    expect(await UserModel.exists({ phoneE164: '+2348022345678' })).toBeNull();
  });

  it('preserves prior and next authorization in append only history (covers: AC-10)', async () => {
    const result = await bootstrap('history-salon', '08012345678');
    const customer = await UserModel.create({
      displayName: 'Customer Example',
      emailNormalized: 'customer@example.test',
    });
    const customerMembership = await MembershipModel.create({
      businessId: result.business._id,
      userId: customer._id,
      roles: [MembershipRole.Customer],
      status: MembershipStatus.Active,
      activatedAt: new Date(),
    });

    await ownership.changeMembershipAuthorization(
      { businessId: result.business._id },
      customerMembership._id,
      result.owner._id,
      {
        roles: [MembershipRole.Manager],
        status: MembershipStatus.Active,
        reasonCode: 'PROMOTED_TO_MANAGER',
      },
    );

    const updated = await MembershipModel.findById(
      customerMembership._id,
    ).orFail();
    expect(updated.history.at(-1)).toMatchObject({
      previousRoles: [MembershipRole.Customer],
      previousStatus: MembershipStatus.Active,
      nextRoles: [MembershipRole.Manager],
      nextStatus: MembershipStatus.Active,
      actorUserId: result.owner._id,
      reasonCode: 'PROMOTED_TO_MANAGER',
    });
  });

  it('allows only one simultaneous owner removal to commit (covers: AC-4)', async () => {
    const result = await bootstrap('concurrent-owner-salon', '08012345678');
    const secondOwner = await UserModel.create({
      displayName: 'Second Owner',
      emailNormalized: 'owner-two@example.test',
    });
    const secondMembership = await MembershipModel.create({
      businessId: result.business._id,
      userId: secondOwner._id,
      roles: [MembershipRole.Owner],
      status: MembershipStatus.Active,
      activatedAt: new Date(),
    });

    const outcomes = await Promise.allSettled([
      ownership.changeMembershipAuthorization(
        { businessId: result.business._id },
        result.membership._id,
        result.owner._id,
        {
          roles: [MembershipRole.Manager],
          status: MembershipStatus.Active,
          reasonCode: 'OWNER_ROLE_REMOVED',
        },
      ),
      ownership.changeMembershipAuthorization(
        { businessId: result.business._id },
        secondMembership._id,
        secondOwner._id,
        {
          roles: [MembershipRole.Manager],
          status: MembershipStatus.Active,
          reasonCode: 'OWNER_ROLE_REMOVED',
        },
      ),
    ]);

    expect(
      outcomes.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    expect(outcomes.filter(({ status }) => status === 'rejected')).toHaveLength(
      1,
    );
  });

  it('rejects suspension of the final owner global identity (covers: AC-4)', async () => {
    const result = await bootstrap('identity-owner-salon', '08012345678');

    await expect(
      ownership.changeUserStatus(result.owner._id, UserStatus.Suspended),
    ).rejects.toThrow(
      'A user status change cannot remove the last active owner.',
    );
    const owner = await UserModel.findById(result.owner._id).orFail();
    expect(owner.status).toBe(UserStatus.Active);
  });
});
