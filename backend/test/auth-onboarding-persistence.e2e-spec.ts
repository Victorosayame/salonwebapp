import { jest } from '@jest/globals';
import { setTimeout as pause } from 'node:timers/promises';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type {
  NextFunction,
  Request,
  Response as ExpressResponse,
} from 'express';
import mongoose, { type Connection, Types } from 'mongoose';
import request, { type Response } from 'supertest';

import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../src/auth/auth.module';
import { AuthService } from '../src/auth/auth.service';
import { authRequestId } from '../src/auth/auth.errors';
import {
  generateTotp,
  parseOpaqueCredential,
  verifyPassword,
} from '../src/auth/auth.crypto';
import { EmailVerificationService } from '../src/auth/email-verification.service';
import { InvitationService } from '../src/auth/invitation.service';
import {
  OnboardingMail,
  type OnboardingMessage,
} from '../src/auth/onboarding-mail';
import { provisionFirstOwner } from '../src/auth/provision-owner-command';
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
import { barrier } from './transaction-barrier';
import { StaffModule } from '../src/staff/staff.module';
import { SchedulingModule } from '../src/scheduling/scheduling.module';
import { SchedulingService } from '../src/scheduling/scheduling.service';
import { businessLocalDate } from '../src/scheduling/working-time';
import { OwnershipLifecycleService } from '../src/core/ownership-lifecycle.service';
import { MembershipRole, MembershipStatus } from '../src/core/core.enums';
import { trustedBusinessContext } from '../src/core/trusted-business-context';
import { UserRepository } from '../src/users/user.repository';
import type { MigrationRecord } from '../src/database/migration-record';

const uri = process.env.AUTH_PERSISTENCE_TEST_MONGODB_URI;
const phaseFour = process.env.SPEC_0005_PHASE4_ATLAS === '1';
const phaseThree = phaseFour || process.env.SCHEDULING_PHASE3_ATLAS === '1';
const phaseTwo = phaseThree || process.env.STAFF_PHASE2_ATLAS === '1';
if (process.env.AUTH_PERSISTENCE_REQUIRED === '1' && !uri)
  throw new Error('An authorized test URI is required.');

