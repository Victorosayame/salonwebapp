import { createHash, createHmac } from 'node:crypto';
import { HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Request } from 'express';
import {
  type ClientSession,
  type Connection,
  type Model,
  Types,
} from 'mongoose';

import { BusinessRepository } from '../businesses/business.repository';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import { trustedBusinessContext } from '../core/trusted-business-context';
import { MembershipRepository } from '../memberships/membership.repository';
import type { MembershipDocument } from '../memberships/membership.schema';
import { UserRepository } from '../users/user.repository';
import type { UserDocument } from '../users/user.schema';
import {
  createOpaqueToken,
  decryptTotpSecret,
  deriveCsrfToken,
  equalDigest,
  matchTotpStep,
  parseOpaqueCredential,
  type TotpKeyring,
  verifyPassword,
} from './auth.crypto';
import { networkSubject } from '../rate-limit/rate-limit.config';
import {
  authenticationRequired,
  authError,
  authRequestId,
  invalidCredentials,
} from './auth.errors';
import type {
  AuthenticatedContext,
  AuthenticatedMembershipView,
} from './auth.types';

const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$cFgoWtlhBqKOjfZ32r4PWA$7jS+05VX+jpm0T0/jybxAGdvcEBrMuUQXMVI5sRifuA';
const MANDATORY_TOTP_ROLES = new Set([
  MembershipRole.Owner,
  MembershipRole.Manager,
  MembershipRole.Staff,
]);

interface AuthSessionRecord {
  _id: Types.ObjectId;
  selector: string;
  verifierHash: Buffer;
  businessId: Types.ObjectId;
  membershipId: Types.ObjectId;
  userId: Types.ObjectId;
  membershipHistoryEventId: Types.ObjectId | null;
  authenticationMethods: string[];
  mfaVerifiedAt: Date | null;
  revokedAt: Date | null;
  lastSeenAt: Date;
  idleExpiresAt: Date;
  absoluteExpiresAt: Date;
  createdAt: Date;
  schemaVersion: number;
}

interface AuthChallengeRecord {
  _id: Types.ObjectId;
  selector: string;
  verifierHash: Buffer;
  userId: Types.ObjectId | null;
  businessId: Types.ObjectId | null;
  membershipId: Types.ObjectId | null;
  membershipHistoryEventId: Types.ObjectId | null;
  type: 'PRE_AUTH' | 'SECOND_FACTOR' | 'TOTP_ENROLMENT' | 'TOTP_REPLACEMENT';
  passwordProofFingerprint: Buffer | null;
  passwordVerifiedAt: Date | null;
  attempts: number;
  maxAttempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  revokedAt: Date | null;
  schemaVersion: number;
}

interface TotpCredentialRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  status: string;
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  keyId: string;
  lastAcceptedStep: number | null;
}

interface SecurityEventRecord {
  eventType: string;
  reasonCode: string;
  outcome: string;
  severity: string;
  requestId: string;
  occurredAt: Date;
  expiresAt: Date;
  schemaVersion: number;
  businessId?: Types.ObjectId | null;
  membershipId?: Types.ObjectId | null;
  actorUserId?: Types.ObjectId | null;
  targetUserId?: Types.ObjectId | null;
  sessionId?: Types.ObjectId | null;
  ipHash?: Buffer | null;
  userAgentHash?: Buffer | null;
}

export interface IssuedCredential {
  token: string;
  expiresAt: Date;
  csrfToken: string;
}

export interface FullAuthenticationResult extends IssuedCredential {
  context: AuthenticatedContext;
}

@Injectable()
export class AuthService {
  private readonly csrfKey: Buffer;
  private readonly auditKey: Buffer;
  private readonly totpKeyring: TotpKeyring;
  private readonly idleMs: number;
  private readonly absoluteMs: number;
  private readonly defaultBusinessSlug: string;

