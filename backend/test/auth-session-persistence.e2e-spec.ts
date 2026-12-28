import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import mongoose, { type Connection, Types } from 'mongoose';

import {
  AuthChallengeSchema,
  AuthSecurityEventSchema,
  AuthSessionSchema,
  TotpCredentialSchema,
} from '../src/auth/auth.schemas';
import {
  createTotpSecret,
  encryptTotpSecret,
  generateTotp,
  hashPassword,
} from '../src/auth/auth.crypto';
import { AuthService } from '../src/auth/auth.service';
import { authRequestId } from '../src/auth/auth.errors';
import { BusinessRepository } from '../src/businesses/business.repository';
import { Business, BusinessSchema } from '../src/businesses/business.schema';
import {
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../src/core/core.enums';
import {
  migrationCollection,
  probeTransactions,
  type MigrationRecord,
} from '../src/database/migration-record';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { MembershipRepository } from '../src/memberships/membership.repository';
import {
  Membership,
  MembershipSchema,
} from '../src/memberships/membership.schema';
import { UserRepository } from '../src/users/user.repository';
import { User, UserSchema } from '../src/users/user.schema';
import { isolatedTestDatabaseName } from './test-database-name';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('Set AUTH_PERSISTENCE_TEST_MONGODB_URI for this live run.');

(uri ? describe : describe.skip)(
  'Phase 2 authentication on retaining MongoDB (covers AC-1, AC-2, AC-4, AC-7, AC-9, AC-10, AC-13, AC-15, AC-16)',
  () => {
    const runId = new Types.ObjectId().toHexString();
    const businessId = new Types.ObjectId();
    const foreignBusinessId = new Types.ObjectId();
    const receptionistId = new Types.ObjectId();
    const ownerId = new Types.ObjectId();
    const inactiveId = new Types.ObjectId();
    const foreignOnlyId = new Types.ObjectId();
    const userIds = [receptionistId, ownerId, inactiveId, foreignOnlyId];
    const membershipIds = userIds.map(() => new Types.ObjectId());
    const challengeSelectors: string[] = [];
    const totpKey = Buffer.alloc(32, 41);
    const csrfKey = Buffer.alloc(32, 42);
    const auditKey = Buffer.alloc(32, 43);
    const password = 'fictional valid password';
    let connection: Connection;
    let auth: AuthService;
    let receptionistEmail: string;
    let ownerEmail: string;
    let inactiveEmail: string;
    let foreignEmail: string;
    let ownerTotpSecret: string;
    let migrationBaseline: MigrationRecord[] | undefined;

    const fakeRequest = {
      headers: {
        'user-agent': 'spec-0004-phase-2-test',
      },
      ip: '192.0.2.25',
      socket: { remoteAddress: '192.0.2.25' },
    } as unknown as Request;

    beforeAll(async () => {
      if (!uri || uri === process.env.MONGODB_URI)
        throw new Error('Use the explicitly authorized test URI.');
      const expectedName = isolatedTestDatabaseName(uri);
      if (expectedName !== process.env.AUTH_PERSISTENCE_TEST_DATABASE)
        throw new Error(
          'Set AUTH_PERSISTENCE_TEST_DATABASE to the exact authorized name.',
        );
      const client = new mongoose.mongo.MongoClient(uri);
      if (client.options.dbName !== expectedName)
        throw new Error('Driver database differs from the authorized target.');
      if (
        process.env.MONGODB_URI &&
        new mongoose.mongo.MongoClient(process.env.MONGODB_URI).options
          .dbName === expectedName
      )
        throw new Error(
          'The test target must differ from the application database.',
        );

      connection = mongoose.createConnection(uri, {
        autoCreate: false,
        autoIndex: false,
        serverSelectionTimeoutMS: 10_000,
        connectTimeoutMS: 5_000,
        socketTimeoutMS: 10_000,
      });
      await connection.asPromise();
      const db = connection.db;
      if (db?.databaseName !== expectedName)
        throw new Error(
          'Connection database differs from the authorized target.',
        );
      await deployDatabaseIndexes(
        db,
        'verify',
        'spec-0004-phase-2-session-preflight',
        'auth-baseline',
      );
      await probeTransactions(connection);
      migrationBaseline = await db
        .collection<MigrationRecord>(migrationCollection)
        .find()
        .sort({ migrationId: 1 })
        .toArray();

      const suffix = `${runId}@example.test`;
      receptionistEmail = `receptionist-${suffix}`;
      ownerEmail = `owner-${suffix}`;
      inactiveEmail = `inactive-${suffix}`;
      foreignEmail = `foreign-${suffix}`;
      const passwordHash = await hashPassword(password);
      const now = new Date();
      await db.collection('businesses').insertMany([
        {
          _id: businessId,
          name: 'Fictional Phase Two Salon',
          slug: `phase-two-${runId}`,
          status: 'ACTIVE',
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now,
        },
        {
          _id: foreignBusinessId,
          name: 'Fictional Foreign Salon',
          slug: `phase-two-foreign-${runId}`,
          status: 'ACTIVE',
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now,
        },
      ]);
      await db
        .collection('users')
        .insertMany([
          fixtureUser(receptionistId, receptionistEmail, passwordHash, now),
          fixtureUser(ownerId, ownerEmail, passwordHash, now),
          fixtureUser(
            inactiveId,
            inactiveEmail,
            passwordHash,
            now,
            UserStatus.Suspended,
          ),
          fixtureUser(foreignOnlyId, foreignEmail, passwordHash, now),
        ]);
      await db
        .collection('memberships')
        .insertMany([
          fixtureMembership(
            membershipIds[0],
            businessId,
            receptionistId,
            [MembershipRole.Receptionist],
            now,
          ),
          fixtureMembership(
            membershipIds[1],
            businessId,
            ownerId,
            [MembershipRole.Owner],
            now,
          ),
          fixtureMembership(
            membershipIds[2],
            businessId,
            inactiveId,
            [MembershipRole.Receptionist],
            now,
          ),
          fixtureMembership(
            membershipIds[3],
            foreignBusinessId,
            foreignOnlyId,
            [MembershipRole.Receptionist],
            now,
          ),
        ]);

      const sessions = connection.model('AuthSession', AuthSessionSchema);
      const challenges = connection.model('AuthChallenge', AuthChallengeSchema);
      const totp = connection.model('TotpCredential', TotpCredentialSchema);
      const events = connection.model(
        'AuthSecurityEvent',
        AuthSecurityEventSchema,
      );
      const users = new UserRepository(connection.model(User.name, UserSchema));
      const businesses = new BusinessRepository(
        connection.model(Business.name, BusinessSchema),
      );
      const memberships = new MembershipRepository(
        connection.model(Membership.name, MembershipSchema),
      );
      const config = new ConfigService({
        AUTH_CSRF_HMAC_KEY: csrfKey,
        AUTH_AUDIT_HMAC_KEY: auditKey,
        AUTH_TOTP_KEYRING: {
          currentKeyId: 'primary',
          keys: new Map([['primary', totpKey]]),
        },
        AUTH_SESSION_IDLE_MINUTES: 30,
        AUTH_SESSION_ABSOLUTE_HOURS: 12,
        DEFAULT_BUSINESS_SLUG: `phase-two-${runId}`,
      });
      auth = new AuthService(
        sessions as never,
        challenges as never,
        totp as never,
        events as never,
        connection,
        users,
        businesses,
        memberships,
        config,
      );

      const credentialId = new Types.ObjectId();
      ownerTotpSecret = createTotpSecret();
      const encrypted = encryptTotpSecret(
        ownerTotpSecret,
        credentialId.toHexString(),
        { currentKeyId: 'primary', keys: new Map([['primary', totpKey]]) },
      );
      await totp.create({
        _id: credentialId,
        userId: ownerId,
        status: 'ACTIVE',
        ...encrypted,
        algorithm: 'SHA1',
        digits: 6,
        period: 30,
        failureCount: 0,
        schemaVersion: 1,
        activatedAt: now,
      });
    }, 60_000);

    afterAll(async () => {
      if (!connection) return;
      try {
        if (!migrationBaseline) return;
        const db = connection.db!;
        await db
          .collection('authSessions')
          .deleteMany({ userId: { $in: userIds } });
        await db.collection('authChallenges').deleteMany({
          $or: [
            { userId: { $in: userIds } },
            { selector: { $in: challengeSelectors } },
          ],
        });
        await db
          .collection('totpCredentials')
          .deleteMany({ userId: { $in: userIds } });
        await db
          .collection('authSecurityEvents')
          .deleteMany({ requestId: authRequestId(fakeRequest) });
        await db
          .collection('memberships')
          .deleteMany({ _id: { $in: membershipIds } });
        await db.collection('users').deleteMany({ _id: { $in: userIds } });
        await db
          .collection('businesses')
          .deleteMany({ _id: { $in: [businessId, foreignBusinessId] } });
        await deployDatabaseIndexes(
          db,
          'verify',
          'spec-0004-phase-2-session-postflight',
          'auth-baseline',
        );
        expect(
          await db
            .collection<MigrationRecord>(migrationCollection)
            .find()
            .sort({ migrationId: 1 })
            .toArray(),
        ).toEqual(migrationBaseline);
      } finally {
        await connection.close();
      }
    }, 60_000);

    async function bootstrap() {
      const issued = await auth.createPreAuthChallenge(fakeRequest);
      challengeSelectors.push(issued.token.split('.')[0]);
      return issued;
    }

    it('creates, validates, revokes, and refuses to reuse a password-only session', async () => {
      const challenge = await bootstrap();
      const result = await auth.login(
        receptionistEmail.toUpperCase(),
        password,
        challenge.token,
        fakeRequest,
      );
      expect('context' in result).toBe(true);
      if (!('context' in result)) throw new Error('Expected a full session.');
      expect(result.context.currentMembership.businessId).toBe(
        businessId.toHexString(),
      );
      expect(await auth.authenticateSession(result.token)).toMatchObject({
        user: { email: receptionistEmail },
      });
      const stored = await connection.db!.collection('authSessions').findOne({
        _id: new Types.ObjectId(result.context.session.id),
      });
      expect(stored).not.toHaveProperty('token');
      const digest: unknown = stored?.verifierHash;
      if (!(digest instanceof mongoose.mongo.Binary))
        throw new Error('Expected a persisted BSON digest.');
      expect(digest.buffer).toHaveLength(32);

      await auth.logout(result.token, fakeRequest);
      await expect(
        auth.authenticateSession(result.token),
      ).rejects.toMatchObject({
        response: { code: 'AUTHENTICATION_REQUIRED' },
      });
    }, 30_000);

    it('creates a second factor challenge and admits one current TOTP step', async () => {
      const challenge = await bootstrap();
      const passwordResult = await auth.login(
        ownerEmail,
        password,
        challenge.token,
        fakeRequest,
      );
      expect(passwordResult).toMatchObject({ next: 'VERIFY_TOTP' });
      if (!('next' in passwordResult))
        throw new Error('Expected TOTP challenge.');
      challengeSelectors.push(passwordResult.token.split('.')[0]);
      const code = await generateTotp(ownerTotpSecret, new Date());
      const full = await auth.verifyTotp(
        code,
        passwordResult.token,
        fakeRequest,
      );
      expect(full.context.roles).toContain(MembershipRole.Owner);
      await expect(
        auth.verifyTotp(code, passwordResult.token, fakeRequest),
      ).rejects.toMatchObject({
        response: { code: 'AUTHENTICATION_REQUIRED' },
      });
    }, 30_000);

    it('uses one generic response for unknown email and wrong password', async () => {
      const unknown = await bootstrap();
      const wrong = await bootstrap();
      const unknownError = await auth
        .login(
          `unknown-${runId}@example.test`,
          password,
          unknown.token,
          fakeRequest,
        )
        .catch((error: unknown) => error);
      const wrongError = await auth
        .login(receptionistEmail, 'wrong password', wrong.token, fakeRequest)
        .catch((error: unknown) => error);
      expect(errorBody(unknownError)).toMatchObject({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
      expect(errorBody(wrongError)).toMatchObject({
        statusCode: 401,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }, 30_000);

    it('rejects suspended identities and foreign-only memberships after valid password proof', async () => {
      const inactive = await bootstrap();
      await expect(
        auth.login(inactiveEmail, password, inactive.token, fakeRequest),
      ).rejects.toMatchObject({
        response: { code: 'ACCOUNT_INACTIVE' },
      });
      const foreign = await bootstrap();
      await expect(
        auth.login(foreignEmail, password, foreign.token, fakeRequest),
      ).rejects.toMatchObject({
        response: { code: 'MEMBERSHIP_INACTIVE' },
      });
    }, 30_000);

    it('issues distinct valid sessions for concurrent login requests', async () => {
      const challenges = await Promise.all(
        Array.from({ length: 4 }, () => bootstrap()),
      );
      const results = await Promise.all(
        challenges.map((challenge) =>
          auth.login(receptionistEmail, password, challenge.token, fakeRequest),
        ),
      );
      const tokens = results.map((result) => {
        if (!('context' in result)) throw new Error('Expected full sessions.');
        return result.token;
      });
      expect(new Set(tokens).size).toBe(4);
      await Promise.all(tokens.map((token) => auth.authenticateSession(token)));
    }, 120_000);

    it('rejects an idle-expired session even before TTL cleanup', async () => {
      const challenge = await bootstrap();
      const result = await auth.login(
        receptionistEmail,
        password,
        challenge.token,
        fakeRequest,
      );
      if (!('context' in result)) throw new Error('Expected a full session.');
      await connection
        .db!.collection('authSessions')
        .updateOne(
          { _id: new Types.ObjectId(result.context.session.id) },
          { $set: { idleExpiresAt: new Date(Date.now() - 1) } },
        );
      await expect(
        auth.authenticateSession(result.token),
      ).rejects.toMatchObject({
        response: { code: 'AUTHENTICATION_REQUIRED' },
      });
    }, 30_000);

    it('admits a pre-authentication challenge at most once under concurrent login', async () => {
      const challenge = await bootstrap();
      const login = () =>
        auth.login(receptionistEmail, password, challenge.token, fakeRequest);
      const results = await Promise.allSettled([login(), login()]);
      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
    }, 30_000);

    it('rejects a session past its absolute deadline even with idle time remaining', async () => {
      const challenge = await bootstrap();
      const result = await auth.login(
        receptionistEmail,
        password,
        challenge.token,
        fakeRequest,
      );
      if (!('context' in result)) throw new Error('Expected a full session.');
      await connection
        .db!.collection('authSessions')
        .updateOne(
          { _id: new Types.ObjectId(result.context.session.id) },
          { $set: { absoluteExpiresAt: new Date(Date.now() - 1) } },
        );
      await expect(
        auth.authenticateSession(result.token),
      ).rejects.toMatchObject({
        response: { code: 'AUTHENTICATION_REQUIRED' },
      });
    }, 30_000);
  },
);

function fixtureUser(
  _id: Types.ObjectId,
  emailNormalized: string,
  passwordHash: string,
  now: Date,
  status = UserStatus.Active,
) {
  return {
    _id,
    displayName: 'Fictional Auth User',
    emailNormalized,
    phoneE164: null,
    passwordHash,
    status,
    emailVerifiedAt: now,
    phoneVerifiedAt: null,
    lastLoginAt: null,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function fixtureMembership(
  _id: Types.ObjectId,
  businessId: Types.ObjectId,
  userId: Types.ObjectId,
  roles: MembershipRole[],
  now: Date,
) {
  return {
    _id,
    businessId,
    userId,
    roles,
    status: MembershipStatus.Active,
    staffProfileId: null,
    invitedByUserId: null,
    activatedAt: now,
    revokedAt: null,
    history: [],
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function errorBody(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'response' in error
    ? error.response
    : error;
}
