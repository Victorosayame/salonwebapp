import { jest } from '@jest/globals';
import { setTimeout as pause } from 'node:timers/promises';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import mongoose, { Types, type Connection } from 'mongoose';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { AuthService } from '../src/auth/auth.service';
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
import {
  migrationCollection,
  probeTransactions,
} from '../src/database/migration-record';
import { deployDatabaseIndexes } from '../src/database/migrations';
import { configureHttpApplication } from '../src/http/application-setup';
import { parseAuthRatePolicies } from '../src/rate-limit/rate-limit.config';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../src/rate-limit/rate-limit.store';
import { isolatedTestDatabaseName } from './test-database-name';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('An authorized test URI is required.');

(uri ? describe : describe.skip)('Phase 4 retaining Atlas HTTP', () => {
  const tag = new Types.ObjectId().toHexString();
  const origin = 'https://salon.example';
  const base = '/api/v1/auth';
  const key = Buffer.alloc(32, 19);
  const keyring = {
    currentKeyId: 'primary',
    keys: new Map([['primary', key]]),
  };
  const original = 'Fictional initial password';
  const replacement = '  Fictional updated password 🔑  ';
  const ids = new Map<string, Types.ObjectId[]>();
  const users: Types.ObjectId[] = [];
  const requests: string[] = [];
  const preAuthSelectors: string[] = [];
  const bucketHashes: Buffer[] = [];
  const messages: AuthMailMessage[] = [];
  const rejectedAddresses = new Set<string>();
  const delayedAddresses = new Map<string, Promise<void>>();
  let started = false;
  let app: NestExpressApplication;
  let db: NonNullable<Connection['db']>;
  let audit: PasswordAudit;
  let auth: AuthService;
  let baseline: unknown;
  let originalHash: string;
  const newId = (collection: string) => {
    const id = new Types.ObjectId();
    const existing = ids.get(collection) ?? [];
    existing.push(id);
    ids.set(collection, existing);
    return id;
  };
  const ledger = () =>
    db
      .collection(migrationCollection)
      .find()
      .sort({ migrationId: 1 })
      .toArray();
  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object) =>
    http()
      .post(base + path)
      .set('Origin', origin)
      .send(body);
  const waitFor = async <T>(
    read: () => T | undefined | Promise<T | undefined>,
  ) => {
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const result = await read();
      if (result !== undefined) return result;
      await pause(35);
    }
    throw new Error('Expected fixture outcome did not arrive.');
  };

  beforeAll(async () => {
    if (!uri) throw new Error('Required Atlas URI missing.');
    const expected = process.env.AUTH_PERSISTENCE_TEST_DATABASE;
    if (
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
      DEFAULT_BUSINESS_SLUG: 'password-' + tag,
      AUTH_CSRF_HMAC_KEY: key,
      AUTH_AUDIT_HMAC_KEY: key,
      AUTH_RATE_LIMIT_HMAC_KEY: Buffer.from(tag.padEnd(32, 'x')),
      AUTH_TOTP_KEYRING: keyring,
      AUTH_SESSION_IDLE_MINUTES: 30,
      AUTH_SESSION_ABSOLUTE_HOURS: 12,
      AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(
        JSON.stringify({
          passwordRecovery: { ipLimit: 50, accountLimit: 15 },
          passwordResetTokenAttempt: { ipLimit: 120, accountLimit: 15 },
          passwordChange: { ipLimit: 50, accountLimit: 15 },
        }),
      ),
    });
    const mod = await Test.createTestingModule({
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
          if (rejectedAddresses.has(message.email))
            return Promise.reject(
              new Error('private fixture transport failure'),
            );
          messages.push(message);
          return delayedAddresses.get(message.email) ?? Promise.resolve();
        },
      })
      .compile();
    app = mod.createNestApplication<NestExpressApplication>({ logger: false });
    const connection = mod.get<Connection>(getConnectionToken());
    if (!connection.db || connection.db.databaseName !== expected)
      throw new Error('Wrong connected test target.');
    db = connection.db;
    expect(
      await deployDatabaseIndexes(
        db,
        'verify',
        'phase-4-preflight',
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
    started = true;
    audit = mod.get<PasswordAudit, PasswordAudit>(PasswordAudit);
    auth = mod.get<AuthService, AuthService>(AuthService);
    const store = mod.get<RateLimitStore, RateLimitStore>(RATE_LIMIT_STORE);
    const admit = store.admit.bind(store) as RateLimitStore['admit'];
    jest.spyOn(store, 'admit').mockImplementation((bucket) => {
      bucketHashes.push(bucket.keyHash);
      return admit(bucket);
    });
    app.use((req: Request, _res: Response, next: NextFunction) => {
      requests.push(authRequestId(req));
      next();
    });
    configureHttpApplication(app, config);
    await app.init();
    originalHash = await hashPassword(original);
  }, 60_000);

  afterAll(async () => {
    try {
      if (!started) return;
      await db
        .collection('authRateLimits')
        .deleteMany({ keyHash: { $in: bucketHashes } });
      await db
        .collection('authSecurityEvents')
        .deleteMany({ requestId: { $in: requests } });
      await db
        .collection('authChallenges')
        .deleteMany({ selector: { $in: preAuthSelectors } });
      await db
        .collection('passwordResetTokens')
        .deleteMany({ userId: { $in: users } });
      for (const [name, owned] of [...ids].reverse()) {
        await db.collection(name).deleteMany({ _id: { $in: owned } });
        expect(
          await db.collection(name).countDocuments({ _id: { $in: owned } }),
        ).toBe(0);
      }
      expect(await ledger()).toEqual(baseline);
      expect(
        await deployDatabaseIndexes(
          db,
          'verify',
          'phase-4-postflight',
          'auth-baseline',
        ),
      ).toEqual({ verified: 39, created: 0 });
    } finally {
      await app?.close();
    }
  }, 60_000);

  const createUser = async (
    status = 'ACTIVE',
    verified = true,
    hasPassword = true,
  ) => {
    const userId = newId('users');
    users.push(userId);
    const email = `password-${userId.toHexString()}@example.test`;
    const verifiedAt = new Date();
    await db.collection('users').insertOne({
      _id: userId,
      status,
      emailNormalized: email,
      emailVerifiedAt: verified ? verifiedAt : null,
      displayName: 'Fictional Account',
      passwordHash: hasPassword ? originalHash : null,
    });
    return { userId, email, verifiedAt };
  };

  const createSession = async (
    userId: Types.ObjectId,
    roles = ['RECEPTIONIST'],
    slug?: string,
  ) => {
    const businessId = newId('businesses');
    const membershipId = newId('memberships');
    const id = newId('authSessions');
    const issued = createOpaqueToken();
    const at = new Date();
    await db.collection('businesses').insertOne({
      _id: businessId,
      status: 'ACTIVE',
      name: 'Fixture business',
      slug: slug ?? 'password-' + businessId.toHexString(),
    });
    await db.collection('memberships').insertOne({
      _id: membershipId,
      businessId,
      userId,
      roles,
      status: 'ACTIVE',
      history: [],
    });
    await db.collection('authSessions').insertOne({
      _id: id,
      businessId,
      membershipId,
      userId,
      selector: issued.selector,
      verifierHash: issued.verifierHash,
      lastSeenAt: at,
      createdAt: at,
      idleExpiresAt: new Date(+at + 300_000),
      absoluteExpiresAt: new Date(+at + 600_000),
      revokedAt: null,
      authenticationMethods: roles.includes('OWNER')
        ? ['PASSWORD', 'TOTP']
        : ['PASSWORD'],
    });
    return {
      id,
      businessId,
      membershipId,
      cookie: '__Host-salon_session=' + issued.token,
      csrf: deriveCsrfToken('session', issued.token, key),
    };
  };

  const forgot = (email: string) => post('/forgot-password', { email });
  const proof = (token: string) => post('/reset-password/verify', { token });
  const reset = (token: string, next = replacement) =>
    post('/reset-password', { token, newPassword: next });
  const checkSession = (cookie: string) =>
    http()
      .get(base + '/me')
      .set('Cookie', cookie);
  const change = (session: { cookie: string; csrf: string }, code?: string) =>
    post('/change-password', {
      currentPassword: original,
      newPassword: replacement,
      ...(code ? { code } : {}),
    })
      .set('Cookie', session.cookie)
      .set('X-CSRF-Token', session.csrf);
  const getPassword = async (id: Types.ObjectId) =>
    (await db
      .collection<{ passwordHash: string }>('users')
      .findOne({ _id: id }))!.passwordHash;
  const latestReset = (email: string) =>
    [...messages]
      .reverse()
      .find((m) => m.kind === 'PASSWORD_RESET' && m.email === email);
  const tokenFrom = (message: AuthMailMessage) => {
    if (!('link' in message)) throw new Error('Expected reset email.');
    return new URLSearchParams(new URL(message.link).hash.slice(1)).get(
      'token',
    )!;
  };
  const issue = async (email: string) => {
    const previous = latestReset(email);
    await forgot(email).expect(202);
    return tokenFrom(
      await waitFor(() => {
        const current = latestReset(email);
        return current !== previous ? current : undefined;
      }),
    );
  };

  it('keeps forgot responses generic and records redacted mail failure (P4-1, P4-2, P4-13, P4-14)', async () => {
    const { email, userId } = await createUser();
    const ineligible = [
      await createUser('SUSPENDED'),
      await createUser('ACTIVE', false),
      await createUser('ACTIVE', true, false),
    ];
    rejectedAddresses.add(email);
    const asked = await forgot(email).expect(202);
    for (const item of [
      ...ineligible,
      { email: 'absent-' + tag + '@example.test' },
    ])
      await forgot(item.email).expect(202, asked.body as object);
    const event = await waitFor(
      async () =>
        (await db.collection('authSecurityEvents').findOne({
          targetUserId: userId,
          eventType: 'AUTH_MAIL_DELIVERY_FAILED',
        })) ?? undefined,
    );
    expect(JSON.stringify(event)).not.toMatch(
      /example\.test|private fixture transport failure|#token/,
    );
    rejectedAddresses.delete(email);
    const token = await issue(email);
    expect(token).toEqual(expect.any(String));
    expect(
      messages.some((m) => ineligible.some((u) => m.email === u.email)),
    ).toBe(false);
  });

  it('samples forgot response latency without waiting for mail completion (P4-1, P4-13)', async () => {
    const eligible = await createUser();
    let release: (() => void) | undefined;
    const delivery = new Promise<void>((resolve) => {
      release = resolve;
    });
    delayedAddresses.set(eligible.email, delivery);
    const samples: { eligibleMs: number[]; absentMs: number[] } = {
      eligibleMs: [],
      absentMs: [],
    };
    try {
      for (let i = 0; i < 3; i++) {
        const startedAt = performance.now();
        const received = await forgot(eligible.email)
          .timeout({ deadline: 12_000 })
          .expect(202);
        samples.eligibleMs.push(Math.round(performance.now() - startedAt));
        const absentAt = performance.now();
        await forgot(`absent-${tag}-${i}@example.test`).expect(
          202,
          received.body as object,
        );
        samples.absentMs.push(Math.round(performance.now() - absentAt));
      }
    } finally {
      delayedAddresses.delete(eligible.email);
      release?.();
    }
    // Retaining measurements guide calibration. Shared runners are too noisy
    // for a wall clock equality assertion.
    console.info('Phase 4 forgot response latency samples (ms)', samples);
  }, 60_000);

  it('rotates stale slots and verifies repeatedly without mutation (P4-2, P4-3, P4-4, P4-5)', async () => {
    const account = await createUser();
    const first = await issue(account.email);
    const tokens = db.collection<{
      selector: string;
      userId: Types.ObjectId;
      usedAt: Date | null;
      revokedAt: Date | null;
      expiresAt: Date;
      createdAt: Date;
    }>('passwordResetTokens');
    const firstRow = (await tokens.findOne({ userId: account.userId }))!;
    expect(firstRow).toMatchObject({
      emailNormalizedSnapshot: account.email,
      emailVerifiedAtSnapshot: account.verifiedAt,
    });
    expect(
      firstRow.expiresAt.getTime() - firstRow.createdAt.getTime(),
    ).toBeCloseTo(1_800_000, -3);
    expect(JSON.stringify(firstRow)).not.toContain(first);
    await http().get('/reset-password').expect(404);
    await http()
      .head(base + '/reset-password/verify')
      .expect(404);
    await proof(first).expect(204);
    await proof(first).expect(204);
    expect(await tokens.findOne({ _id: firstRow._id })).toEqual(firstRow);
    await tokens.updateOne(
      { _id: firstRow._id },
      { $set: { expiresAt: new Date() } },
    );
    await proof(first).expect(400);
    await Promise.all([
      forgot(account.email).expect(202),
      forgot(account.email).expect(202),
    ]);
    const current = (await tokens.findOne({
      userId: account.userId,
      usedAt: null,
      revokedAt: null,
    }))!;
    expect(
      await tokens.countDocuments({
        userId: account.userId,
        usedAt: null,
        revokedAt: null,
      }),
    ).toBe(1);
    expect(current.selector).not.toEqual(parseOpaqueToken(first)?.selector);
    await proof(first).expect(400);
    const latest = await waitFor(() =>
      messages.find(
        (m) =>
          m.kind === 'PASSWORD_RESET' &&
          parseOpaqueToken(tokenFrom(m))?.selector === current.selector,
      ),
    );
    const token = tokenFrom(latest);
    await db
      .collection('users')
      .updateOne(
        { _id: account.userId },
        { $set: { emailVerifiedAt: new Date(+account.verifiedAt + 1) } },
      );
    await proof(token).expect(400);
    await reset(token).expect(400);
  });

  it('rolls back failed reset, then consumes once and revokes only the target across businesses (P4-6, P4-7, P4-8, P4-11, P4-15)', async () => {
    const { userId, email } = await createUser();
    const foreign = await createUser();
    const [one, two, sentinel] = await Promise.all([
      createSession(userId),
      createSession(userId),
      createSession(foreign.userId),
    ]);
    const factorId = newId('totpCredentials');
    const secret = createTotpSecret();
    const factor = {
      _id: factorId,
      userId,
      status: 'ACTIVE',
      ...encryptTotpSecret(secret, factorId.toHexString(), keyring),
      lastAcceptedStep: 1,
    };
    await db.collection('totpCredentials').insertOne(factor);
    await db
      .collection('authSessions')
      .updateMany(
        { _id: { $in: [one.id, two.id] } },
        { $set: { authenticationMethods: ['PASSWORD', 'TOTP'] } },
      );
    const beforeFactor = await db
      .collection('totpCredentials')
      .findOne({ _id: factorId });
    const beforeSentinel = await db
      .collection('authSessions')
      .findOne({ _id: sentinel.id });
    const challengeId = newId('authChallenges');
    await db.collection('authChallenges').insertOne({
      _id: challengeId,
      userId,
      type: 'SECOND_FACTOR',
      consumedAt: null,
      revokedAt: null,
      ...omitSecret(createOpaqueToken()),
    });
    const token = await issue(email);
    await reset(token, original).expect(422);
    await reset(token, 'short').expect(422);
    const record = audit.record.bind(audit) as PasswordAudit['record'];
    const failure = jest
      .spyOn(audit, 'record')
      .mockImplementation((...args) => {
        if (args[1] === 'PASSWORD_RESET_COMPLETED')
          return Promise.reject(new Error('Injected transaction failure.'));
        return record(...args);
      });
    try {
      await reset(token).expect(503);
    } finally {
      failure.mockRestore();
    }
    await proof(token).expect(204);
    await checkSession(one.cookie).expect(200);
    expect(await getPassword(userId)).toBe(originalHash);
    const results = await Promise.all([reset(token), reset(token)]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 400]);
    expect(
      results.find((r) => r.status === 204)?.headers['set-cookie'],
    ).toBeUndefined();
    expect(await verifyPassword(await getPassword(userId), replacement)).toBe(
      true,
    );
    await checkSession(one.cookie).expect(401);
    await checkSession(two.cookie).expect(401);
    await checkSession(sentinel.cookie).expect(200);
    expect(
      await db.collection('authSessions').findOne({ _id: sentinel.id }),
    ).toEqual(beforeSentinel);
    expect(
      await db.collection('totpCredentials').findOne({ _id: factorId }),
    ).toEqual(beforeFactor);
    expect(
      (
        await db
          .collection<{ revokedAt: Date }>('authChallenges')
          .findOne({ _id: challengeId })
      )?.revokedAt,
    ).toBeInstanceOf(Date);
    expect(
      await db.collection('authSecurityEvents').countDocuments({
        targetUserId: userId,
        eventType: 'PASSWORD_RESET_COMPLETED',
      }),
    ).toBe(1);
    await waitFor(() =>
      messages.find(
        (m) => m.email === email && m.kind === 'PASSWORD_RESET_COMPLETED',
      ),
    );
  }, 60_000);

  it('requires fresh TOTP, revokes current and other sessions and rejects old CSRF (P4-9, P4-10, P4-11)', async () => {
    const { userId, email } = await createUser();
    const [one, two] = await Promise.all([
      createSession(userId, ['OWNER']),
      createSession(userId),
    ]);
    const factorId = newId('totpCredentials');
    const secret = createTotpSecret();
    await db.collection('totpCredentials').insertOne({
      _id: factorId,
      userId,
      status: 'ACTIVE',
      ...encryptTotpSecret(secret, factorId.toHexString(), keyring),
      lastAcceptedStep: Math.floor(Date.now() / 30_000) - 1,
    });
    const token = await issue(email);
    await change(one).expect(401);
    const step = Math.floor(Date.now() / 30_000);
    const code = await generateTotp(secret, new Date(step * 30_000));
    const results = await Promise.all([change(one, code), change(one, code)]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 401]);
    expect(
      results.find((r) => r.status === 204)?.headers['set-cookie'],
    ).toHaveLength(2);
    await checkSession(one.cookie).expect(401);
    await checkSession(two.cookie).expect(401);
    await change(one, code).expect(401);
    await proof(token).expect(400);
    expect(
      await db.collection('totpCredentials').findOne({ _id: factorId }),
    ).toMatchObject({ status: 'ACTIVE', lastAcceptedStep: step });
    await waitFor(() =>
      messages.find((m) => m.email === email && m.kind === 'PASSWORD_CHANGED'),
    );
  }, 60_000);

  it('serializes competing reset and password change (P4-11)', async () => {
    const user = await createUser();
    const session = await createSession(user.userId);
    const token = await issue(user.email);
    const outcomes = await Promise.all([reset(token), change(session)]);
    expect(outcomes.filter((response) => response.status === 204)).toHaveLength(
      1,
    );
    await checkSession(session.cookie).expect(401);
    await proof(token).expect(400);
    expect(
      await verifyPassword(await getPassword(user.userId), replacement),
    ).toBe(true);
    await waitFor(() =>
      messages.find((m) => m.email === user.email && 'at' in m),
    );
  }, 60_000);

  it('rechecks business, membership, user and revocation after initial session proof (P4-9, P4-11)', async () => {
    const { userId } = await createUser();
    const session = await createSession(userId);
    const authenticate = auth.authenticateSession.bind(
      auth,
    ) as AuthService['authenticateSession'];
    const rows = [
      {
        collection: 'businesses',
        id: session.businessId,
        patch: { status: 'INACTIVE' },
      },
      {
        collection: 'memberships',
        id: session.membershipId,
        patch: { status: 'SUSPENDED' },
      },
      { collection: 'users', id: userId, patch: { status: 'SUSPENDED' } },
      {
        collection: 'authSessions',
        id: session.id,
        patch: { revokedAt: new Date() },
      },
    ];
    for (const { collection, id, patch } of rows) {
      const intercept = jest
        .spyOn(auth, 'authenticateSession')
        .mockImplementationOnce(async (...args) => {
          const before = await authenticate(...args);
          await db
            .collection(collection)
            .updateOne({ _id: id }, { $set: patch });
          return before;
        });
      try {
        await change(session).expect(401);
        expect(await getPassword(userId)).toBe(originalHash);
      } finally {
        intercept.mockRestore();
        await db.collection(collection).updateOne(
          { _id: id },
          {
            $set:
              collection === 'authSessions'
                ? { revokedAt: null }
                : { status: 'ACTIVE' },
          },
        );
      }
    }
  }, 60_000);

  it('invalidates old login or TOTP proof when a reset races authentication (P4-8, P4-11)', async () => {
    const { userId, email } = await createUser();
    await createSession(userId, ['OWNER'], 'password-' + tag);
    const factorId = newId('totpCredentials');
    const secret = createTotpSecret();
    await db.collection('totpCredentials').insertOne({
      _id: factorId,
      userId,
      status: 'ACTIVE',
      ...encryptTotpSecret(secret, factorId.toHexString(), keyring),
      lastAcceptedStep: null,
    });
    const extract = (headers: unknown) => {
      const cookies = headers as string[];
      const cookie = cookies
        .find((value) => !value.includes('=;'))!
        .split(';')[0];
      if (cookie.includes('auth_challenge')) {
        const parsed = parseOpaqueToken(cookie.slice(cookie.indexOf('=') + 1));
        if (parsed) preAuthSelectors.push(parsed.selector);
      }
      return cookie;
    };
    const startLogin = async (password: string) => {
      const bootstrap = await post('/csrf', {}).expect(200);
      return post('/login', { email, password })
        .set('Cookie', extract(bootstrap.headers['set-cookie']))
        .set(
          'X-CSRF-Token',
          (bootstrap.body as { csrfToken: string }).csrfToken,
        );
    };
    const old = await startLogin(original);
    expect(old.status).toBe(202);
    const oldCookie = extract(old.headers['set-cookie']);
    const oldCsrf = (old.body as { csrfToken: string }).csrfToken;
    const token = await issue(email);
    const code = await generateTotp(secret, new Date());
    const [resolved, resetResult] = await Promise.all([
      post('/2fa/verify', { code })
        .set('Cookie', oldCookie)
        .set('X-CSRF-Token', oldCsrf),
      reset(token),
    ]);
    expect(resetResult.status).toBe(204);
    if (resolved.status === 200)
      await checkSession(extract(resolved.headers['set-cookie'])).expect(401);
    else expect([401, 409]).toContain(resolved.status);
    const fresh = await startLogin(replacement);
    expect(fresh.status).toBe(202);
    expect(fresh.body).toMatchObject({ next: 'VERIFY_TOTP' });
    extract(fresh.headers['set-cookie']);
    const stale = await startLogin(original);
    expect(stale.status).toBe(401);
    await waitFor(() =>
      messages.find(
        (m) => m.email === email && m.kind === 'PASSWORD_RESET_COMPLETED',
      ),
    );
  }, 60_000);
});

function omitSecret({
  selector,
  verifierHash,
}: ReturnType<typeof createOpaqueToken>) {
  return { selector, verifierHash };
}