  constructor(
    @InjectModel('AuthSession')
    private readonly sessions: Model<AuthSessionRecord>,
    @InjectModel('AuthChallenge')
    private readonly challenges: Model<AuthChallengeRecord>,
    @InjectModel('TotpCredential')
    private readonly totpCredentials: Model<TotpCredentialRecord>,
    @InjectModel('AuthSecurityEvent')
    private readonly events: Model<SecurityEventRecord>,
    @InjectConnection() private readonly connection: Connection,
    private readonly users: UserRepository,
    private readonly businesses: BusinessRepository,
    private readonly memberships: MembershipRepository,
    config: ConfigService,
  ) {
    this.csrfKey = config.getOrThrow<Buffer>('AUTH_CSRF_HMAC_KEY');
    this.auditKey = config.getOrThrow<Buffer>('AUTH_AUDIT_HMAC_KEY');
    this.totpKeyring = config.getOrThrow<TotpKeyring>('AUTH_TOTP_KEYRING');
    this.idleMs =
      config.getOrThrow<number>('AUTH_SESSION_IDLE_MINUTES') * 60_000;
    this.absoluteMs =
      config.getOrThrow<number>('AUTH_SESSION_ABSOLUTE_HOURS') * 3_600_000;
    this.defaultBusinessSlug = config.getOrThrow<string>(
      'DEFAULT_BUSINESS_SLUG',
    );
  }

  async createPreAuthChallenge(request: Request): Promise<IssuedCredential> {
    const issued = createOpaqueToken();
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    await this.challenges.create({
      selector: issued.selector,
      verifierHash: issued.verifierHash,
      type: 'PRE_AUTH',
      attempts: 0,
      maxAttempts: 5,
      expiresAt,
      schemaVersion: 1,
    });
    await this.recordEvent(request, {
      eventType: 'CSRF_CHALLENGE_CREATED',
      reasonCode: 'PRE_AUTH_BOOTSTRAP',
      outcome: 'SUCCESS',
      severity: 'INFO',
    });
    return {
      token: issued.token,
      expiresAt,
      csrfToken: deriveCsrfToken('challenge', issued.token, this.csrfKey),
    };
  }

  async getCsrfForCredential(
    kind: 'challenge' | 'session',
    credential: string,
  ): Promise<{ csrfToken: string; expiresAt: Date }> {
    const parsed = this.parseCredential(credential);
    const now = new Date();
    if (kind === 'challenge') {
      const challenge = await this.challenges
        .findOne({ selector: parsed.selector })
        .select('+verifierHash')
        .exec();
      if (
        !challenge ||
        !equalDigest(challenge.verifierHash, parsed.verifierHash) ||
        challenge.consumedAt ||
        challenge.revokedAt ||
        challenge.expiresAt <= now
      )
        throw authenticationRequired();
      return {
        csrfToken: deriveCsrfToken(kind, credential, this.csrfKey),
        expiresAt: challenge.expiresAt,
      };
    }
    const context = await this.authenticateSession(credential, false);
    return {
      csrfToken: deriveCsrfToken(kind, credential, this.csrfKey),
      expiresAt: new Date(context.session.expiresAt),
    };
  }

