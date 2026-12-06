import mongoose, { type Connection, Types } from 'mongoose';
import { deployDatabaseIndexes } from '../src/database/migrations';
import {
  migrationCollection,
  probeTransactions,
  type MigrationRecord,
} from '../src/database/migration-record';
import { MongoRateLimitStore } from '../src/rate-limit/mongo-rate-limit.store';
import {
  rateLimitModel,
  RateLimitSchema,
  type RateLimitBucket,
} from '../src/rate-limit/rate-limit.schema';
import { isolatedTestDatabaseName } from './test-database-name';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri) {
  throw new Error(
    'Set the dedicated AUTH_PERSISTENCE_TEST_MONGODB_URI for this live run.',
  );
}

(uri ? describe : describe.skip)(
  'SPEC 0004 disposable MongoDB (AC-12, AC-15, AC-16)',
  () => {
    const claimCollection = 'authPhaseOneTestClaim';
    const claim = new Types.ObjectId();
    const ownedCollections = [
      migrationCollection,
      'businesses',
      'users',
      'memberships',
      'authSessions',
      'authChallenges',
      'emailVerificationTokens',
      'passwordResetTokens',
      'authInvitations',
      'totpCredentials',
      'totpRecoveryCodes',
      'authRateLimits',
      'authSecurityEvents',
    ];
    let connection: Connection | undefined;
    let ownsDatabase = false;

    beforeAll(async () => {
      if (!uri || uri === process.env.MONGODB_URI)
        throw new Error('Use a dedicated test URI.');
      const name = isolatedTestDatabaseName(uri);
      const client = new mongoose.mongo.MongoClient(uri);
      if (client.options.dbName !== name)
        throw new Error('Driver database differs from the test target.');
      if (
        process.env.MONGODB_URI &&
        new mongoose.mongo.MongoClient(process.env.MONGODB_URI).options
          .dbName === name
      ) {
        throw new Error(
          'The authentication test target must differ from the application database.',
        );
      }
      connection = mongoose.createConnection(uri, {
        autoCreate: false,
        autoIndex: false,
        serverSelectionTimeoutMS: 10_000,
        connectTimeoutMS: 5_000,
        timeoutMS: 10_000,
      });
      await connection.asPromise();
      const db = connection.db!;
      if (
        db.databaseName !== name ||
        (await db.listCollections({}, { nameOnly: true }).toArray()).length
      ) {
        throw new Error('The intended test target must be empty.');
      }
      await db.createCollection(claimCollection);
      await db.collection(claimCollection).insertOne({ _id: claim });
      ownsDatabase = true;
      await probeTransactions(connection);
    }, 30_000);

    afterAll(async () => {
      if (!connection) return;
      try {
        const db = connection.db;
        if (
          !ownsDatabase ||
          !db ||
          !(await db.collection(claimCollection).findOne({ _id: claim }))
        )
          return;
        const records = await db
          .listCollections({}, { nameOnly: true })
          .toArray();
        for (const { name } of records) {
          if (ownedCollections.includes(name)) await db.dropCollection(name);
        }
        await db.dropCollection(claimCollection);
      } finally {
        await connection.close();
      }
    }, 30_000);

    it('deploys distinct stable core and auth manifests and replays with no new indexes', async () => {
      const db = connection!.db!;
      const first = await deployDatabaseIndexes(
        db,
        'create',
        'auth-phase-one-test',
      );
      expect(first.created).toBeGreaterThan(0);
      const migrations = db.collection<MigrationRecord>(migrationCollection);
      const before = await migrations.find().sort({ migrationId: 1 }).toArray();
      expect(before.map((record) => record.migrationId)).toEqual([
        '0001-core-indexes',
        '0002-auth-indexes',
      ]);
      expect(
        await deployDatabaseIndexes(db, 'verify', 'auth-phase-one-test'),
      ).toEqual({ created: 0, verified: first.verified });
      expect(
        await deployDatabaseIndexes(db, 'create', 'auth-phase-one-test'),
      ).toEqual({ created: 0, verified: first.verified });
      expect(
        await migrations.find().sort({ migrationId: 1 }).toArray(),
      ).toEqual(before);
    }, 30_000);

    it('atomically admits only five parallel attempts and uses a fresh fixed window', async () => {
      const model = connection!.model<RateLimitBucket>(
        rateLimitModel,
        RateLimitSchema,
      );
      const stores = [
        new MongoRateLimitStore(model),
        new MongoRateLimitStore(model),
      ];
      const start = Math.floor(Date.now() / 60_000) * 60_000 + 60_000;
      const bucket = {
        purpose: 'login:account:60',
        keyHash: Buffer.alloc(32, 19),
        limit: 5,
        windowStartedAt: new Date(start),
        expiresAt: new Date(start + 60_000),
        now: new Date(start + 1000),
      };
      const results = await Promise.all(
        Array.from({ length: 24 }, (_, index) =>
          stores[index % 2].admit(bucket),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(5);
      expect(await model.countDocuments()).toBe(1);
      expect((await model.findOne().lean())?.count).toBe(5);
      await expect(
        stores[0].admit({ ...bucket, now: bucket.expiresAt }),
      ).resolves.toBe(false);
      await expect(
        stores[1].admit({
          ...bucket,
          windowStartedAt: bucket.expiresAt,
          now: bucket.expiresAt,
          expiresAt: new Date(start + 120_000),
        }),
      ).resolves.toBe(true);
    }, 30_000);
  },
);
