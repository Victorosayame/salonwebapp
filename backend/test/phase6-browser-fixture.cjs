const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { ConfigModule, ConfigService } = require('@nestjs/config');
const { getConnectionToken, MongooseModule } = require('@nestjs/mongoose');
const { Test } = require('@nestjs/testing');
const mongoose = require('mongoose');
const { AuthModule } = require('../dist/auth/auth.module');
const { authRequestId } = require('../dist/auth/auth.errors');
const { OnboardingMail } = require('../dist/auth/onboarding-mail');
const { provisionFirstOwner } = require('../dist/auth/provision-owner-command');
const { generateTotp, hashPassword } = require('../dist/auth/auth.crypto');
const { deployDatabaseIndexes } = require('../dist/database/migrations');
const {
  migrationCollection,
  probeTransactions,
} = require('../dist/database/migration-record');
const { configureHttpApplication } = require('../dist/http/application-setup');
const {
  parseAuthRatePolicies,
} = require('../dist/rate-limit/rate-limit.config');
const { RATE_LIMIT_STORE } = require('../dist/rate-limit/rate-limit.store');
const { isolatedTestDatabaseName } = require('./test-database-name.ts');

async function createBrowserFixture(webOrigin, apiOrigin) {
  const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
  const expected = process.env.AUTH_PERSISTENCE_TEST_DATABASE;
  if (
    process.env.AUTH_PERSISTENCE_REQUIRED !== '1' ||
    !uri ||
    !expected ||
    isolatedTestDatabaseName(uri) !== expected ||
    new mongoose.mongo.MongoClient(uri).options.dbName !== expected ||
    (process.env.MONGODB_URI &&
      new mongoose.mongo.MongoClient(process.env.MONGODB_URI).options.dbName ===
        expected)
  ) {
    throw new Error('An explicitly authorized retaining database is required.');
  }
  const api = new URL(apiOrigin);
  if (!['localhost', '127.0.0.1'].includes(api.hostname) || !api.port) {
    throw new Error('Use an explicit loopback API origin.');
  }
  const httpsOptions =
    api.protocol === 'https:'
      ? {
          key: readFileSync(process.env.P6_BROWSER_TLS_KEY),
          cert: readFileSync(process.env.P6_BROWSER_TLS_CERT),
        }
      : undefined;
  const tag = new mongoose.Types.ObjectId().toHexString();
  const slug = 'p6-' + tag;
  const owner = 'p6-owner-' + tag + '@example.test';
  const invitee = 'p6-invite-' + tag + '@example.test';
  const staff = 'p6-staff-' + tag + '@example.test';
  const customer = 'p6-customer-' + tag + '@example.test';
  const emails = [owner, invitee, staff, customer];
  const password = 'Fictional phase six passphrase';
  const messages = [];
  const requests = [];
  const buckets = [];
  const selectors = new Set();
  const config = new ConfigService({
    NODE_ENV: 'production',
    DEFAULT_BUSINESS_SLUG: slug,
    FRONTEND_ORIGIN: webOrigin,
    AUTH_PUBLIC_FRONTEND_URL: webOrigin,
    AUTH_PASSWORD_RECOVERY_ENABLED: true,
    AUTH_PASSWORD_RECOVERY_RESPONSE_MS: 1800,
    TRUSTED_PROXY_CIDRS: [],
    AUTH_CSRF_HMAC_KEY: Buffer.alloc(32, 12),
    AUTH_AUDIT_HMAC_KEY: Buffer.alloc(32, 21),
    AUTH_RATE_LIMIT_HMAC_KEY: Buffer.from(tag.padEnd(32, 'x')),
    AUTH_TOTP_KEYRING: {
      currentKeyId: 'fixture',
      keys: new Map([['fixture', Buffer.alloc(32, 31)]]),
    },
    AUTH_SESSION_IDLE_MINUTES: 30,
    AUTH_SESSION_ABSOLUTE_HOURS: 12,
    AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(
      JSON.stringify({
        totpVerification: { ipLimit: 40, accountLimit: 15 },
        totpEnrolment: { ipLimit: 40, accountLimit: 15 },
        recoveryCodeVerification: { ipLimit: 20, accountLimit: 10 },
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
        serverSelectionTimeoutMS: 20_000,
      }),
      AuthModule,
    ],
  })
    .overrideProvider(ConfigService)
    .useValue(config)
    .overrideProvider(OnboardingMail)
    .useValue({
      send: async (message) => {
        messages.push(message);
      },
    })
    .compile();
  const app = module.createNestApplication({ logger: false, httpsOptions });
  const connection = module.get(getConnectionToken());
  const db = connection.db;
  let baseline;
  const ledger = () =>
    db
      .collection(migrationCollection)
      .find()
      .sort({ migrationId: 1 })
      .toArray();
  async function close() {
    try {
      if (baseline) {
        const ids = await db
          .collection('users')
          .find({ emailNormalized: { $in: emails } })
          .map((row) => row._id)
          .toArray();
        const businessIds = await db
          .collection('businesses')
          .find({ slug })
          .map((row) => row._id)
          .toArray();
        for (const collection of [
          'authSessions',
          'authChallenges',
          'totpCredentials',
          'totpRecoveryCodes',
          'passwordResetTokens',
          'emailVerificationTokens',
          'memberships',
        ]) {
          await db.collection(collection).deleteMany({ userId: { $in: ids } });
        }
        await db
          .collection('authInvitations')
          .deleteMany({ businessId: { $in: businessIds } });
        await db
          .collection('authSecurityEvents')
          .deleteMany({ requestId: { $in: requests } });
        await db
          .collection('authRateLimits')
          .deleteMany({ keyHash: { $in: buckets } });
        await db
          .collection('authChallenges')
          .deleteMany({ selector: { $in: [...selectors] } });
        await db.collection('users').deleteMany({ _id: { $in: ids } });
        await db
          .collection('businesses')
          .deleteMany({ _id: { $in: businessIds } });
        assert.deepEqual(await ledger(), baseline);
        assert.deepEqual(
          await deployDatabaseIndexes(
            db,
            'verify',
            'phase-6-browser-postflight',
            'auth-baseline',
          ),
          { verified: 39, created: 0 },
        );
      }
    } finally {
      await app.close();
    }
  }
  try {
    assert.equal(db.databaseName, expected);
    assert.deepEqual(
      await deployDatabaseIndexes(
        db,
        'verify',
        'phase-6-browser-preflight',
        'auth-baseline',
      ),
      { verified: 39, created: 0 },
    );
    baseline = await ledger();
    assert.deepEqual(
      baseline
        .slice(0, 2)
        .map(({ migrationId, checksum }) => [migrationId, checksum]),
      [
        [
          '0001-core-indexes',
          '9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc',
        ],
        [
          '0002-auth-indexes',
          'e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870',
        ],
      ],
    );
    await probeTransactions(connection);
    const store = module.get(RATE_LIMIT_STORE);
    const admit = store.admit.bind(store);
    store.admit = (bucket) => {
      buckets.push(bucket.keyHash);
      return admit(bucket);
    };
    app.use((req, res, next) => {
      requests.push(authRequestId(req));
      // Track pre-authentication selectors without storing verifier material.
      if (req.method === 'POST' && req.url === '/api/v1/auth/csrf') {
        res.once('finish', () => {
          const cookie = res.getHeader('Set-Cookie');
          for (const value of Array.isArray(cookie) ? cookie : []) {
            const match = /^__Host-salon_auth_challenge=([\w-]{22})\./.exec(
              value,
            );
            if (match) selectors.add(match[1]);
          }
        });
      }
      next();
    });
    const result = await provisionFirstOwner(
      connection,
      slug,
      {
        business: {
          name: 'Fictional Browser Salon',
          slug,
          contact: {
            phoneE164: '+2348012345678',
            address: { city: 'Lagos', state: 'Lagos', countryCode: 'NG' },
          },
          openingHours: Array.from({ length: 7 }, (_, i) => ({
            isoWeekday: i + 1,
            intervals: [],
          })),
        },
        owner: { email: owner, displayName: 'Fictional Owner' },
      },
      async () => password,
    );
    const businessId = new mongoose.Types.ObjectId(result.businessId);
    const passwordHash = await hashPassword(password);
    for (const [email, role] of [
      [staff, 'STAFF'],
      [customer, 'CUSTOMER'],
    ]) {
      const { insertedId: userId } = await db.collection('users').insertOne({
        status: 'ACTIVE',
        emailNormalized: email,
        emailVerifiedAt: new Date(),
        displayName: 'Fictional Member',
        passwordHash,
      });
      await db.collection('memberships').insertOne({
        businessId,
        userId,
        roles: [role],
        status: 'ACTIVE',
        history: [],
        ...(role === 'STAFF'
          ? { staffProfileId: new mongoose.Types.ObjectId() }
          : {}),
      });
    }
    configureHttpApplication(app, config);
    await app.listen(Number(api.port), api.hostname);
    return {
      owner,
      invitee,
      staff,
      customer,
      password,
      message: (kind, email) =>
        messages.findLast((item) => item.kind === kind && item.email === email)
          ?.link,
      notice: (kind, email) =>
        messages.some((item) => item.kind === kind && item.email === email),
      generateTotp,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { createBrowserFixture };