  async login(
    email: string,
    password: string,
    challengeCredential: string,
    request: Request,
  ): Promise<
    | ({ next: 'VERIFY_TOTP' | 'ENROL_TOTP' } & IssuedCredential)
    | FullAuthenticationResult
  > {
    const normalized = email.trim().toLowerCase();
    const preAuth = await this.findChallenge(challengeCredential, 'PRE_AUTH');
    const user =
      await this.users.findByNormalizedEmailForAuthentication(normalized);
    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordValid = await verifyPassword(passwordHash, password);
    if (!user || !passwordValid || !user.passwordHash) {
      await this.recordEvent(request, {
        eventType: 'LOGIN_FAILED',
        reasonCode: 'INVALID_CREDENTIALS',
        outcome: 'FAILURE',
        severity: 'WARN',
      });
      throw invalidCredentials();
    }
    if (user.status !== UserStatus.Active)
      throw authError(403, 'ACCOUNT_INACTIVE', 'This account is not active.');
    if (!user.emailVerifiedAt)
      throw authError(
        403,
        'EMAIL_VERIFICATION_REQUIRED',
        'Email verification is required.',
      );
    const business = await this.businesses.findActiveBySlug(
      this.defaultBusinessSlug,
    );
    if (!business || business.status !== BusinessStatus.Active)
      throw invalidCredentials();
    const trusted = trustedBusinessContext(business._id);
    const membership = await this.memberships.findByUser(trusted, user._id);
    if (
      !membership ||
      membership.status !== MembershipStatus.Active ||
      !canSignIn(membership)
    )
      throw authError(
        403,
        'MEMBERSHIP_INACTIVE',
        'The business membership is not active.',
      );
    if (
      membership.roles.includes(MembershipRole.Staff) &&
      !membership.staffProfileId
    )
      throw authError(
        403,
        'STAFF_PROFILE_REQUIRED',
        'An active staff profile is required.',
      );

    if (requiresTotp(membership)) {
      const activeTotp = await this.totpCredentials
        .exists({ userId: user._id, status: 'ACTIVE' })
        .exec();
      const next = activeTotp ? 'VERIFY_TOTP' : 'ENROL_TOTP';
      const credential = await this.replacePreAuthChallenge(
        preAuth,
        user,
        membership,
        next === 'VERIFY_TOTP' ? 'SECOND_FACTOR' : 'TOTP_ENROLMENT',
      );
      await this.recordEvent(request, {
        eventType: 'PASSWORD_VERIFIED',
        reasonCode: next,
        outcome: 'SUCCESS',
        severity: 'INFO',
        businessId: business._id,
        membershipId: membership._id,
        targetUserId: user._id,
      });
      return { next, ...credential };
    }

    const result = await this.issuePasswordOnlySession(
      preAuth,
      user,
      membership,
    );
    await this.recordEvent(request, {
      eventType: 'LOGIN_SUCCEEDED',
      reasonCode: 'PASSWORD_ONLY_POLICY',
      outcome: 'SUCCESS',
      severity: 'INFO',
      businessId: business._id,
      membershipId: membership._id,
      targetUserId: user._id,
      sessionId: new Types.ObjectId(result.context.session.id),
    });
    return result;
  }