(uri ? describe : describe.skip)(
  'Phase 3 onboarding over HTTP on retaining Atlas',
  () => {
    const tag = new Types.ObjectId().toHexString();
    const slug = `onboarding-${tag}`;
    const origin = 'https://salon.example';
    const password = '  Phase 3 fictional 🔑 password  ';
    const ownerEmail = `owner-${tag}@example.test`;
    const inviteEmail = `staff-${tag}@example.test`;
    const messages: OnboardingMessage[] = [];
    const unavailableMailboxes = new Set<string>();
    const selectors: string[] = [];
    const requestIds: string[] = [];
    let rateAdmissions: jest.SpiedFunction<RateLimitStore['admit']>;
    const inviteBase = '/business/memberships/invitations';
    let app: NestExpressApplication;
    let connection: Connection;
    let db: NonNullable<Connection['db']>;
    let migrated: unknown;
    let admin: ReturnType<typeof credential>;
    let ownership: OwnershipLifecycleService;
    let usersRepository: UserRepository;
    let scheduling: SchedulingService;

    const settings = (businessSlug: string, email: string) => ({
      business: {
        name: 'Fictional Salon',
        slug: businessSlug,
        contact: {
          phoneE164: '+2348012345678',
          whatsappE164: null,
          email: null,
          address: {
            line1: null,
            line2: null,
            city: 'Lagos',
            state: 'Lagos',
            countryCode: 'NG',
          },
        },
        openingHours: Array.from({ length: 7 }, (_, i) => ({
          isoWeekday: i + 1,
          intervals: [],
        })),
      },
      owner: { email, displayName: 'Fictional Owner' },
    });

    beforeAll(async () => {
      if (
        !uri ||
        uri === process.env.MONGODB_URI ||
        isolatedTestDatabaseName(uri) !== 'salon_test_002' ||
        process.env.AUTH_PERSISTENCE_TEST_DATABASE !== 'salon_test_002' ||
        new mongoose.mongo.MongoClient(uri).options.dbName !==
          'salon_test_002' ||
        (process.env.MONGODB_URI &&
          new mongoose.mongo.MongoClient(process.env.MONGODB_URI).options
            .dbName === 'salon_test_002')
      )
        throw new Error('Use only the authorized retaining Atlas database.');
      const config = new ConfigService({
        NODE_ENV: 'production',
        FRONTEND_ORIGIN: origin,
        DEFAULT_BUSINESS_SLUG: slug,
        TRUSTED_PROXY_CIDRS: [],
        AUTH_CSRF_HMAC_KEY: Buffer.alloc(32, 21),
        AUTH_AUDIT_HMAC_KEY: Buffer.alloc(32, 22),
        AUTH_RATE_LIMIT_HMAC_KEY: Buffer.from(tag.padEnd(32, 'x')),
        AUTH_TOTP_KEYRING: {
          currentKeyId: 'primary',
          keys: new Map([['primary', Buffer.alloc(32, 23)]]),
        },
        AUTH_SESSION_IDLE_MINUTES: 30,
        AUTH_SESSION_ABSOLUTE_HOURS: 12,
        AUTH_AUDIT_RETENTION_DAYS: 90,
        AUTH_RATE_LIMIT_POLICIES: parseAuthRatePolicies(
          '{"login":{"ipLimit":80},"emailVerificationResend":{"ipLimit":80},"invitationCreation":{"ipLimit":80}}',
        ),
      });
      const fixture = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          MongooseModule.forRoot(uri, {
            autoCreate: false,
            autoIndex: false,
            retryAttempts: 0,
            serverSelectionTimeoutMS: 10000,
          }),
          AuthModule,
          StaffModule,
          SchedulingModule,
        ],
      })
        .overrideProvider(ConfigService)
        .useValue(config)
        .overrideProvider(OnboardingMail)
        .useValue({
          send: (message: OnboardingMessage) => {
            if (unavailableMailboxes.has(message.email))
              return Promise.reject(new Error('Fixture mail unavailable.'));
            messages.push(message);
            return Promise.resolve();
          },
        })
        .compile();
      ownership = fixture.get(OwnershipLifecycleService);
      usersRepository = fixture.get(UserRepository);
      scheduling = fixture.get(SchedulingService);
      app = fixture.createNestApplication<NestExpressApplication>({
        logger: false,
      });
      const store = fixture.get<RateLimitStore, RateLimitStore>(
        RATE_LIMIT_STORE,
      );
      rateAdmissions = jest.spyOn(store, 'admit');
      app.use((req: Request, res: ExpressResponse, next: NextFunction) => {
        const id = authRequestId(req);
        requestIds.push(id);
        res.setHeader('X-Test-Request-Id', id);
        next();
      });
      connection = fixture.get<Connection>(getConnectionToken());
      if (connection.db?.databaseName !== 'salon_test_002')
        throw new Error('Wrong connected database.');
      db = connection.db;
      await deployDatabaseIndexes(
        db,
        'verify',
        'phase-3-http-preflight',
        'auth-baseline',
      );
      await probeTransactions(connection);
      if (phaseFour) {
        expect(
          await deployDatabaseIndexes(db, 'verify', 'phase-4-preflight'),
        ).toEqual({
          verified: 57,
          created: 0,
        });
        expect(await db.collection(migrationCollection).countDocuments()).toBe(
          5,
        );
      } else if (phaseTwo) {
        const records = db.collection<MigrationRecord>(migrationCollection);
        const before = await records.find().sort({ migrationId: 1 }).toArray();
        if (phaseThree) {
          expect(
            await deployDatabaseIndexes(
              db,
              'verify',
              'schedule-baseline',
              'staff-baseline',
            ),
          ).toEqual({ verified: 45, created: 0 });
        }
        expect(
          await deployDatabaseIndexes(
            db,
            'verify',
            'staff-baseline',
            'catalogue-baseline',
          ),
        ).toEqual({ verified: 42, created: 0 });
        expect(
          before.slice(0, 4).map(({ migrationId }) => migrationId),
        ).toEqual(
          before.length === 3
            ? [
                '0001-core-indexes',
                '0002-auth-indexes',
                '0003-services-staff-schedules',
              ]
            : [
                '0001-core-indexes',
                '0002-auth-indexes',
                '0003-services-staff-schedules',
                '0004-staff-profiles',
              ],
        );
        const applied = await deployDatabaseIndexes(
          db,
          'create',
          'staff-phase-two',
          'staff-baseline',
        );
        expect(applied.verified).toBe(45);
        expect(applied.created).toBeLessThanOrEqual(
          before.length === 3 ? 3 : 0,
        );
        const after = await records.find().sort({ migrationId: 1 }).toArray();
        expect(after.slice(0, 4)).toHaveLength(4);
        expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
        expect(
          await deployDatabaseIndexes(
            db,
            'create',
            'staff-replay',
            'staff-baseline',
          ),
        ).toEqual({ verified: 45, created: 0 });
        if (phaseThree) {
          const result = await deployDatabaseIndexes(
            db,
            'create',
            'schedule-apply',
          );
          expect(result).toEqual({
            verified: 57,
            created: after.length === 4 ? 1 : 0,
          });
          const ledger = await records
            .find()
            .sort({ migrationId: 1 })
            .toArray();
          expect(ledger.slice(0, 4)).toEqual(after.slice(0, 4));
          expect(ledger.map(({ migrationId }) => migrationId).at(-1)).toBe(
            '0005-staff-schedules',
          );
          expect(ledger).toHaveLength(6);
          expect(
            await deployDatabaseIndexes(db, 'create', 'schedule-replay'),
          ).toEqual({ verified: 57, created: 0 });
        }
      }
      migrated = await db
        .collection(migrationCollection)
        .find()
        .sort({ migrationId: 1 })
        .toArray();
      configureHttpApplication(app, config);
      await app.init();
    }, 180_000);

    afterAll(async () => {
      try {
        if (!db || !migrated) return;
        const emailNormalized = { $regex: `-${tag}@example\\.test$` };
        const users = await db
          .collection('users')
          .find({ emailNormalized })
          .toArray();
        const userId = { $in: users.map((user) => user._id) };
        const businesses = await db
          .collection('businesses')
          .find({ slug: { $in: [slug, `foreign-${tag}`] } })
          .toArray();
        const businessId = { $in: businesses.map((business) => business._id) };
        for (const collection of [
          'authSessions',
          'authInvitations',
          'emailVerificationTokens',
          'memberships',
        ])
          await db.collection(collection).deleteMany({ businessId });
        if (phaseTwo) {
          for (const collection of [
            'staffProfiles',
            'services',
            ...(phaseThree ? ['staffSchedules'] : []),
          ]) {
            await db.collection(collection).deleteMany({ businessId });
            expect(
              await db.collection(collection).countDocuments({ businessId }),
            ).toBe(0);
          }
        }
        for (const collection of ['totpCredentials', 'totpRecoveryCodes'])
          await db.collection(collection).deleteMany({ userId });
        await db
          .collection('authChallenges')
          .deleteMany({ $or: [{ userId }, { selector: { $in: selectors } }] });
        await db
          .collection('authSecurityEvents')
          .deleteMany({ requestId: { $in: requestIds } });
        await db.collection('authRateLimits').deleteMany({
          keyHash: {
            $in: rateAdmissions.mock.calls.map(([bucket]) => bucket.keyHash),
          },
        });
        await db.collection('businesses').deleteMany({ _id: businessId });
        await db.collection('users').deleteMany({ emailNormalized });
        expect(
          await db
            .collection(migrationCollection)
            .find()
            .sort({ migrationId: 1 })
            .toArray(),
        ).toEqual(migrated);
        await deployDatabaseIndexes(
          db,
          'verify',
          'phase-3-http-postflight',
          phaseThree ? 'all' : phaseTwo ? 'staff-baseline' : 'auth-baseline',
        );
      } finally {
        await app?.close();
      }
    }, 180_000);

    function credential(response: Response) {
      const headers = response.headers['set-cookie'] as unknown as string[];
      const cookie = headers.find((row) => !row.includes('=;'))!.split(';')[0];
      const parsed = parseOpaqueCredential(
        cookie.slice(cookie.indexOf('=') + 1),
      );
      if (parsed && cookie.includes('challenge'))
        selectors.push(parsed.selector);
      return {
        cookie,
        csrf: (response.body as { csrfToken: string }).csrfToken,
      };
    }

    function post(
      path: string,
      body: object,
      auth?: { cookie: string; csrf: string },
      from = origin,
    ) {
      const call = request(app.getHttpServer())
        .post(`/api/v1${path}`)
        .set('Origin', from)
        .set('X-Request-Id', tag);
      if (auth) call.set('Cookie', auth.cookie).set('X-CSRF-Token', auth.csrf);
      return call.send(body);
    }

    async function bootstrap() {
      return credential(await post('/auth/csrf', {}).expect(200));
    }

    function mailed(email: string, kind: OnboardingMessage['kind']) {
      const message = messages.findLast(
        (item) => item.email === email && item.kind === kind,
      );
      expect(message).toBeDefined();
      return new URLSearchParams(new URL(message!.link).hash.slice(1)).get(
        'token',
      )!;
    }

    it('provisions only one owner under concurrency and verifies email and initial TOTP', async () => {
      const input = settings(slug, ownerEmail);
      const attempt = (email: string) =>
        provisionFirstOwner(connection, slug, settings(slug, email), () =>
          Promise.resolve(password),
        );
      const winners = await Promise.allSettled([
        attempt(ownerEmail),
        attempt(ownerEmail),
      ]);
      expect(
        winners.filter((item) => item.status === 'fulfilled'),
      ).toHaveLength(1);
      const owner = await db
        .collection('users')
        .findOne({ emailNormalized: ownerEmail });
      expect(owner?.passwordHash).toMatch(/^\$argon2id\$/);
      expect(
        await verifyPassword(owner?.passwordHash as string, password),
      ).toBe(true);
      const prompt = jest.fn(() => Promise.resolve(password));
      await expect(
        provisionFirstOwner(connection, slug, input, prompt),
      ).rejects.toThrow('not permitted');
      expect(prompt).not.toHaveBeenCalled();
      await post(
        '/auth/login',
        { email: ownerEmail, password },
        await bootstrap(),
      ).expect(403);
      await post('/auth/email-verification/resend', {
        email: ownerEmail,
      }).expect(202);
      const expired = mailed(ownerEmail, 'VERIFICATION');
      await db
        .collection('emailVerificationTokens')
        .updateOne(
          { userId: owner?._id },
          { $set: { expiresAt: new Date(0) } },
        );
      await post('/auth/email-verification/confirm', { token: expired }).expect(
        400,
      );
      await post('/auth/email-verification/resend', {
        email: ownerEmail,
      }).expect(202);
      const token = mailed(ownerEmail, 'VERIFICATION');
      await post(
        '/auth/email-verification/confirm',
        { token },
        undefined,
        'https://foreign.example',
      ).expect(403);
      await post('/auth/email-verification/confirm', { token }).expect(204);
      await post('/auth/email-verification/confirm', { token }).expect(400);
      const login = await post(
        '/auth/login',
        { email: ownerEmail, password },
        await bootstrap(),
      ).expect(202);
      const factor = credential(login);
      const enrollment = await post('/auth/2fa/enrolment', {}, factor).expect(
        200,
      );
      const { manualKey } = enrollment.body as { manualKey: string };
      const code = await generateTotp(manualKey, new Date());
      const session = await post(
        '/auth/2fa/enrolment/confirm',
        { code },
        factor,
      ).expect(200);
      expect(
        (session.body as { recoveryCodes: string[] }).recoveryCodes,
      ).toHaveLength(10);
      expect(
        await db
          .collection('totpRecoveryCodes')
          .countDocuments({ userId: owner?._id }),
      ).toBe(10);
      await post('/auth/2fa/enrolment/confirm', { code }, factor).expect(401);
      admin = credential(session);
    }, 90_000);

    it('reissues, rejects stale proofs, rolls back a failed acceptance and activates exactly once', async () => {
      const input = {
        email: inviteEmail,
        displayName: 'Fictional Staff',
        roles: ['RECEPTIONIST'],
      };
      await post(inviteBase, { ...input, roles: ['OWNER'] }, admin).expect(422);
      await post(
        inviteBase,
        { ...input, businessId: new Types.ObjectId() },
        admin,
      ).expect(400);
      const initial = await post(inviteBase, input, admin).expect(201);
      const old = initial.body as { id: string; membershipId: string };
      const oldToken = mailed(inviteEmail, 'INVITATION');
      const replacement = await post(
        `${inviteBase}/${old.id}/resend`,
        {},
        admin,
      ).expect(200);
      const next = replacement.body as typeof old;
      expect(next.id).not.toEqual(old.id);
      expect(next.membershipId).toEqual(old.membershipId);
      const token = mailed(inviteEmail, 'INVITATION');
      const accept = { token, displayName: input.displayName, password };
      const challenge = await bootstrap();
      await post(
        '/auth/invitations/accept',
        { ...accept, token: oldToken },
        challenge,
      ).expect(400);
      await post(
        '/auth/invitations/accept',
        { ...accept, password: 'short' },
        challenge,
      ).expect(422);
      const verification = app.get(EmailVerificationService);
      const rollback = jest
        .spyOn(verification, 'issue')
        .mockRejectedValueOnce(new Error('fixture rollback'));
      await post('/auth/invitations/accept', accept, challenge).expect(503);
      rollback.mockRestore();
      expect(
        (
          await db
            .collection('authInvitations')
            .findOne({ _id: new Types.ObjectId(next.id) })
        )?.status,
      ).toBe('PENDING');
      expect(
        (await db.collection('users').findOne({ emailNormalized: inviteEmail }))
          ?.passwordHash,
      ).toBeNull();
      const concurrent = await Promise.all([
        post('/auth/invitations/accept', accept, challenge),
        post('/auth/invitations/accept', accept, challenge),
      ]);
      expect(concurrent.map((result) => result.status).sort()).toEqual([
        202, 409,
      ]);
      const membershipId = new Types.ObjectId(next.membershipId);
      expect(
        (await db.collection('memberships').findOne({ _id: membershipId }))
          ?.status,
      ).toBe('INVITED');
      await post('/auth/email-verification/confirm', {
        token: mailed(inviteEmail, 'VERIFICATION'),
      }).expect(204);
      const loginProof = await bootstrap();
      const login = await Promise.all([
        post('/auth/login', { email: inviteEmail, password }, loginProof),
        post('/auth/login', { email: inviteEmail, password }, loginProof),
      ]);
      expect(login.map((result) => result.status).sort()).toEqual([200, 401]);
      expect(
        await db.collection('authSessions').countDocuments({ membershipId }),
      ).toBe(1);
      expect(
        (await db.collection('memberships').findOne({ _id: membershipId }))
          ?.status,
      ).toBe('ACTIVE');
      const receptionist = credential(
        login.find((result) => result.status === 200)!,
      );
      await post(inviteBase, input, receptionist).expect(403);
      const revokedEmail = `revoked-${tag}@example.test`;
      const revoked = await post(
        inviteBase,
        { ...input, email: revokedEmail },
        admin,
      ).expect(201);
      const revokedId = (revoked.body as { id: string }).id;
      const inventory = await request(app.getHttpServer())
        .get(`/api/v1${inviteBase}`)
        .set('Cookie', admin.cookie)
        .query({ limit: '1' })
        .expect(200);
      const page = inventory.body as {
        items: { id: string }[];
        nextCursor: string;
      };
      expect(page.items).toHaveLength(1);
      expect(typeof page.items[0].id).toBe('string');
      expect(typeof page.nextCursor).toBe('string');
      await request(app.getHttpServer())
        .delete(`/api/v1${inviteBase}/${revokedId}`)
        .set('Origin', origin)
        .set('Cookie', admin.cookie)
        .set('X-CSRF-Token', admin.csrf)
        .send({})
        .expect(204);
      await post(
        '/auth/invitations/accept',
        { ...accept, token: mailed(revokedEmail, 'INVITATION') },
        await bootstrap(),
      ).expect(400);
    }, 180_000);

    it.each(['acceptance', 'reissue'] as const)(
      'keeps one invitation state when %s commits first (R03)',
      async (winner) => {
        const email = `invite-${winner}-${tag}@example.test`;
        const input = {
          email,
          displayName: 'Fictional Invitee',
          roles: ['RECEPTIONIST'],
        };
        const initial = await post(inviteBase, input, admin).expect(201);
        const { id, membershipId } = initial.body as {
          id: string;
          membershipId: string;
        };
        const challenge = await bootstrap();
        const proof = {
          token: mailed(email, 'INVITATION'),
          displayName: input.displayName,
          password,
        };
        const accept = () => post('/auth/invitations/accept', proof, challenge);
        const reissue = () => post(`${inviteBase}/${id}/resend`, {}, admin);
        const gate = barrier();
        const service = app.get(InvitationService);
        const originalAccept = service.accept.bind(
          service,
        ) as InvitationService['accept'];
        const originalResend = service.resend.bind(
          service,
        ) as InvitationService['resend'];
        const spy =
          winner === 'acceptance'
            ? jest
                .spyOn(service, 'resend')
                .mockImplementationOnce(async (...args) => {
                  await gate.wait();
                  return originalResend(...args);
                })
            : jest
                .spyOn(service, 'accept')
                .mockImplementationOnce(async (...args) => {
                  await gate.wait();
                  return originalAccept(...args);
                });
        const pending = (winner === 'acceptance' ? reissue() : accept()).then(
          (result) => result,
        );
        try {
          await Promise.race([
            gate.entered,
            pending.then(() => {
              throw new Error('Invitation request missed the barrier.');
            }),
          ]);
          if (winner === 'acceptance') await accept().expect(202);
          else await reissue().expect(200);
          gate.release();
          const losing = await pending;
          expect(losing.status).toBe(winner === 'acceptance' ? 409 : 400);
          expect(
            await db.collection('authInvitations').countDocuments({
              membershipId: new Types.ObjectId(membershipId),
              status: winner === 'acceptance' ? 'ACCEPTED' : 'PENDING',
              revokedAt: null,
            }),
          ).toBe(1);
          expect(
            await db.collection('emailVerificationTokens').countDocuments({
              membershipId: new Types.ObjectId(membershipId),
              revokedAt: null,
            }),
          ).toBe(winner === 'acceptance' ? 1 : 0);
        } finally {
          gate.release();
          spy.mockRestore();
          await pending;
        }
      },
      180_000,
    );

    it.each(['verification', 'completion attempt'] as const)(
      'activates only with verified email when %s is processed first (R03)',
      async (winner) => {
        const email = `verify-${winner === 'verification' ? 'first' : 'second'}-${tag}@example.test`;
        const displayName = 'Fictional Invitee';
        const invitation = await post(
          inviteBase,
          { email, displayName, roles: ['RECEPTIONIST'] },
          admin,
        ).expect(201);
        const { membershipId: id } = invitation.body as {
          membershipId: string;
        };
        const membershipId = new Types.ObjectId(id);
        await post(
          '/auth/invitations/accept',
          {
            token: mailed(email, 'INVITATION'),
            displayName,
            password,
          },
          await bootstrap(),
        ).expect(202);
        const token = mailed(email, 'VERIFICATION');
        const challenge = await bootstrap();
        const verify = () =>
          post('/auth/email-verification/confirm', { token });
        const complete = () =>
          post('/auth/login', { email, password }, challenge);
        const gate = barrier();
        const auth = app.get(AuthService);
        const emailProof = app.get(EmailVerificationService);
        const originalLogin = auth.login.bind(auth) as AuthService['login'];
        const originalConfirm = emailProof.confirm.bind(
          emailProof,
        ) as EmailVerificationService['confirm'];
        const spy =
          winner === 'verification'
            ? jest
                .spyOn(auth, 'login')
                .mockImplementationOnce(async (...args) => {
                  await gate.wait();
                  return originalLogin(...args);
                })
            : jest
                .spyOn(emailProof, 'confirm')
                .mockImplementationOnce(async (...args) => {
                  await gate.wait();
                  return originalConfirm(...args);
                });
        const pending = (
          winner === 'verification' ? complete() : verify()
        ).then((result) => result);
        try {
          await Promise.race([
            gate.entered,
            pending.then(() => {
              throw new Error('Onboarding request missed the barrier.');
            }),
          ]);
          if (winner === 'verification') {
            await verify().expect(204);
            gate.release();
            expect((await pending).status).toBe(200);
          } else {
            const rejected = await complete().expect(403);
            expect(rejected.body).toMatchObject({
              code: 'EMAIL_VERIFICATION_REQUIRED',
            });
            expect(
              await db
                .collection('authSessions')
                .countDocuments({ membershipId }),
            ).toBe(0);
            expect(
              (
                await db
                  .collection('memberships')
                  .findOne({ _id: membershipId })
              )?.status,
            ).toBe('INVITED');
            gate.release();
            expect((await pending).status).toBe(204);
            await complete().expect(200);
          }
          await verify().expect(400);
          expect(
            await db
              .collection('authSessions')
              .countDocuments({ membershipId }),
          ).toBe(1);
          expect(
            (await db.collection('memberships').findOne({ _id: membershipId }))
              ?.status,
          ).toBe('ACTIVE');
          const audit = await db
            .collection<{ occurredAt: Date; expiresAt: Date }>(
              'authSecurityEvents',
            )
            .findOne({
              membershipId,
              eventType: 'EMAIL_VERIFICATION_CONFIRMED',
            });
          expect(audit).not.toBeNull();
          expect(+audit!.expiresAt - +audit!.occurredAt).toBe(90 * 86_400_000);
          const serialized = JSON.stringify(audit);
          expect(
            [token, password, challenge.cookie, challenge.csrf].some((value) =>
              serialized.includes(value),
            ),
          ).toBe(false);
        } finally {
          gate.release();
          spy.mockRestore();
          await pending;
        }
      },
      180_000,
    );

    it('rejects foreign and superseded invitation challenges and onboards a manager with TOTP', async () => {
      const email = `manager-${tag}@example.test`;
      const input = {
        email,
        displayName: 'Fictional Manager',
        roles: ['MANAGER'],
      };
      const foreignSlug = `foreign-${tag}`;
      const foreign = await provisionFirstOwner(
        connection,
        foreignSlug,
        settings(foreignSlug, `foreign-${tag}@example.test`),
        () => Promise.resolve(password),
      );
      const first = await post(inviteBase, input, admin).expect(201);
      const id = new Types.ObjectId((first.body as { id: string }).id);
      const invitations = db.collection('authInvitations');
      const initial = await invitations.findOne({ _id: id });
      const token = mailed(email, 'INVITATION');
      const acceptance = { token, displayName: input.displayName, password };
      const preAuth = await bootstrap();
      await invitations.updateOne(
        { _id: id },
        { $set: { businessId: new Types.ObjectId(foreign.businessId) } },
      );
      await post('/auth/invitations/accept', acceptance, preAuth).expect(400);
      await post(`${inviteBase}/${id.toHexString()}/resend`, {}, admin).expect(
        404,
      );
      await invitations.updateOne(
        { _id: id },
        { $set: { businessId: initial!.businessId } },
      );
      await post('/auth/invitations/accept', acceptance, preAuth).expect(202);
      await post('/auth/email-verification/confirm', {
        token: mailed(email, 'VERIFICATION'),
      }).expect(204);
      const stale = credential(
        await post(
          '/auth/login',
          { email, password },
          await bootstrap(),
        ).expect(202),
      );
      await post('/auth/2fa/enrolment', {}, stale).expect(200);
      await invitations.updateOne(
        { _id: id },
        { $set: { expiresAt: new Date(Date.now() - 1_000) } },
      );
      const second = await post(inviteBase, input, admin).expect(201);
      expect((second.body as { id: string }).id).not.toEqual(id.toHexString());
      await post('/auth/2fa/enrolment', {}, stale).expect(401);
      await post(
        '/auth/invitations/accept',
        { ...acceptance, token: mailed(email, 'INVITATION') },
        await bootstrap(),
      ).expect(202);
      await post('/auth/email-verification/confirm', {
        token: mailed(email, 'VERIFICATION'),
      }).expect(204);
      const fresh = credential(
        await post(
          '/auth/login',
          { email, password },
          await bootstrap(),
        ).expect(202),
      );
      const setup = await post('/auth/2fa/enrolment', {}, fresh).expect(200);
      const code = await generateTotp(
        (setup.body as { manualKey: string }).manualKey,
        new Date(),
      );
      const manager = credential(
        await post('/auth/2fa/enrolment/confirm', { code }, fresh).expect(200),
      );
      await post(inviteBase, input, manager).expect(403);
      const staff = {
        email: `profile-${tag}@example.test`,
        displayName: 'Fictional Profile',
        roles: ['STAFF'],
      };
      await post(inviteBase, staff, manager).expect(400);
      if (phaseFour) {
        const http = () => request(app.getHttpServer());
        for (const path of [
          'service-categories',
          'services',
          'staff',
          'business/hours',
        ]) {
          await http()
            .get(`/api/v1/admin/${path}`)
            .set('Cookie', manager.cookie)
            .expect(200);
        }
        await post(
          '/admin/service-categories',
          {
            name: 'Manager fixture',
            slug: 'manager-fixture',
          },
          manager,
        ).expect(201);
        await post(
          '/admin/staff',
          {
            displayName: 'Pending manager fixture',
            slug: 'manager-fixture',
          },
          manager,
        ).expect(201);
      }
    }, 180_000);

    (phaseTwo ? it : it.skip)(
      'links and activates real staff once, publishes discovery without a schedule, and revokes access',
      async () => {
        const base = '/api/v1';
        const http = () => request(app.getHttpServer());
        const category = await post(
          '/admin/service-categories',
          { name: 'Haircuts', slug: 'haircuts' },
          admin,
        ).expect(201);
        const service = await post(
          '/admin/services',
          {
            categoryId: (category.body as { id: string }).id,
            name: 'Classic cut',
            slug: 'classic-cut',
            priceKobo: 300000,
          },
          admin,
        ).expect(201);
        const serviceId = (service.body as { id: string }).id;
        const profile = await post(
          '/admin/staff',
          { displayName: 'Fictional Professional', slug: 'professional' },
          admin,
        ).expect(201);
        const staffProfileId = (profile.body as { id: string }).id;
        const local = await db.collection('businesses').findOne({ slug });
        const foreignSlug = `foreign-${tag}`;
        const existingForeign = await db
          .collection('businesses')
          .findOne({ slug: foreignSlug });
        const foreignBusinessId =
          existingForeign?._id ??
          new Types.ObjectId(
            (
              await provisionFirstOwner(
                connection,
                foreignSlug,
                settings(foreignSlug, `foreign-${tag}@example.test`),
                () => Promise.resolve(password),
              )
            ).businessId,
          );
        const foreignProfileId = new Types.ObjectId();
        const foreignServiceId = new Types.ObjectId();
        await db.collection('staffProfiles').insertOne({
          _id: foreignProfileId,
          businessId: foreignBusinessId,
          slug: 'fixture-foreign-staff',
          status: 'PENDING',
        });
        await db.collection('services').insertOne({
          _id: foreignServiceId,
          businessId: foreignBusinessId,
          slug: 'fixture-foreign-service',
          isActive: true,
        });
        const profilePath = `${base}/admin/staff/${staffProfileId}`;
        const assign = (
          durationMinutes: number,
          tag = '"staff-profile-1"',
          target = serviceId,
        ) =>
          http()
            .put(`${profilePath}/services/${target}`)
            .set('Origin', origin)
            .set('Cookie', admin.cookie)
            .set('X-CSRF-Token', admin.csrf)
            .set('If-Match', tag)
            .send({ durationMinutes });
        await assign(16).expect(400);
        await assign(
          30,
          '"staff-profile-1"',
          foreignServiceId.toHexString(),
        ).expect(404);
        const patchService = (isActive: boolean, version: number) =>
          http()
            .patch(`${base}/admin/services/${serviceId}`)
            .set('Origin', origin)
            .set('Cookie', admin.cookie)
            .set('X-CSRF-Token', admin.csrf)
            .set('If-Match', `"service-${version}"`)
            .send({ isActive });
        await patchService(false, 1).expect(200);
        await assign(30).expect(409);
        await patchService(true, 2).expect(200);
        const writes = await Promise.all([assign(30), assign(45)]);
        expect(writes.map(({ status }) => status).sort()).toEqual([200, 409]);
        await http().get(`${base}/public/staff/professional`).expect(404);
        const input = {
          email: `genuine-staff-${tag}@example.test`,
          displayName: 'Fictional Professional',
          roles: ['STAFF'],
          staffProfileId,
        };
        await post(
          inviteBase,
          { ...input, staffProfileId: foreignProfileId.toHexString() },
          admin,
        ).expect(404);
        const invite = await post(inviteBase, input, admin).expect(201);
        const membershipId = new Types.ObjectId(
          (invite.body as { membershipId: string }).membershipId,
        );
        await post(
          inviteBase,
          { ...input, email: `duplicate-${tag}@example.test` },
          admin,
        ).expect(409);
        expect(
          await db.collection('users').countDocuments({
            emailNormalized: `duplicate-${tag}@example.test`,
          }),
        ).toBe(0);
        const oldToken = mailed(input.email, 'INVITATION');
        await post(
          `${inviteBase}/${(invite.body as { id: string }).id}/resend`,
          {},
          admin,
        ).expect(200);
        const accept = (token: string) =>
          bootstrap().then((pre) =>
            post(
              '/auth/invitations/accept',
              {
                token,
                displayName: input.displayName,
                password,
              },
              pre,
            ),
          );
        expect((await accept(oldToken)).status).toBe(400);
        const accepted = await accept(mailed(input.email, 'INVITATION'));
        expect(accepted.status).toBe(202);
        await post('/auth/email-verification/confirm', {
          token: mailed(input.email, 'VERIFICATION'),
        }).expect(204);
        const challenge = credential(
          await post(
            '/auth/login',
            { email: input.email, password },
            await bootstrap(),
          ).expect(202),
        );
        const setup = await post('/auth/2fa/enrolment', {}, challenge).expect(
          200,
        );
        const confirm = async () =>
          post(
            '/auth/2fa/enrolment/confirm',
            {
              code: await generateTotp(
                (setup.body as { manualKey: string }).manualKey,
                new Date(),
              ),
            },
            challenge,
          );
        const failure = jest
          .spyOn(usersRepository, 'recordSuccessfulLogin')
          .mockRejectedValueOnce(new Error('fixture rollback'));
        try {
          expect((await confirm()).status).toBe(503);
        } finally {
          failure.mockRestore();
        }
        const membership = db.collection<{
          _id: Types.ObjectId;
          userId: Types.ObjectId;
          businessId: Types.ObjectId;
          staffProfileId: Types.ObjectId;
          status: string;
          roles: MembershipRole[];
        }>('memberships');
        const pending = await membership.findOne({ _id: membershipId });
        expect(pending).toMatchObject({
          status: 'INVITED',
          staffProfileId: new Types.ObjectId(staffProfileId),
        });
        expect(
          await db.collection('authSessions').countDocuments({ membershipId }),
        ).toBe(0);
        await http().get(`${base}/public/staff/professional`).expect(404);
        const activation = await Promise.all([confirm(), confirm()]);
        expect(activation.filter(({ status }) => status === 200)).toHaveLength(
          1,
        );
        const staffSession = credential(
          activation.find(({ status }) => status === 200)!,
        );
        expect(
          await db
            .collection('authSessions')
            .countDocuments({ membershipId, revokedAt: null }),
        ).toBe(1);
        expect(await membership.findOne({ _id: membershipId })).toMatchObject({
          status: 'ACTIVE',
        });
        const publicStaff = await http()
          .get(`${base}/public/staff/professional`)
          .expect(200);
        expect(publicStaff.body).toMatchObject({
          id: staffProfileId,
          bookingEligible: false,
          services: [{ priceKobo: 300000, currency: 'NGN' }],
        });
        expect(publicStaff.body).not.toHaveProperty('membershipId');
        await http().get(`${base}/public/services/classic-cut`).expect(200);
        if (phaseFour) {
          for (const path of ['service-categories', 'services', 'staff']) {
            await http().get(`${base}/admin/${path}`).expect(401);
            await http()
              .get(`${base}/admin/${path}`)
              .set('Cookie', staffSession.cookie)
              .expect(403);
          }
          await http()
            .get(profilePath)
            .set('Cookie', staffSession.cookie)
            .expect(403);
          await http()
            .get(`${base}/public/services?cursor=invalid`)
            .expect(400)
            .expect(({ body }) =>
              expect(body).toMatchObject({ code: 'INVALID_CURSOR' }),
            );
          await http().get(`${base}/public/staff?limit=101`).expect(400);
          await http()
            .get(`${base}/public/staff`)
            .query({ businessId: foreignBusinessId.toHexString() })
            .expect(400);
        }
        if (phaseThree) {
          const schedulePath = `${profilePath}/schedule`;
          const hoursPath = `${base}/admin/business/hours`;
          const date = businessLocalDate(new Date(), 'Africa/Lagos');
          const week = (intervals: { start: string; end: string }[]) =>
            Array.from({ length: 7 }, (_, day) => ({
              isoWeekday: day + 1,
              intervals,
            }));
          const working = week([
            { start: '09:00', end: '12:00' },
            { start: '13:00', end: '17:00' },
          ]);
          const params = [
            local!._id,
            new Types.ObjectId(staffProfileId),
            new Types.ObjectId(serviceId),
            date,
          ] as const;
          expect(await scheduling.isStaffServiceEligible(...params, 540)).toBe(
            false,
          );
          const update = (
            path: string,
            tag: string,
            body: object,
            session = admin,
            csrf = true,
          ) => {
            const call = http()
              .put(path)
              .set('Origin', origin)
              .set('Cookie', session.cookie)
              .set('If-Match', tag);
            if (csrf) call.set('X-CSRF-Token', session.csrf);
            return call.send(body);
          };
          const hours = {
            openingHours: working,
            closures: [{ date, intervals: [{ start: '10:00', end: '11:00' }] }],
          };
          await http().get(hoursPath).expect(401);
          await http()
            .get(hoursPath)
            .set('Cookie', staffSession.cookie)
            .expect(403);
          await http()
            .get(hoursPath)
            .set('Cookie', admin.cookie)
            .expect(200)
            .expect('ETag', '"business-hours-0"');
          await update(
            hoursPath,
            '"business-hours-0"',
            hours,
            admin,
            false,
          ).expect(403);
          await update(
            hoursPath,
            '"business-hours-0"',
            hours,
            staffSession,
          ).expect(403);
          await update(hoursPath, '"business-hours-0"', hours)
            .expect(200)
            .expect('ETag', '"business-hours-1"');
          await update(hoursPath, '"business-hours-0"', hours).expect(409);
          await http()
            .get(schedulePath)
            .set('Cookie', staffSession.cookie)
            .expect(200)
            .expect('ETag', '"schedule-0"');
          await http()
            .get(
              `${base}/admin/staff/${foreignProfileId.toHexString()}/schedule`,
            )
            .set('Cookie', admin.cookie)
            .expect(404);
          const schedule = {
            timezone: 'Africa/Lagos',
            effectiveFromLocalDate: date,
            weeklyRules: working,
            breaks: week([]),
            exceptions: [
              {
                date,
                kind: 'TIME_OFF',
                reason: 'Fixture private reason',
                intervals: [{ start: '13:00', end: '14:00' }],
              },
            ],
          };
          await update(
            schedulePath,
            '"schedule-0"',
            schedule,
            staffSession,
          ).expect(403);
          await update(schedulePath, '"schedule-0"', {
            ...schedule,
            effectiveFromLocalDate: '2099-01-01',
          }).expect(422);
          await update(schedulePath, '"schedule-0"', {
            ...schedule,
            effectiveFromLocalDate: '2000-01-01',
          }).expect(422);
          const writes = await Promise.all([
            update(schedulePath, '"schedule-0"', schedule),
            update(schedulePath, '"schedule-0"', schedule),
          ]);
          expect(writes.map(({ status }) => status).sort()).toEqual([200, 409]);
          const beforeStale = await db
            .collection('businesses')
            .findOne({ _id: local!._id });
          await update(schedulePath, '"schedule-0"', schedule).expect(409);
          const afterStale = await db
            .collection('businesses')
            .findOne({ _id: local!._id });
          expect(afterStale).toEqual(beforeStale);
          await http()
            .get(schedulePath)
            .set('Cookie', staffSession.cookie)
            .expect(200)
            .expect('ETag', '"schedule-1"');
          expect(
            await db
              .collection('staffSchedules')
              .findOne({ staffProfileId: new Types.ObjectId(staffProfileId) }),
          ).toMatchObject({ version: 1, reservationFence: 0 });
          expect(await scheduling.isStaffServiceEligible(...params, 540)).toBe(
            true,
          );
          expect(await scheduling.isStaffServiceEligible(...params, 600)).toBe(
            false,
          );
          expect(await scheduling.isStaffServiceEligible(...params, 780)).toBe(
            false,
          );
          expect(await scheduling.isStaffServiceEligible(...params, 1005)).toBe(
            false,
          );
          await http()
            .get(`${base}/public/staff/professional`)
            .expect(200)
            .expect(({ body }) => {
              expect(JSON.stringify(body)).not.toContain(
                'Fixture private reason',
              );
            });
          if (phaseFour) {
            const eligibility = (start: number) =>
              scheduling.isStaffServiceEligible(...params, start);
            const listed = await http()
              .get(`${base}/public/staff?limit=1`)
              .expect(200);
            const before = (
              listed.body as {
                items: { services: { durationMinutes: number }[] }[];
              }
            ).items[0];
            const assignedDuration = before.services[0].durationMinutes;
            expect([30, 45]).toContain(assignedDuration);
            const current = await http()
              .get(profilePath)
              .set('Cookie', admin.cookie)
              .expect(200);
            const nextDuration = assignedDuration === 30 ? 45 : 30;
            const peer = await post(
              '/admin/staff',
              {
                displayName: 'Fictional Peer',
                slug: 'phase-four-peer',
              },
              admin,
            ).expect(201);
            const peerId = (peer.body as { id: string }).id;
            const peerPath = `${base}/admin/staff/${peerId}`;
            await http()
              .put(`${peerPath}/services/${serviceId}`)
              .set('Cookie', admin.cookie)
              .set('Origin', origin)
              .set('X-CSRF-Token', admin.csrf)
              .set('If-Match', String(peer.headers.etag))
              .send({ durationMinutes: assignedDuration })
              .expect(200);
            const peerEmail = `phase-four-peer-${tag}@example.test`;
            await post(
              inviteBase,
              {
                email: peerEmail,
                displayName: 'Fictional Peer',
                roles: ['STAFF'],
                staffProfileId: peerId,
              },
              admin,
            ).expect(201);
            await accept(mailed(peerEmail, 'INVITATION')).then(({ status }) =>
              expect(status).toBe(202),
            );
            await post('/auth/email-verification/confirm', {
              token: mailed(peerEmail, 'VERIFICATION'),
            }).expect(204);
            const peerChallenge = credential(
              await post(
                '/auth/login',
                { email: peerEmail, password },
                await bootstrap(),
              ).expect(202),
            );
            const peerSetup = await post(
              '/auth/2fa/enrolment',
              {},
              peerChallenge,
            ).expect(200);
            const peerCode = await generateTotp(
              (peerSetup.body as { manualKey: string }).manualKey,
              new Date(),
            );
            const peerSession = credential(
              await post(
                '/auth/2fa/enrolment/confirm',
                { code: peerCode },
                peerChallenge,
              ).expect(200),
            );
            await http()
              .get(schedulePath)
              .set('Cookie', peerSession.cookie)
              .expect(404);
            expect(
              await scheduling.isStaffServiceEligible(
                params[0],
                new Types.ObjectId(peerId),
                params[2],
                params[3],
                540,
              ),
            ).toBe(false);
            expect(await eligibility(570)).toBe(assignedDuration === 30);
            const updated = await assign(
              nextDuration,
              String(current.headers.etag),
            ).expect(200);
            expect(await eligibility(570)).toBe(nextDuration === 30);
            await http()
              .get(`${base}/public/services/classic-cut`)
              .expect(200)
              .expect(({ body }) =>
                expect(body).toEqual({
                  id: serviceId,
                  slug: 'classic-cut',
                  name: 'Classic cut',
                  description: '',
                  imageUrls: [],
                  categorySlug: 'haircuts',
                  priceKobo: 300000,
                  currency: 'NGN',
                  minDurationMinutes: 30,
                  maxDurationMinutes: 45,
                }),
              );
            const page = await http()
              .get(`${base}/public/staff?limit=1`)
              .expect(200);
            const first = page.body as {
              items: { id: string }[];
              nextCursor: string;
            };
            expect(first.items.map(({ id }) => id)).toEqual([staffProfileId]);
            expect(typeof first.nextCursor).toBe('string');
            await http()
              .get(`${base}/public/staff`)
              .query({ limit: 1, cursor: first.nextCursor })
              .expect(200)
              .expect(({ body }) =>
                expect(body).toMatchObject({
                  items: [
                    {
                      id: peerId,
                      bookingEligible: false,
                      services: [
                        {
                          priceKobo: 300000,
                          durationMinutes: assignedDuration,
                        },
                      ],
                    },
                  ],
                  nextCursor: null,
                }),
              );
            const privateFields = [
              'businessId',
              'userId',
              'membershipId',
              'version',
              'schedule',
              'email',
            ];
            await http()
              .get(`${base}/public/staff/professional`)
              .expect(200)
              .expect(({ body }) => {
                for (const key of privateFields)
                  expect(body).not.toHaveProperty(key);
                expect(body).toMatchObject({
                  bookingEligible: false,
                  services: [{ durationMinutes: nextDuration }],
                });
              });
            await patchService(false, 3).expect(200);
            expect(await eligibility(540)).toBe(false);
            await http().get(`${base}/public/services/classic-cut`).expect(404);
            await http().get(`${base}/public/staff/professional`).expect(404);
            const categoryPath = `${base}/admin/service-categories/${(category.body as { id: string }).id}`;
            const toggleCategory = (isActive: boolean, etag: string) =>
              http()
                .patch(categoryPath)
                .set('Cookie', admin.cookie)
                .set('Origin', origin)
                .set('X-CSRF-Token', admin.csrf)
                .set('If-Match', etag)
                .send({ isActive });
            const inactive = await toggleCategory(
              false,
              String(category.headers.etag),
            ).expect(200);
            expect(await eligibility(540)).toBe(false);
            await patchService(true, 4).expect(409);
            await toggleCategory(true, String(inactive.headers.etag)).expect(
              200,
            );
            await patchService(true, 4).expect(200);
            expect(await eligibility(540)).toBe(true);
            await assign(nextDuration, String(updated.headers.etag))
              .expect(200)
              .expect(({ body }) => {
                const a = (
                  updated.body as { serviceAssignments: { id: string }[] }
                ).serviceAssignments[0];
                expect(body).toMatchObject({
                  serviceAssignments: [{ id: a.id, serviceId }],
                });
              });
            const peerDetail = await http()
              .get(peerPath)
              .set('Cookie', admin.cookie)
              .expect(200);
            await http()
              .patch(peerPath)
              .set('Cookie', admin.cookie)
              .set('Origin', origin)
              .set('X-CSRF-Token', admin.csrf)
              .set('If-Match', String(peerDetail.headers.etag))
              .send({ status: 'INACTIVE' })
              .expect(200);
          }
        }
        const detail = await http()
          .get(profilePath)
          .set('Cookie', admin.cookie)
          .expect(200);
        expect(
          (detail.body as { serviceAssignments: unknown[] }).serviceAssignments,
        ).toHaveLength(1);
        const patchProfile = (status: string, tag: string) =>
          http()
            .patch(profilePath)
            .set('Origin', origin)
            .set('Cookie', admin.cookie)
            .set('X-CSRF-Token', admin.csrf)
            .set('If-Match', tag)
            .send({ status });
        const disabled = await patchProfile(
          'INACTIVE',
          String(detail.headers.etag),
        ).expect(200);
        await http().get(`${base}/public/staff/professional`).expect(404);
        await http()
          .get(`${base}/auth/me`)
          .set('Cookie', staffSession.cookie)
          .expect(200);
        await patchProfile('ACTIVE', String(disabled.headers.etag)).expect(200);
        await http().get(`${base}/public/staff/professional`).expect(200);
        const owner = await membership.findOne({
          businessId: local!._id,
          roles: MembershipRole.Owner,
        });
        const change = (status: MembershipStatus) =>
          ownership.changeMembershipAuthorization(
            trustedBusinessContext(pending!.businessId),
            membershipId,
            owner!.userId,
            {
              roles: [MembershipRole.Staff],
              status,
              reasonCode: 'TEST_STAFF_LIFECYCLE',
            },
          );
        await change(MembershipStatus.Suspended);
        if (phaseFour) {
          expect(
            await scheduling.isStaffServiceEligible(
              local!._id,
              new Types.ObjectId(staffProfileId),
              new Types.ObjectId(serviceId),
              businessLocalDate(new Date(), 'Africa/Lagos'),
              540,
            ),
          ).toBe(false);
          await http().get(`${base}/public/services/classic-cut`).expect(404);
          await http()
            .get(`${profilePath}/schedule`)
            .set('Cookie', staffSession.cookie)
            .expect(401);
        }
        await http().get(`${base}/public/staff/professional`).expect(404);
        await http()
          .get(`${base}/auth/me`)
          .set('Cookie', staffSession.cookie)
          .expect(401);
        await change(MembershipStatus.Revoked);
        expect(await membership.findOne({ _id: membershipId })).toMatchObject({
          status: 'REVOKED',
        });
      },
      phaseFour ? 300_000 : 180_000,
    );

    it('rate-limits generic resend and retains invitations across mail delivery failure', async () => {
      const email = `unavailable-${tag}@example.test`;
      unavailableMailboxes.add(email);
      const input = {
        email,
        displayName: 'Fictional Recipient',
        roles: ['RECEPTIONIST'],
      };
      const response = await post(inviteBase, input, admin).expect(201);
      const requestId = response.headers['x-test-request-id'];
      const id = (response.body as { id: string }).id;
      const events = db.collection('authSecurityEvents');
      let delivery = await events.findOne({
        requestId,
        eventType: 'ONBOARDING_MAIL',
      });
      for (let attempt = 0; !delivery && attempt < 10; attempt++) {
        await pause(150);
        delivery = await events.findOne({
          requestId,
          eventType: 'ONBOARDING_MAIL',
        });
      }
      expect(delivery?.outcome).toBe('FAILURE');
      expect(
        await db
          .collection('authInvitations')
          .findOne({ _id: new Types.ObjectId(id) }),
      ).toMatchObject({ status: 'PENDING', emailNormalizedSnapshot: email });
      unavailableMailboxes.delete(email);
      await post(`${inviteBase}/${id}/resend`, {}, admin).expect(200);
      expect(mailed(email, 'INVITATION')).toBeTruthy();
      const unknown = { email: `unknown-${tag}@example.test` };
      for (let attempt = 0; attempt < 3; attempt++)
        await post('/auth/email-verification/resend', unknown).expect(202, {
          message: 'If verification is available, you will receive an email.',
        });
      await post('/auth/email-verification/resend', unknown).expect(429);
      expect(messages.some((item) => item.email === unknown.email)).toBe(false);
    }, 90_000);
  },
);
