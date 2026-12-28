import { jest } from '@jest/globals';
import { execFile } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import mongoose, {
  Types,
  type Connection,
  type InferSchemaType,
} from 'mongoose';
import { setTimeout as pause } from 'node:timers/promises';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { AuthService } from '../src/auth/auth.service';
import type {
  AuthSessionSchema,
  TotpRecoveryCodeSchema,
} from '../src/auth/auth.schemas';
import { SessionAdministrationService } from '../src/auth/session-administration.service';
import {
  createOpaqueToken,
  createTotpSecret,
  deriveCsrfToken,
  encryptTotpSecret,
  generateTotp,
  hashPassword,
  parseOpaqueToken,
  verifyPassword,
} from '../src/auth/auth.crypto';
import { authRequestId } from '../src/auth/auth.errors';
import {
  OnboardingMail,
  type AuthMailMessage,
} from '../src/auth/onboarding-mail';
import { PasswordAudit } from '../src/auth/password-audit';
import { PasswordService } from '../src/auth/password.service';
import {
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../src/core/core.enums';
import { OwnershipLifecycleService } from '../src/core/ownership-lifecycle.service';
import { trustedBusinessContext } from '../src/core/trusted-business-context';
import {
  migrationCollection,
  probeTransactions,
} from '../src/database/migration-record';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { configureHttpApplication } from '../src/http/application-setup';
import {
  networkSubject,
  parseAuthRatePolicies,
} from '../src/rate-limit/rate-limit.config';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../src/rate-limit/rate-limit.store';
import { isolatedTestDatabaseName } from './test-database-name';

import { barrier } from './transaction-barrier';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('An authorized test URI is required.');

(uri ? describe : describe.skip)('Phase 5 retaining Atlas HTTP', () => {
  const tag = new Types.ObjectId().toHexString();
  const origin = 'https://salon.example';
  const password = 'Fictional Phase 5 password';
  const key = Buffer.alloc(32, 35);
  const keyring = { currentKeyId: 'p5', keys: new Map([['p5', key]]) };
  const users: Types.ObjectId[] = [];
  const businesses: Types.ObjectId[] = [];
  const requestIds: string[] = [];
  const selectors: string[] = [];
  const buckets: Buffer[] = [];
  const messages: AuthMailMessage[] = [];
  let app: NestExpressApplication;
  let db: NonNullable<Connection['db']>;
  let lifecycle: OwnershipLifecycleService;
  let administration: SessionAdministrationService;
  let auth: AuthService;
  let passwords: PasswordService;
  let connection: Connection;
  let admitSpy: jest.SpiedFunction<RateLimitStore['admit']>;
  let defaultBusiness: Types.ObjectId;
  let audit: PasswordAudit;
  let recordSpy: jest.SpiedFunction<PasswordAudit['record']>;
  let hash: string;
  let baseline: unknown;
  const ledger = () =>
    db
      .collection(migrationCollection)
      .find()
      .sort({ migrationId: 1 })
      .toArray();
  const http = () => request(app.getHttpServer());
  type Proof = { cookie: string; csrf: string };
  const write = (
    method: 'post' | 'delete',
    path: string,
    body: object,
    proof?: Proof,
  ) => {
    const operation = http()
      [method]('/api/v1' + path)
      .set('Origin', origin)
      .send(body);
    return proof
      ? operation.set('Cookie', proof.cookie).set('X-CSRF-Token', proof.csrf)
      : operation;
  };
  const post = (path: string, body: object, proof?: Proof) =>
    write('post', '/auth' + path, body, proof);
  const get = (path: string, proof: Proof) =>
    http()
      .get('/api/v1/auth' + path)
      .set('Cookie', proof.cookie);
  const from = (res: request.Response): Proof => {
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const cookie = cookies
      .find((value) => !value.includes('=;'))!
      .split(';')[0];
    if (cookie.includes('auth_challenge'))
      selectors.push(
        parseOpaqueToken(cookie.slice(cookie.indexOf('=') + 1))!.selector,
      );
    return { cookie, csrf: (res.body as { csrfToken: string }).csrfToken };
  };
  const eventually = async (test: () => boolean | Promise<boolean>) => {
    for (let i = 0; i < 60; i++) {
      if (await test()) return;
      await pause(100);
    }
    throw new Error('An expected Phase 5 outcome did not arrive.');
  };

  beforeAll(async () => {
    const expected = process.env.AUTH_PERSISTENCE_TEST_DATABASE;
    if (
      !uri ||
      !expected ||
      isolatedTestDatabaseName(uri) !== expected ||
      new mongoose.mongo.MongoClient(uri).options.dbName !== expected ||
      (process.env.MONGODB_URI &&
        new mongoose.mongo.MongoClient(process.env.MONGODB_URI).options
          .dbName === expected)
    )
      throw new Error('Use only the exact authorized test database.');
    const config = new ConfigService({
      NODE_ENV: 'production',
      FRONTEND_ORIGIN: origin,
      AUTH_PUBLIC_FRONTEND_URL: origin,
      AUTH_PASSWORD_RECOVERY_ENABLED: true,
      TRUSTED_PROXY_CIDRS: [],
      DEFAULT_BUSINESS_SLUG: 'p5-' + tag,
      AUTH_CSRF_HMAC_KEY: key,
      AUTH_AUDIT_HMAC_KEY: key,
      AUTH_RATE_LIMIT_HMAC_KEY: Buffer.from(tag.padEnd(32, '5')),
      AUTH_TOTP_KEYRING: keyring,
      AUTH_SESSION_IDLE_MINUTES: 30,
      AUTH_SESSION_ABSOLUTE_HOURS: 12,
      AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(
        JSON.stringify({
          recoveryCodeVerification: { ipLimit: 100, accountLimit: 20 },
          totpEnrolment: { ipLimit: 100, accountLimit: 30 },
          totpVerification: { ipLimit: 120, accountLimit: 20 },
          login: { ipLimit: 120, accountLimit: 20 },
        }),
      ),
    });
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        MongooseModule.forRoot(uri, {
          autoCreate: false,
          autoIndex: false,
          retryAttempts: 0,
          serverSelectionTimeoutMS: 10000,
        }),
        AuthModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue(config)
      .overrideProvider(OnboardingMail)
      .useValue({
        send: (message: AuthMailMessage) => {
          messages.push(message);
          return Promise.resolve();
        },
      })
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    lifecycle = module.get(OwnershipLifecycleService);
    administration = module.get(SessionAdministrationService);
    auth = module.get(AuthService);
    passwords = module.get(PasswordService);
    audit = module.get(PasswordAudit);
    connection = module.get<Connection>(getConnectionToken());
    if (!connection.db || connection.db.databaseName !== expected)
      throw new Error('Wrong connected test target.');
    db = connection.db;
    expect(
      await deployDatabaseIndexes(
        db,
        'verify',
        'phase-5-preflight',
        'auth-baseline',
      ),
    ).toEqual({ verified: 39, created: 0 });
    baseline = await ledger();
    expect((baseline as unknown[]).slice(0, 2)).toEqual([
      expect.objectContaining({
        migrationId: '0001-core-indexes',
        checksum:
          '9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc',
      }),
      expect.objectContaining({
        migrationId: '0002-auth-indexes',
        checksum:
          'e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870',
      }),
    ]);
    await probeTransactions(connection);
    const store = module.get<RateLimitStore, RateLimitStore>(RATE_LIMIT_STORE);
    const admit = store.admit.bind(store) as RateLimitStore['admit'];
    admitSpy = jest.spyOn(store, 'admit').mockImplementation((bucket) => {
      buckets.push(bucket.keyHash);
      return admit(bucket);
    });
    const record = audit.record.bind(audit) as PasswordAudit['record'];
    recordSpy = jest.spyOn(audit, 'record').mockImplementation((...args) => {
      requestIds.push(args[0].requestId);
      return record(...args);
    });
    app.use((req: Request, _res: Response, next: NextFunction) => {
      requestIds.push(authRequestId(req));
      next();
    });
    configureHttpApplication(app, config);
    await app.init();
    hash = await hashPassword(password);
    defaultBusiness = await business('p5-' + tag);
  }, 180_000);

  afterAll(async () => {
    try {
      if (!baseline) return;
      for (const name of [
        'authSessions',
        'authChallenges',
        'totpRecoveryCodes',
        'totpCredentials',
        'passwordResetTokens',
        'memberships',
      ]) {
        await db.collection(name).deleteMany({ userId: { $in: users } });
        expect(
          await db.collection(name).countDocuments({ userId: { $in: users } }),
        ).toBe(0);
      }
      await db
        .collection('authChallenges')
        .deleteMany({ selector: { $in: selectors } });
      await db
        .collection('authSecurityEvents')
        .deleteMany({ requestId: { $in: requestIds } });
      await db
        .collection('authRateLimits')
        .deleteMany({ keyHash: { $in: buckets } });
      await db.collection('users').deleteMany({ _id: { $in: users } });
      await db
        .collection('businesses')
        .deleteMany({ _id: { $in: businesses } });
      expect(await ledger()).toEqual(baseline);
      expect(
        await deployDatabaseIndexes(
          db,
          'verify',
          'phase-5-postflight',
          'auth-baseline',
        ),
      ).toEqual({ verified: 39, created: 0 });
    } finally {
      await app?.close();
    }
  }, 180_000);

  const user = async () => {
    const id = new Types.ObjectId();
    users.push(id);
    const email = 'phase-5-' + id.toHexString() + '@example.test';
    const verifiedAt = new Date();
    await db.collection('users').insertOne({
      _id: id,
      status: 'ACTIVE',
      emailNormalized: email,
      emailVerifiedAt: verifiedAt,
      displayName: 'Fictional User',
      passwordHash: hash,
    });
    return { id, email, verifiedAt };
  };
  const business = async (slug: string) => {
    const id = new Types.ObjectId();
    businesses.push(id);
    await db.collection('businesses').insertOne({
      _id: id,
      slug,
      name: 'Fictional Business',
      status: 'ACTIVE',
    });
    return id;
  };
  const member = async (
    userId: Types.ObjectId,
    businessId: Types.ObjectId,
    roles = ['RECEPTIONIST'],
  ) => {
    const membershipId = new Types.ObjectId();
    await db.collection('memberships').insertOne({
      _id: membershipId,
      userId,
      businessId,
      roles,
      status: 'ACTIVE',
      history: [],
    });
    return { userId, businessId, membershipId };
  };
  const session = async (
    scope: Awaited<ReturnType<typeof member>>,
    factor = false,
    at = new Date(),
  ) => {
    const id = new Types.ObjectId();
    const issued = createOpaqueToken();
    const absolute = new Date(+at + 600_000);
    await db.collection('authSessions').insertOne({
      _id: id,
      ...scope,
      selector: issued.selector,
      verifierHash: issued.verifierHash,
      authenticationMethods: factor ? ['PASSWORD', 'TOTP'] : ['PASSWORD'],
      revokedAt: null,
      lastSeenAt: at,
      createdAt: at,
      idleExpiresAt: new Date(+at + 300_000),
      absoluteExpiresAt: absolute,
    });
    return {
      id,
      absolute,
      cookie: '__Host-salon_session=' + issued.token,
      csrf: deriveCsrfToken('session', issued.token, key),
    };
  };
  const factor = async (userId: Types.ObjectId) => {
    const id = new Types.ObjectId();
    const secret = createTotpSecret();
    await db.collection('totpCredentials').insertOne({
      _id: id,
      userId,
      status: 'ACTIVE',
      lastAcceptedStep: null,
      ...encryptTotpSecret(secret, id.toHexString(), keyring),
    });
    return { id, secret };
  };
  const login = async (email: string) =>
    from(
      await post(
        '/login',
        { email, password },
        from(await post('/csrf', {}).expect(200)),
      ).expect(202),
    );

  const resetToken = async (account: Awaited<ReturnType<typeof user>>) => {
    const reset = createOpaqueToken();
    await db.collection('passwordResetTokens').insertOne({
      userId: account.id,
      selector: reset.selector,
      verifierHash: reset.verifierHash,
      emailNormalizedSnapshot: account.email,
      emailVerifiedAtSnapshot: account.verifiedAt,
      expiresAt: new Date(Date.now() + 240_000),
    });
    return reset.token;
  };

  it.each([
    'logout',
    'password change',
    'password reset',
    'membership suspension',
  ] as const)(
    'loses stale reauthentication when %s wins before the rotation transaction (P5-06, P5-10)',
    async (operation) => {
      const account = await user();
      const scope = await member(
        account.id,
        await business('p5-race-' + account.id.toHexString()),
      );
      const original = await session(scope);
      const gate = barrier();
      const rotate = administration.reauthenticate.bind(
        administration,
      ) as SessionAdministrationService['reauthenticate'];
      const spy = jest
        .spyOn(administration, 'reauthenticate')
        .mockImplementationOnce(async (...args) => {
          await gate.wait();
          return rotate(...args);
        });
      const rotation = post('/reauthenticate', { password }, original).then(
        (result) => result,
      );
      try {
        await Promise.race([
          gate.entered,
          rotation.then(() => {
            throw new Error('Rotation never reached the barrier.');
          }),
        ]);
        if (operation === 'logout')
          await post('/logout', {}, original).expect(204);
        if (operation === 'password change')
          await post(
            '/change-password',
            {
              currentPassword: password,
              newPassword: 'Fictional replacement password',
            },
            original,
          ).expect(204);
        if (operation === 'password reset') {
          await post('/reset-password', {
            token: await resetToken(account),
            newPassword: 'Fictional replacement password',
          }).expect(204);
        }
        if (operation === 'membership suspension') {
          await lifecycle.changeMembershipAuthorization(
            trustedBusinessContext(scope.businessId),
            scope.membershipId,
            account.id,
            {
              roles: [MembershipRole.Receptionist],
              status: MembershipStatus.Suspended,
              reasonCode: 'P5_RACE',
            },
          );
        }
      } finally {
        gate.release();
        spy.mockRestore();
        await rotation;
      }
      expect((await rotation).status).toBe(401);
      expect((await rotation).headers['set-cookie']).toBeUndefined();
      expect(
        await db
          .collection('authSessions')
          .countDocuments({ userId: account.id, revokedAt: null }),
      ).toBe(0);
    },
    180_000,
  );

  it.each(['change', 'reset'] as const)(
    'contains password %s when reauthentication wins the rotation first (P5-06)',
    async (operation) => {
      const account = await user();
      const original = await session(await member(account.id, defaultBusiness));
      const gate = barrier();
      const newPassword = 'Fictional replacement password';
      const change = passwords.change.bind(
        passwords,
      ) as PasswordService['change'];
      const reset = passwords.reset.bind(passwords) as PasswordService['reset'];
      const spy =
        operation === 'change'
          ? jest
              .spyOn(passwords, 'change')
              .mockImplementationOnce(async (...args) => {
                await gate.wait();
                return change(...args);
              })
          : jest
              .spyOn(passwords, 'reset')
              .mockImplementationOnce(async (...args) => {
                await gate.wait();
                return reset(...args);
              });
      const mutation = (
        operation === 'change'
          ? post(
              '/change-password',
              { currentPassword: password, newPassword },
              original,
            )
          : post('/reset-password', {
              token: await resetToken(account),
              newPassword,
            })
      ).then((result) => result);
      try {
        await Promise.race([
          gate.entered,
          mutation.then(() => {
            throw new Error('Password write never reached the barrier.');
          }),
        ]);
        const rotated = from(
          await post('/reauthenticate', { password }, original).expect(200),
        );
        gate.release();
        expect((await mutation).status).toBe(
          operation === 'change' ? 401 : 204,
        );
        await get('/me', original).expect(401);
        await get('/me', rotated).expect(operation === 'change' ? 200 : 401);
        const stored = await db
          .collection<{ passwordHash: string }>('users')
          .findOne({ _id: account.id });
        expect(
          await verifyPassword(
            stored!.passwordHash,
            operation === 'change' ? password : newPassword,
          ),
        ).toBe(true);
      } finally {
        gate.release();
        spy.mockRestore();
        await mutation;
      }
    },
    180_000,
  );

  it('revokes a successor when rotation wins after logout has read the original session (P5-06)', async () => {
    const account = await user();
    const scope = await member(account.id, await business('p5-logout-' + tag));
    const original = await session(scope);
    const gate = barrier();
    const model =
      connection.model<InferSchemaType<typeof AuthSessionSchema>>(
        'AuthSession',
      );
    const update = model.updateOne.bind(model) as typeof model.updateOne;
    const spy = jest.spyOn(model, 'updateOne').mockImplementation((...args) => {
      const query = update(...args);
      if (
        (args[1] as { $set?: { revocationReasonCode?: string } }).$set
          ?.revocationReasonCode === 'LOGOUT'
      ) {
        const execute = query.exec.bind(query) as typeof query.exec;
        query.exec = async () => {
          await gate.wait();
          return execute();
        };
      }
      return query;
    });
    const logout = post('/logout', {}, original).then((result) => result);
    try {
      await Promise.race([
        gate.entered,
        logout.then(() => {
          throw new Error('Logout never reached the barrier.');
        }),
      ]);
      const rotated = from(
        await post('/reauthenticate', { password }, original).expect(200),
      );
      gate.release();
      expect((await logout).status).toBe(204);
      await get('/me', rotated).expect(401);
      expect(
        await db
          .collection('authSessions')
          .countDocuments({ userId: account.id, revokedAt: null }),
      ).toBe(0);
    } finally {
      gate.release();
      spy.mockRestore();
      await logout;
    }
  }, 180_000);

  it('revokes a rotated session on suspension and preserves the foreign session (R06)', async () => {
    const account = await user();
    const scope = await member(account.id, defaultBusiness);
    const outside = await member(
      account.id,
      await business('rotation-remote-' + tag),
    );
    const [original, remote] = await Promise.all([
      session(scope),
      session(outside),
    ]);
    const gate = barrier();
    const change = lifecycle.changeMembershipAuthorization.bind(
      lifecycle,
    ) as OwnershipLifecycleService['changeMembershipAuthorization'];
    const spy = jest
      .spyOn(lifecycle, 'changeMembershipAuthorization')
      .mockImplementationOnce(async (...args) => {
        await gate.wait();
        return change(...args);
      });
    const transition = (status: MembershipStatus) =>
      lifecycle.changeMembershipAuthorization(
        trustedBusinessContext(scope.businessId),
        scope.membershipId,
        account.id,
        { roles: [MembershipRole.Receptionist], status, reasonCode: 'P6_RACE' },
      );
    const suspended = transition(MembershipStatus.Suspended);
    try {
      await Promise.race([
        gate.entered,
        suspended.then(() => {
          throw new Error('Suspension missed the barrier.');
        }),
      ]);
      const rotated = from(
        await post('/reauthenticate', { password }, original).expect(200),
      );
      await get('/me', rotated).expect(200);
      gate.release();
      await suspended;
      await get('/me', original).expect(401);
      await get('/me', rotated).expect(401);
      await get('/me', remote).expect(200);
      await transition(MembershipStatus.Active);
      await get('/me', rotated).expect(401);
      await get('/me', remote).expect(200);
    } finally {
      gate.release();
      spy.mockRestore();
      await suspended;
    }
  }, 180_000);

  it.each([
    { operation: 'sign-in', winner: 'suspension' },
    { operation: 'replacement', winner: 'suspension' },
    { operation: 'sign-in', winner: 'credential' },
    { operation: 'replacement', winner: 'credential' },
  ] as const)(
    'contains $operation authority when $winner commits first (P5-10, P6-12)',
    async ({ operation, winner }) => {
      const account = await user();
      const scope = await member(account.id, defaultBusiness);
      const active = await factor(account.id);
      const preauth = await login(account.email);
      let proof = preauth;
      let secret = active.secret;
      if (operation === 'replacement') {
        const saved = randomBytes(16).toString('base64url');
        await db.collection('totpRecoveryCodes').insertOne({
          userId: account.id,
          totpCredentialId: active.id,
          setId: new Types.ObjectId(),
          status: 'ACTIVE',
          codeHash: await hashPassword(saved),
        });
        proof = from(
          await post('/2fa/recovery', { recoveryCode: saved }, proof).expect(
            202,
          ),
        );
        const setup = await post('/2fa/enrolment', {}, proof).expect(200);
        secret = (setup.body as { manualKey: string }).manualKey;
      }
      const gate = barrier();
      const verify = auth.verifyTotp.bind(auth) as AuthService['verifyTotp'];
      const confirm = auth.confirmTotpEnrolment.bind(
        auth,
      ) as AuthService['confirmTotpEnrolment'];
      const spy =
        operation === 'sign-in'
          ? jest
              .spyOn(auth, 'verifyTotp')
              .mockImplementationOnce(async (...args) => {
                await gate.wait();
                return verify(...args);
              })
          : jest
              .spyOn(auth, 'confirmTotpEnrolment')
              .mockImplementationOnce(async (...args) => {
                await gate.wait();
                return confirm(...args);
              });
      const path =
        operation === 'sign-in' ? '/2fa/verify' : '/2fa/enrolment/confirm';
      const changeAuthorization = (status: MembershipStatus) =>
        lifecycle.changeMembershipAuthorization(
          trustedBusinessContext(scope.businessId),
          scope.membershipId,
          account.id,
          {
            roles: [MembershipRole.Receptionist],
            status,
            reasonCode: 'P5_RACE',
          },
        );
      const body = { code: await generateTotp(secret, new Date()) };
      const pending = post(path, body, proof).then((result) => result);
      try {
        await Promise.race([
          gate.entered,
          pending.then(() => {
            throw new Error('Factor proof never reached the barrier.');
          }),
        ]);
        if (winner === 'suspension') {
          await changeAuthorization(MembershipStatus.Suspended);
          gate.release();
          const result = await pending;
          expect(result.status).toBe(401);
          expect(result.headers['set-cookie']).toBeUndefined();
        } else {
          gate.release();
          const result = await pending;
          expect(result.status).toBe(200);
          await get('/me', from(result)).expect(200);
          await changeAuthorization(MembershipStatus.Suspended);
          await get('/me', from(result)).expect(401);
        }
        expect(
          await db
            .collection('authSessions')
            .countDocuments({ userId: account.id, revokedAt: null }),
        ).toBe(0);
        await changeAuthorization(MembershipStatus.Active);
        await post(path, body, proof).expect(401);
        expect(
          await db
            .collection('totpCredentials')
            .countDocuments({ _id: active.id, status: 'ACTIVE' }),
        ).toBe(operation === 'replacement' && winner === 'credential' ? 0 : 1);
      } finally {
        gate.release();
        spy.mockRestore();
        await pending;
      }
    },
    180_000,
  );

  it.each([
    { operation: 'actor logout', winner: 'transition' },
    { operation: 'target promotion', winner: 'transition' },
    { operation: 'actor logout', winner: 'revocation' },
    { operation: 'target promotion', winner: 'revocation' },
  ] as const)(
    'contains admin session authority across $operation when $winner commits first (R06)',
    async ({ operation, winner }) => {
      const [manager, target, currentBusiness, alternateBusiness] =
        await Promise.all([
          user(),
          user(),
          business('p5-admin-race-' + new Types.ObjectId().toHexString()),
          business(
            'p5-admin-remote-race-' + new Types.ObjectId().toHexString(),
          ),
        ]);
      const managerScope = await member(manager.id, currentBusiness, [
        'MANAGER',
      ]);
      const targetScope = await member(target.id, currentBusiness);
      const remoteScope = await member(target.id, alternateBusiness);
      const [initial, peer, remote, credential] = await Promise.all([
        session(managerScope, true),
        session(targetScope),
        session(remoteScope),
        factor(manager.id),
      ]);
      const managerSession = from(
        await post(
          '/reauthenticate',
          {
            password,
            code: await generateTotp(credential.secret, new Date()),
          },
          initial,
        ).expect(200),
      );
      const gate = barrier();
      const revoke = administration.revoke.bind(
        administration,
      ) as SessionAdministrationService['revoke'];
      const logout = auth.logout.bind(auth) as AuthService['logout'];
      const change = lifecycle.changeMembershipAuthorization.bind(
        lifecycle,
      ) as OwnershipLifecycleService['changeMembershipAuthorization'];
      const spy =
        winner === 'transition'
          ? jest
              .spyOn(administration, 'revoke')
              .mockImplementationOnce(async (...args) => {
                await gate.wait();
                return revoke(...args);
              })
          : operation === 'actor logout'
            ? jest
                .spyOn(auth, 'logout')
                .mockImplementationOnce(async (...args) => {
                  await gate.wait();
                  return logout(...args);
                })
            : jest
                .spyOn(lifecycle, 'changeMembershipAuthorization')
                .mockImplementationOnce(async (...args) => {
                  await gate.wait();
                  return change(...args);
                });
      const revocation = () =>
        write(
          'delete',
          '/admin/sessions/' + peer.id.toHexString(),
          {},
          managerSession,
        ).then((result) => result.status);
      const transition = async () => {
        if (operation === 'actor logout') {
          await post('/logout', {}, managerSession).expect(204);
        } else {
          await lifecycle.changeMembershipAuthorization(
            trustedBusinessContext(currentBusiness),
            targetScope.membershipId,
            manager.id,
            {
              roles: [MembershipRole.Manager],
              status: MembershipStatus.Active,
              reasonCode: 'P5_RACE',
            },
          );
        }
      };
      const pending = winner === 'transition' ? revocation() : transition();
      try {
        await Promise.race([
          gate.entered,
          pending.then(() => {
            throw new Error('Admin revocation never reached the barrier.');
          }),
        ]);
        if (winner === 'transition') {
          await transition();
          gate.release();
          expect(await pending).toBe(operation === 'actor logout' ? 401 : 403);
        } else {
          expect(await revocation()).toBe(204);
          gate.release();
          await pending;
        }
        await get('/me', peer).expect(
          winner === 'transition' && operation === 'actor logout' ? 200 : 401,
        );
        await get('/me', managerSession).expect(
          operation === 'actor logout' ? 401 : 200,
        );
        await get('/me', remote).expect(200);
        expect(
          await db.collection('authSecurityEvents').countDocuments({
            actorUserId: manager.id,
            targetUserId: target.id,
            eventType: 'SESSION_REVOKED',
            reasonCode: 'ADMIN_SESSION',
          }),
        ).toBe(winner === 'transition' ? 0 : 1);
      } finally {
        gate.release();
        spy.mockRestore();
        await pending;
      }
    },
    180_000,
  );

  it.each([
    { operation: 'reset', winner: 'password' },
    { operation: 'reset', winner: 'replacement' },
    { operation: 'change', winner: 'password' },
    { operation: 'change', winner: 'replacement' },
  ] as const)(
    'contains old proof in the password and factor cutover race ($operation, $winner first) (P6-12)',
    async ({ operation, winner }) => {
      const account = await user();
      const scope = await member(account.id, defaultBusiness);
      const active = await factor(account.id);
      const code = randomBytes(16).toString('base64url');
      await db.collection('totpRecoveryCodes').insertOne({
        userId: account.id,
        totpCredentialId: active.id,
        setId: new Types.ObjectId(),
        status: 'ACTIVE',
        codeHash: await hashPassword(code),
      });
      const initial = await login(account.email);
      const recovery = from(
        await post('/2fa/recovery', { recoveryCode: code }, initial).expect(
          202,
        ),
      );
      const setup = await post('/2fa/enrolment', {}, recovery).expect(200);
      const { manualKey } = setup.body as { manualKey: string };
      const newPassword = 'Fictional replacement password';
      const passwordRequest =
        operation === 'reset'
          ? await resetToken(account).then(
              (token) => () => post('/reset-password', { token, newPassword }),
            )
          : await session(scope, true).then(
              (original) => async () =>
                post(
                  '/change-password',
                  {
                    currentPassword: password,
                    newPassword,
                    code: await generateTotp(active.secret, new Date()),
                  },
                  original,
                ),
            );
      const confirmRequest = async () =>
        post(
          '/2fa/enrolment/confirm',
          {
            code: await generateTotp(manualKey, new Date()),
          },
          recovery,
        );
      const gate = barrier();
      const confirmFactor = auth.confirmTotpEnrolment.bind(
        auth,
      ) as AuthService['confirmTotpEnrolment'];
      const deferred =
        <Args extends unknown[], T>(run: (...args: Args) => Promise<T>) =>
        async (...args: Args) => {
          await gate.wait();
          return run(...args);
        };
      const spy =
        winner === 'password'
          ? jest
              .spyOn(auth, 'confirmTotpEnrolment')
              .mockImplementationOnce(deferred(confirmFactor))
          : operation === 'reset'
            ? jest
                .spyOn(passwords, 'reset')
                .mockImplementationOnce(
                  deferred(
                    passwords.reset.bind(passwords) as PasswordService['reset'],
                  ),
                )
            : jest
                .spyOn(passwords, 'change')
                .mockImplementationOnce(
                  deferred(
                    passwords.change.bind(
                      passwords,
                    ) as PasswordService['change'],
                  ),
                );
      const held =
        winner === 'password'
          ? confirmRequest()
          : Promise.resolve(passwordRequest());
      try {
        await Promise.race([
          gate.entered,
          held.then(() => {
            throw new Error('Credential mutation did not reach the barrier.');
          }),
        ]);
        if (winner === 'password') {
          expect((await passwordRequest()).status).toBe(204);
          gate.release();
          expect((await held).status).toBe(401);
          expect((await held).headers['set-cookie']).toBeUndefined();
          expect(
            await db
              .collection('totpCredentials')
              .countDocuments({ _id: active.id, status: 'ACTIVE' }),
          ).toBe(1);
        } else {
          const promoted = await confirmRequest();
          expect(promoted.status).toBe(200);
          gate.release();
          expect((await held).status).toBe(operation === 'reset' ? 204 : 401);
          await get('/me', from(promoted)).expect(
            operation === 'reset' ? 401 : 200,
          );
          expect(
            await db
              .collection('totpCredentials')
              .countDocuments({ _id: active.id, status: 'REVOKED' }),
          ).toBe(1);
        }
        const replacementSurvives =
          winner === 'replacement' && operation === 'change';
        expect(
          await db
            .collection('authSessions')
            .countDocuments({ userId: account.id, revokedAt: null }),
        ).toBe(replacementSurvives ? 1 : 0);
        const stored = await db
          .collection<{ passwordHash: string }>('users')
          .findOne({ _id: account.id });
        expect(
          await verifyPassword(
            stored!.passwordHash,
            replacementSurvives ? password : newPassword,
          ),
        ).toBe(true);
      } finally {
        gate.release();
        spy.mockRestore();
        await held;
      }
    },
    240_000,
  );

  it.each(['regeneration', 'replacement'] as const)(
    'keeps one active code set when %s wins the recovery code cutover race (P6-12)',
    async (winner) => {
      const account = await user();
      const scope = await member(account.id, defaultBusiness);
      const active = await factor(account.id);
      const code = randomBytes(16).toString('base64url');
      await db.collection('totpRecoveryCodes').insertOne({
        userId: account.id,
        totpCredentialId: active.id,
        setId: new Types.ObjectId(),
        status: 'ACTIVE',
        codeHash: await hashPassword(code),
      });
      const signedIn = await session(scope, true);
      const rotated = from(
        await post(
          '/reauthenticate',
          { password, code: await generateTotp(active.secret, new Date()) },
          signedIn,
        ).expect(200),
      );
      const recovery = from(
        await post(
          '/2fa/recovery',
          { recoveryCode: code },
          await login(account.email),
        ).expect(202),
      );
      const setup = await post('/2fa/enrolment', {}, recovery).expect(200);
      const { manualKey } = setup.body as { manualKey: string };
      const regenerate = () =>
        post('/2fa/recovery-codes/regenerate', {}, rotated);
      const confirm = async () =>
        post(
          '/2fa/enrolment/confirm',
          {
            code: await generateTotp(manualKey, new Date()),
          },
          recovery,
        );
      const gate = barrier();
      const runRegeneration = administration.regenerate.bind(
        administration,
      ) as SessionAdministrationService['regenerate'];
      const runConfirmation = auth.confirmTotpEnrolment.bind(
        auth,
      ) as AuthService['confirmTotpEnrolment'];
      const spy =
        winner === 'regeneration'
          ? jest
              .spyOn(auth, 'confirmTotpEnrolment')
              .mockImplementationOnce(async (...args) => {
                await gate.wait();
                return runConfirmation(...args);
              })
          : jest
              .spyOn(administration, 'regenerate')
              .mockImplementationOnce(async (...args) => {
                await gate.wait();
                return runRegeneration(...args);
              });
      const held =
        winner === 'regeneration' ? confirm() : Promise.resolve(regenerate());
      try {
        await Promise.race([
          gate.entered,
          held.then(() => {
            throw new Error('Code set mutation did not reach the barrier.');
          }),
        ]);
        const committed =
          winner === 'regeneration' ? await regenerate() : await confirm();
        expect(committed.status).toBe(200);
        gate.release();
        const rejected = await held;
        expect(rejected.status).toBe(winner === 'regeneration' ? 401 : 403);
        if (winner === 'replacement') {
          expect(rejected.body).toMatchObject({
            code: 'REAUTHENTICATION_REQUIRED',
          });
        }
        await get('/me', rotated).expect(winner === 'regeneration' ? 200 : 401);
        if (winner === 'replacement')
          await get('/me', from(committed)).expect(200);
        const factors = await db
          .collection('totpCredentials')
          .find({
            userId: account.id,
            status: 'ACTIVE',
          })
          .toArray();
        expect(factors).toHaveLength(1);
        expect(factors[0]._id.equals(active.id)).toBe(
          winner === 'regeneration',
        );
        const codes = await db
          .collection('totpRecoveryCodes')
          .find({
            userId: account.id,
            status: 'ACTIVE',
          })
          .toArray();
        expect(codes).toHaveLength(10);
        expect(new Set(codes.map(({ setId }) => String(setId))).size).toBe(1);
        expect(
          codes.every(
            ({ totpCredentialId }) =>
              String(totpCredentialId) === String(factors[0]._id),
          ),
        ).toBe(true);
      } finally {
        gate.release();
        spy.mockRestore();
        await held;
      }
    },
    240_000,
  );

  it('bounds recovery workers, fails closed on storage errors, and releases failed slots (P5-11)', async () => {
    const account = await user();
    await member(account.id, defaultBusiness);
    const active = await factor(account.id);
    const recoveryCode = randomBytes(16).toString('base64url');
    await db.collection('totpRecoveryCodes').insertOne({
      userId: account.id,
      totpCredentialId: active.id,
      setId: new Types.ObjectId(),
      status: 'ACTIVE',
      codeHash: await hashPassword(recoveryCode),
    });
    const proofs = [
      await login(account.email),
      await login(account.email),
      await login(account.email),
    ];
    const model =
      connection.model<InferSchemaType<typeof TotpRecoveryCodeSchema>>(
        'TotpRecoveryCode',
      );
    const find = model.find.bind(model) as typeof model.find;
    const gates = [barrier(), barrier()];
    let arrival = 0;
    const spy = jest.spyOn(model, 'find').mockImplementation((...args) => {
      const query = find(...args);
      const gate = gates[arrival++];
      if (gate)
        query.exec = async () => {
          await gate.wait();
          throw new Error('Private fixture storage failure');
        };
      return query;
    });
    const recover = (proof: Proof) =>
      post('/2fa/recovery', { recoveryCode }, proof);
    const occupied = [
      recover(proofs[0]).then((result) => result),
      recover(proofs[1]).then((result) => result),
    ];
    const attempts = () =>
      db
        .collection<{ attempts: number }>('authChallenges')
        .distinct('attempts', { userId: account.id, type: 'SECOND_FACTOR' });
    try {
      await Promise.race([
        Promise.all(gates.map((gate) => gate.entered)),
        Promise.race(occupied).then(() => {
          throw new Error(
            'A recovery request exited before occupying both workers.',
          );
        }),
      ]);
      await recover(proofs[2]).expect('Retry-After', '1').expect(429);
      expect(arrival).toBe(2);
      expect(await attempts()).toEqual([0]);
    } finally {
      gates.forEach((gate) => gate.release());
      await Promise.all(occupied);
      spy.mockRestore();
    }
    for (const result of await Promise.all(occupied)) {
      expect(result.status).toBe(503);
      expect(result.text).not.toContain('Private fixture storage failure');
      expect(result.headers['set-cookie']).toBeUndefined();
    }
    expect(await attempts()).toEqual([0]);
    expect(
      await db
        .collection('totpRecoveryCodes')
        .countDocuments({ userId: account.id, status: 'ACTIVE' }),
    ).toBe(1);
    admitSpy.mockRejectedValueOnce(
      new Error('Private fixture limiter failure'),
    );
    const denied = await recover(proofs[2]).expect(503);
    expect(denied.text).not.toContain('Private fixture limiter failure');
    await recover(proofs[2]).expect(202);
    expect(
      await db
        .collection('totpRecoveryCodes')
        .countDocuments({ userId: account.id, status: 'USED' }),
    ).toBe(1);
  }, 180_000);

  it('shares Phase 5 limiter budgets across two OS processes (P5-11)', async () => {
    const policies = [
      'recoveryCodeVerification',
      'reauthentication',
      'recoveryCodeRegeneration',
      'selfSessionRevocation',
      'adminSessionRevocation',
    ];
    const key = randomBytes(32);
    const expected = db.databaseName;
    const program = `
      const mongoose = require('mongoose');
      const { ConfigService } = require('@nestjs/config');
      const { RateLimitSchema, rateLimitModel } = require('./dist/rate-limit/rate-limit.schema');
      const { MongoRateLimitStore } = require('./dist/rate-limit/mongo-rate-limit.store');
      const { RateLimitService } = require('./dist/rate-limit/rate-limit.service');
      const { isolatedTestDatabaseName } = require('./test/test-database-name.ts');
      let stage = 'target';
      (async () => {
        const expected = process.env.P5_TEST_DATABASE;
        const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
        if (isolatedTestDatabaseName(uri) !== expected ||
            new mongoose.mongo.MongoClient(uri).options.dbName !== expected) throw Error();
        stage = 'connect';
        const connection = await mongoose.createConnection(uri, {
          autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 30000
        }).asPromise();
        try {
          if (connection.db.databaseName !== expected) throw Error();
          const policies = JSON.parse(process.env.P5_TEST_POLICIES);
          const config = new ConfigService({
            AUTH_RATE_LIMIT_HMAC_KEY: Buffer.from(process.env.P5_TEST_KEY, 'hex'),
            AUTH_RATE_LIMIT_POLICIES: Object.fromEntries(policies.map((policy) => [
              policy, { ipLimit: 10, accountLimit: 2, windowSeconds: 604800 }
            ]))
          });
          const limiter = new RateLimitService(new MongoRateLimitStore(connection.model(rateLimitModel, RateLimitSchema)), config);
          const counts = {};
          stage = 'admission';
          for (const policy of policies) {
            counts[policy] = 0;
            for (let i = 0; i < 2; i++) {
              try {
                await limiter.enforce(policy, { ip: '127.0.0.1' }, {
                  setHeader(name, value) {
                    if (name !== 'Retry-After' || !Number.isSafeInteger(value) || value < 1) throw Error();
                  }
                }, 'fixture-account');
                counts[policy]++;
              } catch (error) {
                if (error.getStatus?.() !== 429) throw error;
              }
            }
          }
          process.stdout.write(JSON.stringify({ pid: process.pid, counts }));
        } finally { await connection.close(); }
      })().catch((error) => {
        const safe = ['MongoServerSelectionError', 'MongoNetworkError', 'ServiceUnavailableException'];
        process.stderr.write('P5_WORKER ' + stage + ' ' + (safe.includes(error.name) ? error.name : 'Error'));
        process.exitCode = 1;
      });
    `;
    type Outcome = { pid: number; counts: Record<string, number> };
    const run = () =>
      promisify(execFile)(process.execPath, ['-e', program], {
        cwd: process.cwd(),
        timeout: 150_000,
        env: {
          SystemRoot: process.env.SystemRoot,
          AUTH_PERSISTENCE_TEST_MONGODB_URI: uri,
          P5_TEST_DATABASE: expected,
          P5_TEST_POLICIES: JSON.stringify(policies),
          P5_TEST_KEY: key.toString('hex'),
        },
      });
    for (const policy of policies) {
      for (const [scope, subject] of [
        ['ip', networkSubject('127.0.0.1')],
        ['account', 'fixture-account'],
      ]) {
        buckets.push(
          createHmac('sha256', key)
            .update(policy + ':' + scope + ':604800\0' + subject)
            .digest(),
        );
      }
    }
    const results = await Promise.allSettled([run(), run()]);
    const outcomes = results.map((result) => {
      if (result.status === 'rejected') {
        const failure = result.reason as {
          stderr?: string;
          killed?: boolean;
          code?: string;
        };
        const stage = failure.stderr?.match(
          /P5_WORKER (?:target|connect|admission) (?:MongoServerSelectionError|MongoNetworkError|ServiceUnavailableException|Error)/,
        )?.[0];
        throw new Error(
          stage ??
            (failure.killed
              ? 'Phase 5 limiter worker timed out.'
              : 'Phase 5 limiter worker failed during startup.'),
        );
      }
      return JSON.parse(result.value.stdout) as Outcome;
    });
    expect(outcomes[0].pid).not.toBe(outcomes[1].pid);
    for (const policy of policies)
      expect(outcomes[0].counts[policy] + outcomes[1].counts[policy]).toBe(2);
    expect(
      await db
        .collection('authRateLimits')
        .countDocuments({ keyHash: { $in: buckets.slice(-10) }, count: 2 }),
    ).toBe(5);
  }, 180_000);

  it('keeps the old factor until fresh proof commits one complete replacement (P5-01 to P5-04, P5-12 to P5-14)', async () => {
    const account = await user();
    const currentBusiness = defaultBusiness;
    const alternateBusiness = await business('p5-other-' + tag);
    const scope = await member(account.id, currentBusiness);
    const alternate = await member(account.id, alternateBusiness, ['OWNER']);
    const foreign = await user();
    const sentinel = await session(await member(foreign.id, currentBusiness));
    const sentinelBefore = await db
      .collection('authSessions')
      .findOne({ _id: sentinel.id });
    const [one, two, passwordOnly, old] = await Promise.all([
      session(scope, true),
      session(alternate, true),
      session(scope),
      factor(account.id),
    ]);
    await get('/me', passwordOnly).expect(401);
    const code = 'QwErTyUiOpAsDfGhJkLzXA';
    const secondCode = 'AaSsDdFfGgHhJjKkLlZzXQ';
    const setId = new Types.ObjectId();
    await db.collection('totpRecoveryCodes').insertMany(
      await Promise.all(
        [code, secondCode].map(async (value) => ({
          userId: account.id,
          totpCredentialId: old.id,
          setId,
          status: 'ACTIVE',
          codeHash: await hashPassword(value),
        })),
      ),
    );
    const inputs = [await login(account.email), await login(account.email)];
    const failureAt = Date.now();
    await db.collection('totpCredentials').updateOne(
      { _id: old.id },
      {
        $set: {
          failureCount: 8,
          recentFailureTimes: Array.from(
            { length: 8 },
            (_, index) => new Date(failureAt - 800 + index),
          ),
        },
      },
    );
    const oldAt = new Date();
    const oldValid = await generateTotp(old.secret, oldAt);
    const oldPrevious = await generateTotp(
      old.secret,
      new Date(+oldAt - 30_000),
    );
    const wrong = ['000000', '111111', '222222'].find(
      (value) => value !== oldValid && value !== oldPrevious,
    )!;
    await post('/2fa/verify', { code: wrong }, inputs[0]).expect(401);
    await post(
      '/change-password',
      {
        currentPassword: password,
        newPassword: 'Fictional changed password',
        code: wrong,
      },
      one,
    ).expect(401);
    const blocked = await db
      .collection('totpCredentials')
      .findOne({ _id: old.id });
    expect(blocked?.failureCount).toBe(10);
    await post(
      '/reauthenticate',
      { password, code: await generateTotp(old.secret, new Date()) },
      one,
    ).expect(401);
    const outcomes = await Promise.all(
      inputs.map((input) =>
        post('/2fa/recovery', { recoveryCode: code }, input),
      ),
    );
    expect(outcomes.map((value) => value.status).sort()).toEqual([202, 401]);
    const winning = outcomes.findIndex((value) => value.status === 202);
    const abandoned = from(outcomes[winning]);
    await post(
      '/2fa/recovery',
      { recoveryCode: secondCode },
      inputs[1 - winning],
    ).expect(409);
    await get('/me', abandoned).expect(401);
    const setup = await post('/2fa/enrolment', {}, abandoned).expect(200);
    const oldEnrollment = setup.body as {
      manualKey: string;
      expiresAt: string;
    };
    await post('/2fa/enrolment', {}, abandoned).expect(200, oldEnrollment);
    const expired = await db.collection('authChallenges').updateOne(
      {
        userId: account.id,
        type: 'TOTP_REPLACEMENT',
        expiresAt: new Date(oldEnrollment.expiresAt),
      },
      { $set: { expiresAt: new Date() } },
    );
    expect(expired.modifiedCount).toBe(1);
    await get('/csrf?kind=challenge', abandoned).expect(401);
    await post('/2fa/enrolment', {}, abandoned).expect(401);
    const recovery = from(
      await post(
        '/2fa/recovery',
        { recoveryCode: secondCode },
        inputs[1 - winning],
      ).expect(202),
    );
    const enrollment = (await post('/2fa/enrolment', {}, recovery).expect(200))
      .body as { manualKey: string };
    expect(enrollment.manualKey).not.toBe(oldEnrollment.manualKey);
    expect(
      (await db.collection('totpCredentials').findOne({ _id: old.id }))?.status,
    ).toBe('ACTIVE');
    const candidate = await generateTotp(enrollment.manualKey, new Date());
    const invalid = candidate === '000000' ? '111111' : '000000';
    await post('/2fa/enrolment/confirm', { code: invalid }, recovery).expect(
      401,
    );
    const spy = recordSpy;
    const record = spy.getMockImplementation()!;
    spy.mockImplementation((...args) =>
      args[1] === 'TOTP_REPLACED'
        ? Promise.reject(new Error('Synthetic transactional audit failure'))
        : record(...args),
    );
    try {
      await post(
        '/2fa/enrolment/confirm',
        { code: await generateTotp(enrollment.manualKey, new Date()) },
        recovery,
      ).expect(503);
    } finally {
      spy.mockImplementation(record);
    }
    expect(
      (await db.collection('totpCredentials').findOne({ _id: old.id }))?.status,
    ).toBe('ACTIVE');
    const completed = await Promise.all(
      [1, 2].map(async () =>
        post(
          '/2fa/enrolment/confirm',
          { code: await generateTotp(enrollment.manualKey, new Date()) },
          recovery,
        ),
      ),
    );
    expect(completed.map((value) => value.status).sort()).toEqual([200, 401]);
    const result = completed.find((value) => value.status === 200)!;
    const { recoveryCodes } = result.body as { recoveryCodes: string[] };
    expect(new Set(recoveryCodes).size).toBe(10);
    const persisted = await db
      .collection<{ codeHash: string; setId: Types.ObjectId }>(
        'totpRecoveryCodes',
      )
      .find({ userId: account.id, status: 'ACTIVE' })
      .toArray();
    expect(persisted).toHaveLength(10);
    expect(
      new Set(persisted.map((entry) => entry.codeHash.split('$')[4])).size,
    ).toBe(10);
    expect(
      persisted.every((entry) => entry.codeHash.startsWith('$argon2id$')),
    ).toBe(true);
    expect(await verifyPassword(persisted[0].codeHash, recoveryCodes[0])).toBe(
      true,
    );
    expect(
      await db
        .collection('totpCredentials')
        .countDocuments({ userId: account.id, status: 'ACTIVE' }),
    ).toBe(1);
    await get('/csrf?kind=challenge', recovery).expect(401);
    await get('/me', from(result)).expect(200);
    await get('/me', one).expect(401);
    await get('/me', two).expect(401);
    expect(
      await db.collection('authSessions').findOne({ _id: sentinel.id }),
    ).toEqual(sentinelBefore);
    await eventually(
      () =>
        messages.filter(
          (message) =>
            message.email === account.email &&
            ['RECOVERY_CODE_USED', 'TOTP_REPLACED'].includes(message.kind),
        ).length === 3,
    );
    expect(
      await db.collection('authSecurityEvents').countDocuments({
        targetUserId: account.id,
        eventType: 'TOTP_REPLACED',
        outcome: 'SUCCESS',
      }),
    ).toBe(1);
  }, 240_000);

  it('pages scope, rotates proof, revokes peers in one business and retains terminal history (P5-06 to P5-10, P5-12)', async () => {
    const account = await user();
    const firstBusiness = await business('p5-scope-' + tag);
    const otherBusiness = await business('p5-remote-' + tag);
    const first = await member(account.id, firstBusiness);
    const other = await member(account.id, otherBusiness);
    const at = new Date();
    const [active, peer, remote] = await Promise.all([
      session(first, false, at),
      session(first, false, at),
      session(other),
    ]);
    const before = await db
      .collection('authSessions')
      .findOne({ _id: active.id });
    const page = (await get('/sessions?limit=1', active).expect(200)).body as {
      items: { id: string }[];
      currentSessionId: string;
      nextCursor: string;
    };
    const newest =
      active.id.toHexString() > peer.id.toHexString() ? active : peer;
    expect(page.items[0]).toEqual({
      id: newest.id.toHexString(),
      createdAt: at.toISOString(),
      lastSeenAt: at.toISOString(),
      expiresAt: new Date(+at + 300_000).toISOString(),
    });
    expect(page.currentSessionId).toBe(active.id.toHexString());
    const next = (
      await get('/sessions?limit=1&cursor=' + page.nextCursor, active).expect(
        200,
      )
    ).body as typeof page;
    expect(next.items[0].id < page.items[0].id).toBe(true);
    expect(next.nextCursor).toBeNull();
    await get('/sessions?cursor=' + page.nextCursor, remote).expect(400);
    expect(
      await db.collection('authSessions').findOne({ _id: active.id }),
    ).toEqual(before);
    const filter = {
      businessId: firstBusiness,
      userId: account.id,
      membershipId: first.membershipId,
      revokedAt: null,
      absoluteExpiresAt: { $gt: at },
      idleExpiresAt: { $gt: at },
    };
    for (const query of [
      filter,
      {
        ...filter,
        $or: [
          { createdAt: { $lt: at } },
          { createdAt: at, _id: { $lt: active.id } },
        ],
      },
    ]) {
      const plan = (await db
        .collection('authSessions')
        .find(query)
        .sort({ createdAt: -1, _id: -1 })
        .limit(2)
        .explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
      };
      expect(JSON.stringify(plan.queryPlanner.winningPlan)).toMatch(
        /auth_session_scoped_(user|membership)/,
      );
    }
    await post('/sessions/revoke-others', {}, active).expect(403);
    await db
      .collection('authSessions')
      .updateOne(
        { _id: active.id },
        { $set: { reauthenticatedAt: new Date(Date.now() - 600_000) } },
      );
    await post('/sessions/revoke-others', {}, active).expect(403);
    await write(
      'delete',
      '/admin/sessions/' + peer.id.toHexString(),
      {},
      active,
    ).expect(403);
    const reauth = await post('/reauthenticate', { password }, active).expect(
      200,
    );
    const rotated = from(reauth);
    expect((reauth.body as { validUntil: string }).validUntil).toBe(
      active.absolute.toISOString(),
    );
    await get('/me', active).expect(401);
    await post(
      '/sessions/revoke-others',
      {},
      { ...rotated, csrf: active.csrf },
    ).expect(403);
    await post('/sessions/revoke-others', {}, rotated).expect(204, '');
    await get('/me', peer).expect(401);
    await write(
      'delete',
      '/auth/sessions/' + peer.id.toHexString(),
      {},
      rotated,
    ).expect(204, '');
    await get('/me', remote).expect(200);
    await get('/me', rotated).expect(200);
    await write(
      'delete',
      '/auth/sessions/' + remote.id.toHexString(),
      {},
      rotated,
    ).expect(404);
    await lifecycle.changeMembershipAuthorization(
      trustedBusinessContext(firstBusiness),
      first.membershipId,
      account.id,
      {
        roles: [MembershipRole.Receptionist],
        status: MembershipStatus.Suspended,
        reasonCode: 'P5_TEST',
      },
    );
    await get('/me', rotated).expect(401);
    await get('/me', remote).expect(200);
    const resetId = new Types.ObjectId();
    const resetProof = createOpaqueToken();
    await db.collection('passwordResetTokens').insertOne({
      _id: resetId,
      userId: account.id,
      selector: resetProof.selector,
      verifierHash: resetProof.verifierHash,
      revokedAt: null,
      usedAt: null,
      expiresAt: new Date(Date.now() + 360_000),
    });
    await lifecycle.changeUserStatus(account.id, UserStatus.Suspended);
    const reset = await db
      .collection<{ revokedAt: Date | null }>('passwordResetTokens')
      .findOne({ _id: resetId });
    expect(reset?.revokedAt).toBeInstanceOf(Date);
    await lifecycle.changeUserStatus(account.id, UserStatus.Active);
    await get('/me', remote).expect(401);
    await eventually(
      () =>
        messages.filter(
          (message) =>
            message.email === account.email &&
            message.kind === 'SESSION_REVOKED',
        ).length === 3,
    );
  }, 180_000);

  it('requires fresh TOTP for admin and code regeneration and consumes a regeneration grant once (P5-05, P5-06, P5-08, P5-09, P5-12)', async () => {
    const [manager, receptionist, owner] = await Promise.all([
      user(),
      user(),
      user(),
    ]);
    const [currentBusiness, remoteBusiness] = await Promise.all([
      business('p5-admin-' + tag),
      business('p5-admin-remote-' + tag),
    ]);
    const managerScope = await member(manager.id, currentBusiness, ['MANAGER']);
    const receptionistScope = await member(receptionist.id, currentBusiness);
    const remoteScope = await member(receptionist.id, remoteBusiness);
    const ownerScope = await member(owner.id, currentBusiness, [
      'OWNER',
      'RECEPTIONIST',
    ]);
    const [actor, peer, other, active] = await Promise.all([
      session(managerScope, true),
      session(receptionistScope),
      session(remoteScope),
      factor(manager.id),
    ]);
    const previousCode = new Types.ObjectId();
    await db.collection('totpRecoveryCodes').insertOne({
      _id: previousCode,
      userId: manager.id,
      totpCredentialId: active.id,
      setId: new Types.ObjectId(),
      status: 'ACTIVE',
      codeHash: await hashPassword('Fictional old saved code'),
    });
    const admin = (membershipId: Types.ObjectId, proof: Proof) =>
      write(
        'delete',
        '/admin/memberships/' + membershipId.toHexString() + '/sessions',
        {},
        proof,
      );
    await admin(receptionistScope.membershipId, actor).expect(403);
    await post('/reauthenticate', { password }, actor).expect(401);
    const currentCode = await generateTotp(active.secret, new Date());
    const rotated = from(
      await post(
        '/reauthenticate',
        { password, code: currentCode },
        actor,
      ).expect(200),
    );
    await post(
      '/reauthenticate',
      { password, code: currentCode },
      rotated,
    ).expect(409);
    await admin(ownerScope.membershipId, rotated).expect(403);
    await admin(managerScope.membershipId, rotated).expect(403);
    await admin(remoteScope.membershipId, rotated).expect(404);
    await admin(receptionistScope.membershipId, rotated).expect(204);
    await admin(receptionistScope.membershipId, rotated).expect(204);
    await get('/me', peer).expect(401);
    await get('/me', other).expect(200);
    const outcomes = await Promise.all(
      [1, 2].map(() => post('/2fa/recovery-codes/regenerate', {}, rotated)),
    );
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      200, 403,
    ]);
    expect(
      await db
        .collection('totpRecoveryCodes')
        .countDocuments({ userId: manager.id, status: 'ACTIVE' }),
    ).toBe(10);
    expect(
      (await db.collection('totpRecoveryCodes').findOne({ _id: previousCode }))
        ?.status,
    ).toBe('REVOKED');
    expect(
      (await db.collection('totpCredentials').findOne({ _id: active.id }))
        ?.status,
    ).toBe('ACTIVE');
    await get('/me', rotated).expect(200);
    await eventually(
      () =>
        messages.filter(
          (msg) =>
            msg.email === receptionist.email && msg.kind === 'SESSION_REVOKED',
        ).length === 1 &&
        messages.filter(
          (msg) =>
            msg.email === manager.email &&
            msg.kind === 'RECOVERY_CODES_REGENERATED',
        ).length === 1,
    );
    const id = (await get('/sessions', rotated).expect(200)).body as {
      currentSessionId: string;
    };
    const revoked = await write(
      'delete',
      '/auth/sessions/' + id.currentSessionId,
      {},
      rotated,
    ).expect(204, '');
    expect(revoked.headers['set-cookie']).toEqual([
      expect.stringContaining('__Host-salon_session=;'),
      expect.stringContaining('__Host-salon_auth_challenge=;'),
    ]);
    await get('/me', rotated).expect(401);
    await eventually(
      async () =>
        (await db.collection('authSecurityEvents').countDocuments({
          targetUserId: manager.id,
          eventType: 'AUTH_MAIL_DELIVERY_SUCCEEDED',
          reasonCode: 'SESSION_REVOKED',
        })) === 1,
    );
  }, 180_000);
});