  async verifyTotp(
    code: string,
    challengeCredential: string,
    request: Request,
  ): Promise<FullAuthenticationResult> {
    const challenge = await this.findChallenge(
      challengeCredential,
      'SECOND_FACTOR',
    );
    if (!challenge.userId || !challenge.membershipId || !challenge.businessId)
      throw authenticationRequired();
    const credential = await this.totpCredentials
      .findOne({ userId: challenge.userId, status: 'ACTIVE' })
      .select('+ciphertext +iv +authTag')
      .exec();
    if (!credential) throw authenticationRequired();
    const secret = decryptTotpSecret(
      credential,
      credential._id.toHexString(),
      this.totpKeyring,
    );
    const step = await matchTotpStep(secret, code, new Date());
    if (step == null) {
      await this.challenges.updateOne(
        { _id: challenge._id, consumedAt: null, revokedAt: null },
        { $inc: { attempts: 1 } },
      );
      await this.recordEvent(request, {
        eventType: 'TOTP_FAILED',
        reasonCode: 'INVALID_SECOND_FACTOR',
        outcome: 'FAILURE',
        severity: 'WARN',
        businessId: challenge.businessId,
        membershipId: challenge.membershipId,
        targetUserId: challenge.userId,
      });
      throw authError(401, 'INVALID_SECOND_FACTOR', 'Invalid security code.');
    }

    const result = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const { user, membership } = await this.lockLoginProof(
          challenge.userId!,
          challenge.businessId!,
          challenge.membershipId!,
          challenge.membershipHistoryEventId,
          challenge.passwordProofFingerprint,
          session,
        );
        const consumed = await this.challenges.updateOne(
          {
            _id: challenge._id,
            consumedAt: null,
            revokedAt: null,
            expiresAt: { $gt: new Date() },
            $expr: { $lt: ['$attempts', '$maxAttempts'] },
          },
          { $set: { consumedAt: new Date() } },
          { session },
        );
        if (consumed.modifiedCount !== 1) throw authenticationRequired();
        const accepted = await this.totpCredentials.updateOne(
          {
            _id: credential._id,
            status: 'ACTIVE',
            $or: [
              { lastAcceptedStep: null },
              { lastAcceptedStep: { $lt: step } },
            ],
          },
          {
            $set: {
              lastAcceptedStep: step,
              failureCount: 0,
              blockedUntil: null,
            },
          },
          { session },
        );
        if (accepted.modifiedCount !== 1)
          throw authError(
            409,
            'TOTP_REPLAYED',
            'This security code was already used.',
          );
        if (!requiresTotp(membership)) throw authenticationRequired();
        await this.users.recordSuccessfulLogin(user._id, new Date(), session);
        return this.createSession(
          user._id,
          membership._id,
          membership.businessId,
          challenge.membershipHistoryEventId,
          ['PASSWORD', 'TOTP'],
          session,
        );
      },
    );
    await this.recordEvent(request, {
      eventType: 'LOGIN_SUCCEEDED',
      reasonCode: 'TOTP_VERIFIED',
      outcome: 'SUCCESS',
      severity: 'INFO',
      businessId: challenge.businessId,
      membershipId: challenge.membershipId,
      targetUserId: challenge.userId,
      sessionId: new Types.ObjectId(result.context.session.id),
    });
    return result;
  }

  async totpRateLimitSubject(credential: string): Promise<string | undefined> {
    try {
      const challenge = await this.findChallenge(credential, 'SECOND_FACTOR');
      return challenge.userId?.toHexString();
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 401)
        return undefined;
      throw error;
    }
  }

  async authenticateSession(
    credential: string,
    refreshIdle = true,
  ): Promise<AuthenticatedContext> {
    const parsed = this.parseCredential(credential);
    const session = await this.findValidSession(
      parsed.selector,
      parsed.verifierHash,
    );
    const now = new Date();
    const user = await this.users.findById(session.userId);
    if (
      !user ||
      user.status !== UserStatus.Active ||
      !user.emailNormalized ||
      !user.emailVerifiedAt
    )
      throw authenticationRequired();
    const trusted = trustedBusinessContext(session.businessId);
    const membership = await this.memberships.findById(
      trusted,
      session.membershipId,
    );
    const business = (
      await this.businesses.findActiveByIds([session.businessId])
    )[0];
    if (
      !membership ||
      membership.userId.toHexString() !== user._id.toHexString() ||
      membership.status !== MembershipStatus.Active ||
      !canSignIn(membership) ||
      !business
    )
      throw authenticationRequired();
    const latestHistory = membership.history.at(-1)?.eventId ?? null;
    if (!sameId(latestHistory, session.membershipHistoryEventId))
      throw authenticationRequired();
    if (
      requiresTotp(membership) &&
      (!session.authenticationMethods.includes('TOTP') ||
        !(await this.totpCredentials.exists({
          userId: user._id,
          status: 'ACTIVE',
        })))
    )
      throw authenticationRequired();

    if (
      refreshIdle &&
      now.getTime() - session.lastSeenAt.getTime() >= 300_000
    ) {
      const idleExpiresAt = new Date(
        Math.min(
          now.getTime() + this.idleMs,
          session.absoluteExpiresAt.getTime(),
        ),
      );
      const refreshed = await this.sessions.updateOne(
        {
          _id: session._id,
          revokedAt: null,
          idleExpiresAt: { $gt: now },
          absoluteExpiresAt: { $gt: now },
          lastSeenAt: session.lastSeenAt,
        },
        { $set: { lastSeenAt: now, idleExpiresAt } },
      );
      if (refreshed.modifiedCount !== 1)
        return this.authenticateSession(credential, false);
      session.lastSeenAt = now;
      session.idleExpiresAt = idleExpiresAt;
    }
    return this.buildContext(session, user, membership);
  }

  async logout(credential: string, request: Request): Promise<void> {
    const parsed = this.parseCredential(credential);
    const session = await this.sessions
      .findOne({ selector: parsed.selector })
      .select('+verifierHash')
      .exec();
    if (!session || !equalDigest(session.verifierHash, parsed.verifierHash))
      return;
    const revoked = await this.sessions.updateOne(
      { _id: session._id, revokedAt: null },
      { $set: { revokedAt: new Date(), revocationReasonCode: 'LOGOUT' } },
    );
    if (revoked.modifiedCount !== 1) return;
    await this.recordEvent(request, {
      eventType: 'SESSION_REVOKED',
      reasonCode: 'LOGOUT',
      outcome: 'SUCCESS',
      severity: 'INFO',
      businessId: session.businessId,
      membershipId: session.membershipId,
      targetUserId: session.userId,
      sessionId: session._id,
    });
  }

  private async issuePasswordOnlySession(
    preAuth: AuthChallengeRecord,
    user: UserDocument,
    membership: MembershipDocument,
  ): Promise<FullAuthenticationResult> {
    return runTransactionWithRetry(this.connection, async (session) => {
      const live = await this.lockLoginProof(
        user._id,
        membership.businessId,
        membership._id,
        membership.history.at(-1)?.eventId ?? null,
        fingerprint(user.passwordHash!),
        session,
      );
      if (requiresTotp(live.membership)) throw authenticationRequired();
      await this.consumeChallenge(preAuth._id, session);
      await this.users.recordSuccessfulLogin(user._id, new Date(), session);
      return this.createSession(
        user._id,
        membership._id,
        membership.businessId,
        membership.history.at(-1)?.eventId ?? null,
        ['PASSWORD'],
        session,
      );
    });
  }

  private async replacePreAuthChallenge(
    preAuth: AuthChallengeRecord,
    user: UserDocument,
    membership: MembershipDocument,
    type: 'SECOND_FACTOR' | 'TOTP_ENROLMENT',
  ): Promise<IssuedCredential> {
    const issued = createOpaqueToken();
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    await runTransactionWithRetry(this.connection, async (session) => {
      await this.lockLoginProof(
        user._id,
        membership.businessId,
        membership._id,
        membership.history.at(-1)?.eventId ?? null,
        fingerprint(user.passwordHash!),
        session,
      );
      await this.consumeChallenge(preAuth._id, session);
      await this.challenges.create(
        [
          {
            selector: issued.selector,
            verifierHash: issued.verifierHash,
            userId: user._id,
            businessId: membership.businessId,
            membershipId: membership._id,
            membershipHistoryEventId:
              membership.history.at(-1)?.eventId ?? null,
            type,
            passwordProofFingerprint: fingerprint(user.passwordHash!),
            passwordVerifiedAt: new Date(),
            attempts: 0,
            maxAttempts: 5,
            expiresAt,
            schemaVersion: 1,
          },
        ],
        { session },
      );
    });
    return {
      token: issued.token,
      expiresAt,
      csrfToken: deriveCsrfToken('challenge', issued.token, this.csrfKey),
    };
  }

  private async createSession(
    userId: Types.ObjectId,
    membershipId: Types.ObjectId,
    businessId: Types.ObjectId,
    membershipHistoryEventId: Types.ObjectId | null,
    authenticationMethods: string[],
    databaseSession: ClientSession,
  ): Promise<FullAuthenticationResult> {
    const now = new Date();
    const issued = createOpaqueToken();
    const absoluteExpiresAt = new Date(now.getTime() + this.absoluteMs);
    const idleExpiresAt = new Date(
      Math.min(now.getTime() + this.idleMs, absoluteExpiresAt.getTime()),
    );
    const rows = await this.sessions.create(
      [
        {
          selector: issued.selector,
          verifierHash: issued.verifierHash,
          userId,
          membershipId,
          businessId,
          membershipHistoryEventId,
          authenticationMethods,
          mfaVerifiedAt: authenticationMethods.includes('TOTP') ? now : null,
          lastSeenAt: now,
          idleExpiresAt,
          absoluteExpiresAt,
          schemaVersion: 1,
        },
      ],
      { session: databaseSession },
    );
    const persisted = rows[0].toObject() as AuthSessionRecord;
    const user = await this.users.findById(userId, databaseSession);
    const membership = await this.memberships.findById(
      trustedBusinessContext(businessId),
      membershipId,
      databaseSession,
    );
    if (!user || !membership) throw authenticationRequired();
    return {
      token: issued.token,
      expiresAt: absoluteExpiresAt,
      csrfToken: deriveCsrfToken('session', issued.token, this.csrfKey),
      context: await this.buildContext(persisted, user, membership),
    };
  }

  private async buildContext(
    session: AuthSessionRecord,
    user: UserDocument,
    membership: MembershipDocument,
  ): Promise<AuthenticatedContext> {
    const active = await this.memberships.findActiveByUser(user._id);
    const businesses = await this.businesses.findActiveByIds(
      active.map((item) => item.businessId),
    );
    const byId = new Map(
      businesses.map((business) => [business._id.toHexString(), business]),
    );
    const views = active
      .map((item) => {
        const business = byId.get(item.businessId.toHexString());
        return business ? membershipView(item, business) : null;
      })
      .filter((item): item is AuthenticatedMembershipView => item !== null);
    const current = views.find(
      (item) => item.id === membership._id.toHexString(),
    );
    if (!current || !user.emailNormalized || !user.emailVerifiedAt)
      throw authenticationRequired();
    return {
      userId: user._id,
      businessId: membership.businessId,
      membershipId: membership._id,
      roles: [...membership.roles],
      user: {
        id: user._id.toHexString(),
        displayName: user.displayName,
        email: user.emailNormalized,
        emailVerifiedAt: user.emailVerifiedAt.toISOString(),
      },
      currentMembership: current,
      activeMemberships: views,
      session: {
        id: session._id.toHexString(),
        createdAt: session.createdAt.toISOString(),
        lastSeenAt: session.lastSeenAt.toISOString(),
        expiresAt: earlier(
          session.idleExpiresAt,
          session.absoluteExpiresAt,
        ).toISOString(),
      },
    };
  }

  private async findValidSession(
    selector: string,
    verifierHash: Buffer,
  ): Promise<AuthSessionRecord> {
    const now = new Date();
    const session = await this.sessions
      .findOne({ selector })
      .select('+verifierHash')
      .exec();
    if (
      !session ||
      !equalDigest(session.verifierHash, verifierHash) ||
      session.revokedAt ||
      session.idleExpiresAt <= now ||
      session.absoluteExpiresAt <= now
    )
      throw authenticationRequired();
    return session;
  }

  private async findChallenge(
    credential: string,
    type: AuthChallengeRecord['type'],
  ): Promise<AuthChallengeRecord> {
    const parsed = this.parseCredential(credential);
    const now = new Date();
    const challenge = await this.challenges
      .findOne({ selector: parsed.selector, type })
      .select('+verifierHash +passwordProofFingerprint')
      .exec();
    if (
      !challenge ||
      !equalDigest(challenge.verifierHash, parsed.verifierHash) ||
      challenge.consumedAt ||
      challenge.revokedAt ||
      challenge.expiresAt <= now ||
      challenge.attempts >= challenge.maxAttempts
    )
      throw authenticationRequired();
    return challenge;
  }

  private parseCredential(credential: string) {
    const parsed = parseOpaqueCredential(credential);
    if (!parsed) throw authenticationRequired();
    return parsed;
  }

  private async lockLoginProof(
    userId: Types.ObjectId,
    businessId: Types.ObjectId,
    membershipId: Types.ObjectId,
    historyId: Types.ObjectId | null,
    proof: Buffer | null,
    session: ClientSession,
  ) {
    if (!proof || !(await this.users.lockActiveIdentity(userId, session)))
      throw authenticationRequired();
    const user = await this.users.findForAuthenticationById(userId, session);
    const scope = trustedBusinessContext(businessId);
    const business = await this.businesses.findById(scope, session);
    const membership = await this.memberships.findById(
      scope,
      membershipId,
      session,
    );
    if (
      !user?.emailVerifiedAt ||
      !user.passwordHash ||
      !equalDigest(proof, fingerprint(user.passwordHash)) ||
      business?.status !== BusinessStatus.Active ||
      membership?.status !== MembershipStatus.Active ||
      !membership.userId.equals(userId) ||
      !sameId(membership.history.at(-1)?.eventId ?? null, historyId)
    )
      throw authenticationRequired();
    return { user, membership };
  }

  private async consumeChallenge(
    challengeId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.challenges.updateOne(
      {
        _id: challengeId,
        consumedAt: null,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { consumedAt: new Date() } },
      { session },
    );
    if (result.modifiedCount !== 1) throw authenticationRequired();
  }

  private async recordEvent(
    request: Request,
    event: Omit<
      SecurityEventRecord,
      | 'requestId'
      | 'occurredAt'
      | 'expiresAt'
      | 'schemaVersion'
      | 'ipHash'
      | 'userAgentHash'
    >,
  ): Promise<void> {
    const now = new Date();
    const hash = (label: string, value: string) =>
      createHmac('sha256', this.auditKey)
        .update(label)
        .update('\0')
        .update(value)
        .digest();
    await this.events.create({
      ...event,
      requestId: authRequestId(request),
      ipHash: auditNetwork(request, (value) => hash('ip', value)),
      userAgentHash: hash(
        'user-agent',
        typeof request.headers['user-agent'] === 'string'
          ? request.headers['user-agent']
          : '',
      ),
      occurredAt: now,
      expiresAt: new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000),
      schemaVersion: 1,
    });
  }
}

function auditNetwork(request: Request, hash: (value: string) => Buffer) {
  const address = request.ip ?? request.socket.remoteAddress;
  if (!address) return null;
  try {
    return hash(networkSubject(address));
  } catch {
    return null;
  }
}

function requiresTotp(membership: MembershipDocument): boolean {
  return membership.roles.some((role) => MANDATORY_TOTP_ROLES.has(role));
}

function canSignIn(membership: MembershipDocument): boolean {
  return (
    requiresTotp(membership) ||
    membership.roles.includes(MembershipRole.Receptionist)
  );
}

function fingerprint(passwordHash: string): Buffer {
  return createHash('sha256').update(passwordHash, 'utf8').digest();
}

function earlier(left: Date, right: Date): Date {
  return left <= right ? left : right;
}

function sameId(
  left: Types.ObjectId | null,
  right: Types.ObjectId | null,
): boolean {
  return left === null && right === null
    ? true
    : left != null &&
        right != null &&
        left.toHexString() === right.toHexString();
}

function membershipView(
  membership: MembershipDocument,
  business: {
    _id: Types.ObjectId;
    name: string;
    slug: string;
  },
): AuthenticatedMembershipView {
  return {
    id: membership._id.toHexString(),
    businessId: business._id.toHexString(),
    businessName: business.name,
    businessSlug: business.slug,
    roles: [...membership.roles],
    status: membership.status,
  };
}
