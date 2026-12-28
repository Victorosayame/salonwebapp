import { createHash, createHmac } from 'node:crypto';
import { HttpException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { authAuditExpiry } from './audit-retention';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Request } from 'express';
import { ScureBase32Plugin } from '@otplib/plugin-base32-scure';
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
import {
  lockPendingProfile,
  StaffProfile,
} from '../staff/staff-profile.schema';
import { MembershipRepository } from '../memberships/membership.repository';
import type { MembershipDocument } from '../memberships/membership.schema';
import { UserRepository } from '../users/user.repository';
import type { UserDocument } from '../users/user.schema';
import {
  createOpaqueToken,
  createTotpSecret,
  decryptTotpSecret,
  deriveCsrfToken,
  encryptTotpSecret,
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
import type { Invitation } from './email-verification.service';
import { SecurityNotices } from './security-notices';
import { PasswordAudit } from './password-audit';
import {
  fenceBusiness,
  fenceMembership,
  invalidFactor,
  issueRecoverySet,
  recordFactorFailure,
  revokeAuthState,
  totpFailureReset,
} from './auth-state';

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
  replacedBySessionId?: Types.ObjectId | null;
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
  onboardingInvitationId?: Types.ObjectId | null;
  proofTotpCredentialId?: Types.ObjectId | null;
  replacesTotpCredentialId?: Types.ObjectId | null;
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
  blockedUntil?: Date | null;
  enrolmentChallengeId: Types.ObjectId | null;
}

interface RecoveryCodeRecord {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  totpCredentialId: Types.ObjectId;
  setId: Types.ObjectId;
  codeHash: string;
  status: string;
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
  private recoveryWorkers = 0;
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
    private readonly config: ConfigService,
    @Optional() private readonly phaseAudit?: PasswordAudit,
    @Optional() private readonly notices?: SecurityNotices,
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
        challenge.expiresAt <= now ||
        (challenge.type === 'TOTP_REPLACEMENT' &&
          challenge.attempts >= challenge.maxAttempts)
      )
        throw authenticationRequired();
      if (challenge.type === 'TOTP_REPLACEMENT') {
        const live = await this.findChallenge(credential, 'TOTP_REPLACEMENT');
        await this.assertChallengeIdentity(live);
        if (
          !(await this.totpCredentials.exists({
            _id: live.replacesTotpCredentialId,
            userId: live.userId,
            status: 'ACTIVE',
          }))
        )
          throw authenticationRequired();
      }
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
    if (!membership || !canSignIn(membership))
      throw authError(
        403,
        'MEMBERSHIP_INACTIVE',
        'The business membership is not active.',
      );
    const invitation =
      membership.status === MembershipStatus.Invited
        ? await this.eligibleInvitation(user, membership).exec()
        : null;
    if (membership.status !== MembershipStatus.Active && !invitation)
      throw authError(
        403,
        'MEMBERSHIP_INACTIVE',
        'The business membership is not active.',
      );
    if (
      membership.roles.includes(MembershipRole.Staff) &&
      (!membership.staffProfileId ||
        (invitation &&
          !(await this.connection
            .model<StaffProfile>(StaffProfile.name)
            .exists({
              _id: membership.staffProfileId,
              businessId: business._id,
              status: 'PENDING',
            }))))
    )
      throw authError(
        403,
        'STAFF_PROFILE_REQUIRED',
        'An active staff profile is required.',
      );

    const activeTotp = await this.totpCredentials
      .exists({ userId: user._id, status: 'ACTIVE' })
      .exec();
    if (activeTotp || requiresTotp(membership)) {
      const next = activeTotp ? 'VERIFY_TOTP' : 'ENROL_TOTP';
      const credential = await this.replacePreAuthChallenge(
        preAuth,
        user,
        membership,
        next === 'VERIFY_TOTP' ? 'SECOND_FACTOR' : 'TOTP_ENROLMENT',
        invitation?._id,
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
      invitation?._id,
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
      .findOne({
        _id: challenge.proofTotpCredentialId ?? null,
        userId: challenge.userId,
        status: 'ACTIVE',
      })
      .select('+ciphertext +iv +authTag')
      .exec();
    if (!credential) throw authenticationRequired();
    if (credential.blockedUntil && credential.blockedUntil > new Date())
      throw invalidFactor();
    const secret = decryptTotpSecret(
      credential,
      credential._id.toHexString(),
      this.totpKeyring,
    );
    const step = await matchTotpStep(secret, code, new Date());
    if (step == null) {
      await runTransactionWithRetry(this.connection, async (session) => {
        await this.lockChallengeIdentity(challenge, session);
        const failed = await this.challenges.updateOne(
          { _id: challenge._id, ...this.liveChallengeFilter() },
          { $inc: { attempts: 1 } },
          { session },
        );
        if (failed.modifiedCount)
          await recordFactorFailure(
            this.connection,
            credential._id,
            new Date(),
            session,
          );
      });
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
          challenge.onboardingInvitationId,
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
        const currentStep = Math.floor(Date.now() / 30_000);
        if (step < currentStep - 1 || step > currentStep) throw invalidFactor();
        const liveFactor = await this.totpCredentials
          .findOne({ _id: credential._id, userId: user._id, status: 'ACTIVE' })
          .session(session)
          .exec();
        if (
          !liveFactor ||
          (liveFactor.blockedUntil && liveFactor.blockedUntil > new Date())
        )
          throw invalidFactor();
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
              ...totpFailureReset,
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
        return this.finishLogin(
          user,
          membership,
          challenge.onboardingInvitationId,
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

  async totpRateLimitSubject(
    credential: string,
    type: 'SECOND_FACTOR' | 'TOTP_ENROLMENT' | 'ENROLMENT' = 'SECOND_FACTOR',
  ): Promise<string | undefined> {
    try {
      const challenge =
        type === 'ENROLMENT'
          ? await this.findEnrolmentChallenge(credential)
          : await this.findChallenge(credential, type);
      return challenge.userId?.toHexString();
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === 401)
        return undefined;
      throw error;
    }
  }

  async beginTotpEnrolment(token: string) {
    const challenge = await this.findEnrolmentChallenge(token);
    return runTransactionWithRetry(this.connection, async (session) => {
      const { user, business } = await this.lockEnrolment(challenge, session);
      const pending = await this.totpCredentials
        .findOne({ userId: user._id, status: 'PENDING' })
        .select('+ciphertext +iv +authTag')
        .session(session)
        .exec();
      let secret: string;
      if (pending?.enrolmentChallengeId?.equals(challenge._id)) {
        secret = new ScureBase32Plugin().encode(
          decryptTotpSecret(
            pending,
            pending._id.toHexString(),
            this.totpKeyring,
          ),
        );
      } else {
        if (
          pending?.enrolmentChallengeId &&
          (await this.challenges
            .exists({
              _id: pending.enrolmentChallengeId,
              ...this.liveChallengeFilter(),
            })
            .session(session)
            .exec())
        )
          throw authError(
            409,
            'TOTP_ENROLMENT_IN_PROGRESS',
            'Finish the current enrolment before starting another.',
          );
        const id = pending?._id ?? new Types.ObjectId();
        secret = createTotpSecret();
        const filter = { _id: id, userId: user._id, status: 'PENDING' };
        const values = {
          ...encryptTotpSecret(secret, id.toHexString(), this.totpKeyring),
          enrolmentChallengeId: challenge._id,
          schemaVersion: 1,
        };
        if (pending) {
          const replaced = await this.totpCredentials.updateOne(
            filter,
            { $set: values },
            { runValidators: true, session },
          );
          if (replaced.matchedCount !== 1) throw authenticationRequired();
        } else {
          await this.totpCredentials.create([{ ...filter, ...values }], {
            session,
          });
        }
      }
      const issuer = business.name;
      const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(user.emailNormalized!)}`;
      const params = new URLSearchParams({
        secret,
        issuer,
        algorithm: 'SHA1',
        digits: '6',
        period: '30',
      });
      return {
        manualKey: secret,
        otpauthUri: `otpauth://totp/${label}?${params}`,
        expiresAt: challenge.expiresAt.toISOString(),
      };
    });
  }

  async redeemRecoveryCode(token: string, code: string, request: Request) {
    const challenge = await this.findChallenge(token, 'SECOND_FACTOR');
    if (challenge.onboardingInvitationId || !challenge.proofTotpCredentialId)
      throw authenticationRequired();
    const { user, membership } = await this.assertChallengeIdentity(challenge);
    const factorId = challenge.proofTotpCredentialId;
    if (
      !(await this.totpCredentials.exists({
        _id: factorId,
        userId: user._id,
        status: 'ACTIVE',
      }))
    )
      throw authenticationRequired();
    if (this.recoveryWorkers >= 2) {
      throw authError(
        429,
        'AUTH_RATE_LIMITED',
        'Too many attempts. Try again later.',
      );
    }
    const codes = this.connection.model<RecoveryCodeRecord>('TotpRecoveryCode');
    let matched: Types.ObjectId | undefined;
    this.recoveryWorkers++;
    try {
      const rows = await codes
        .find({
          userId: user._id,
          totpCredentialId: factorId,
          status: 'ACTIVE',
        })
        .select('+codeHash')
        .limit(11)
        .exec();
      if (
        rows.length > 10 ||
        new Set(rows.map((row) => row.setId.toHexString())).size > 1
      )
        throw new Error('Invalid active recovery set.');
      if (
        /^[\w-]{22}$/.test(code) &&
        Buffer.from(code, 'base64url').toString('base64url') === code
      ) {
        for (const row of rows) {
          if (await verifyPassword(row.codeHash, code)) matched = row._id;
        }
      }
    } finally {
      this.recoveryWorkers--;
    }
    const issued = createOpaqueToken();
    const audit = this.requireAudit();
    const evidence = {
      ...audit.capture(request),
      businessId: membership.businessId,
      membershipId: membership._id,
    };
    const result = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const live = await this.lockChallengeIdentity(challenge, session);
        if (
          !(await this.totpCredentials
            .exists({ _id: factorId, userId: live.user._id, status: 'ACTIVE' })
            .session(session))
        )
          throw authenticationRequired();
        if (
          !(await this.challenges
            .exists({ _id: challenge._id, ...this.liveChallengeFilter() })
            .session(session))
        )
          throw authenticationRequired();
        const matchFilter = {
          _id: matched,
          userId: user._id,
          totpCredentialId: factorId,
          status: 'ACTIVE',
        };
        const at = new Date();
        if (!matched || !(await codes.exists(matchFilter).session(session))) {
          const failed = await this.challenges.updateOne(
            { _id: challenge._id, ...this.liveChallengeFilter() },
            { $inc: { attempts: 1 } },
            { session },
          );
          if (!failed.modifiedCount) throw authenticationRequired();
          await audit.record(
            evidence,
            'RECOVERY_CODE_FAILED',
            'INVALID_RECOVERY_CODE',
            'FAILURE',
            user._id,
            session,
            at,
          );
          return null;
        }
        if (
          await this.challenges
            .exists({
              userId: user._id,
              type: 'TOTP_REPLACEMENT',
              replacesTotpCredentialId: factorId,
              ...this.liveChallengeFilter(),
            })
            .session(session)
        )
          throw authError(
            409,
            'TOTP_ENROLMENT_IN_PROGRESS',
            'Finish the current enrolment before starting another.',
          );
        const used = await codes.updateOne(
          matchFilter,
          { $set: { status: 'USED', usedAt: at } },
          { session },
        );
        if (!used.modifiedCount) throw authenticationRequired();
        await this.consumeChallenge(challenge._id, session);
        const expiresAt = new Date(+at + 300_000);
        await this.challenges.create(
          [
            {
              selector: issued.selector,
              verifierHash: issued.verifierHash,
              type: 'TOTP_REPLACEMENT',
              userId: user._id,
              businessId: membership.businessId,
              membershipId: membership._id,
              membershipHistoryEventId: challenge.membershipHistoryEventId,
              passwordProofFingerprint: challenge.passwordProofFingerprint,
              passwordVerifiedAt: challenge.passwordVerifiedAt,
              replacesTotpCredentialId: factorId,
              maxAttempts: 5,
              expiresAt,
              schemaVersion: 1,
            },
          ],
          { session },
        );
        const event = await audit.record(
          evidence,
          'RECOVERY_CODE_USED',
          'REPLACEMENT_STARTED',
          'SUCCESS',
          user._id,
          session,
          at,
        );
        return {
          expiresAt,
          at,
          event: event!,
          email: live.user.emailNormalized,
        };
      },
    );
    if (!result)
      throw authError(401, 'INVALID_RECOVERY_CODE', 'Invalid recovery code.');
    this.notices?.afterCommit(
      'RECOVERY_CODE_USED',
      result.email,
      result.at,
      result.event,
      user._id,
      evidence,
    );
    return {
      token: issued.token,
      expiresAt: result.expiresAt,
      csrfToken: deriveCsrfToken('challenge', issued.token, this.csrfKey),
    };
  }

  async confirmTotpEnrolment(code: string, token: string, request: Request) {
    const challenge = await this.findEnrolmentChallenge(token);
    const pending = await this.totpCredentials
      .findOne({
        userId: challenge.userId,
        status: 'PENDING',
        enrolmentChallengeId: challenge._id,
      })
      .select('+ciphertext +iv +authTag')
      .exec();
    if (!pending) throw authenticationRequired();
    const secret = decryptTotpSecret(
      pending,
      pending._id.toHexString(),
      this.totpKeyring,
    );
    if ((await matchTotpStep(secret, code, new Date())) === null) {
      await runTransactionWithRetry(this.connection, async (session) => {
        const { user, membership } = await this.lockEnrolment(
          challenge,
          session,
        );
        const failed = await this.challenges.updateOne(
          { _id: challenge._id, ...this.liveChallengeFilter() },
          { $inc: { attempts: 1 } },
          { session },
        );
        if (!failed.modifiedCount) throw authenticationRequired();
        if (this.phaseAudit)
          await this.phaseAudit.record(
            {
              ...this.phaseAudit.capture(request),
              businessId: membership.businessId,
              membershipId: membership._id,
            },
            'TOTP_ENROLMENT_PROOF_FAILED',
            'INVALID_SECOND_FACTOR',
            'FAILURE',
            user._id,
            session,
          );
      });
      throw authError(401, 'INVALID_SECOND_FACTOR', 'Invalid security code.');
    }

    const { recoveryCodes, records } = await issueRecoverySet(
      pending.userId,
      pending._id,
    );
    const replacing = challenge.type === 'TOTP_REPLACEMENT';
    const evidence = replacing
      ? {
          ...this.requireAudit().capture(request),
          businessId: challenge.businessId ?? undefined,
          membershipId: challenge.membershipId ?? undefined,
        }
      : undefined;

    const result = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const { user, membership } = await this.lockEnrolment(
          challenge,
          session,
        );
        const step = await matchTotpStep(secret, code, new Date());
        if (step === null)
          throw authError(
            401,
            'INVALID_SECOND_FACTOR',
            'Invalid security code.',
          );
        await this.consumeChallenge(challenge._id, session);
        const at = new Date();
        if (replacing) {
          const retired = await this.totpCredentials.updateOne(
            {
              _id: challenge.replacesTotpCredentialId,
              userId: user._id,
              status: 'ACTIVE',
            },
            {
              $set: {
                status: 'REVOKED',
                revokedAt: at,
                replacedByCredentialId: pending._id,
              },
            },
            { session },
          );
          if (!retired.modifiedCount) throw authenticationRequired();
          await this.connection
            .model<RecoveryCodeRecord>('TotpRecoveryCode')
            .updateMany(
              {
                userId: user._id,
                totpCredentialId: challenge.replacesTotpCredentialId,
                status: 'ACTIVE',
              },
              { $set: { status: 'REVOKED', revokedAt: at } },
              { session },
            );
        }
        const activated = await this.totpCredentials.updateOne(
          {
            _id: pending._id,
            userId: user._id,
            status: 'PENDING',
            enrolmentChallengeId: challenge._id,
            keyId: pending.keyId,
            iv: pending.iv,
          },
          {
            $set: {
              status: 'ACTIVE',
              activatedAt: new Date(),
              lastAcceptedStep: step,
            },
          },
          { session, runValidators: true },
        );
        if (activated.modifiedCount !== 1) throw authenticationRequired();
        await this.connection
          .model('TotpRecoveryCode')
          .insertMany(records, { session });
        await revokeAuthState(
          this.connection,
          { userId: user._id },
          at,
          replacing ? 'TOTP_REPLACED' : 'TOTP_ENROLLED',
          session,
        );
        const authentication = await this.finishLogin(
          user,
          membership,
          challenge.onboardingInvitationId,
          replacing
            ? ['PASSWORD', 'RECOVERY_CODE', 'TOTP']
            : ['PASSWORD', 'TOTP'],
          session,
        );
        const event = evidence
          ? await this.requireAudit().record(
              evidence,
              'TOTP_REPLACED',
              'GLOBAL_FACTOR_CUTOVER',
              'SUCCESS',
              user._id,
              session,
              at,
            )
          : undefined;
        return {
          authentication,
          event,
          at,
          email: user.emailNormalized,
          userId: user._id,
        };
      },
    );
    if (evidence && result.event) {
      this.notices?.afterCommit(
        'TOTP_REPLACED',
        result.email,
        result.at,
        result.event,
        result.userId,
        evidence,
      );
    } else
      await this.recordEvent(request, {
        eventType: 'TOTP_ENROLLED',
        reasonCode: 'INITIAL_TOTP_ENROLMENT',
        outcome: 'SUCCESS',
        severity: 'INFO',
        businessId: challenge.businessId,
        membershipId: challenge.membershipId,
        targetUserId: challenge.userId,
      });
    return { ...result.authentication, recoveryCodes };
  }

  private async lockEnrolment(
    challenge: AuthChallengeRecord,
    session: ClientSession,
  ) {
    if (!challenge.userId || !challenge.businessId || !challenge.membershipId)
      throw authenticationRequired();
    const scope = await this.lockLoginProof(
      challenge.userId,
      challenge.businessId,
      challenge.membershipId,
      challenge.membershipHistoryEventId,
      challenge.passwordProofFingerprint,
      session,
      challenge.onboardingInvitationId,
    );
    if (
      (challenge.type === 'TOTP_ENROLMENT' &&
        !requiresTotp(scope.membership)) ||
      !(await this.challenges
        .exists({ _id: challenge._id, ...this.liveChallengeFilter() })
        .session(session)
        .exec()) ||
      !(await this.enrolmentFactorMatches(challenge, scope.user._id, session))
    )
      throw authenticationRequired();
    return scope;
  }

  private async enrolmentFactorMatches(
    challenge: AuthChallengeRecord,
    userId: Types.ObjectId,
    session: ClientSession,
  ) {
    const active = await this.totpCredentials
      .exists({ userId, status: 'ACTIVE' })
      .session(session)
      .exec();
    return challenge.type === 'TOTP_REPLACEMENT'
      ? !challenge.onboardingInvitationId &&
          !!active &&
          active._id.equals(challenge.replacesTotpCredentialId ?? undefined)
      : !active;
  }

  private findEnrolmentChallenge(credential: string) {
    return this.findChallenge(credential, [
      'TOTP_ENROLMENT',
      'TOTP_REPLACEMENT',
    ]);
  }

  private requireAudit() {
    if (!this.phaseAudit)
      throw new Error('Authentication audit is unavailable.');
    return this.phaseAudit;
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
    const activeFactor = await this.totpCredentials.exists({
      userId: user._id,
      status: 'ACTIVE',
    });
    if (
      (requiresTotp(membership) || activeFactor) &&
      (!activeFactor || !session.authenticationMethods.includes('TOTP'))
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
    const startedAt = Date.now();
    const parsed = this.parseCredential(credential);
    const session = await this.sessions
      .findOne({ selector: parsed.selector })
      .select('+verifierHash')
      .exec();
    if (!session || !equalDigest(session.verifierHash, parsed.verifierHash))
      return;
    if (session.revokedAt && +session.revokedAt < startedAt) return;
    const scope = {
      userId: session.userId,
      businessId: session.businessId,
      membershipId: session.membershipId,
    };
    let id = session._id;
    const seen = new Set<string>();
    while (!seen.has(id.toHexString())) {
      seen.add(id.toHexString());
      const revoked = await this.sessions.updateOne(
        { ...scope, _id: id, revokedAt: null },
        { $set: { revokedAt: new Date(), revocationReasonCode: 'LOGOUT' } },
      );
      if (revoked.modifiedCount === 1) {
        await this.recordEvent(request, {
          eventType: 'SESSION_REVOKED',
          reasonCode: 'LOGOUT',
          outcome: 'SUCCESS',
          severity: 'INFO',
          businessId: session.businessId,
          membershipId: session.membershipId,
          targetUserId: session.userId,
          sessionId: id,
        });
        return;
      }
      const replaced = await this.sessions
        .findOne({ ...scope, _id: id, revocationReasonCode: 'REAUTHENTICATED' })
        .exec();
      if (
        !replaced?.replacedBySessionId ||
        replaced.replacedBySessionId.equals(id) ||
        +session.absoluteExpiresAt <= Date.now()
      )
        return;
      id = replaced.replacedBySessionId;
    }
  }

  private async issuePasswordOnlySession(
    preAuth: AuthChallengeRecord,
    user: UserDocument,
    membership: MembershipDocument,
    invitationId?: Types.ObjectId,
  ): Promise<FullAuthenticationResult> {
    return runTransactionWithRetry(this.connection, async (session) => {
      const live = await this.lockLoginProof(
        user._id,
        membership.businessId,
        membership._id,
        membership.history.at(-1)?.eventId ?? null,
        fingerprint(user.passwordHash!),
        session,
        invitationId,
      );
      if (
        requiresTotp(live.membership) ||
        (await this.totpCredentials
          .exists({
            userId: user._id,
            status: 'ACTIVE',
          })
          .session(session))
      )
        throw authenticationRequired();
      await this.consumeChallenge(preAuth._id, session);
      return this.finishLogin(
        live.user,
        live.membership,
        invitationId,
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
    invitationId?: Types.ObjectId,
  ): Promise<IssuedCredential> {
    const issued = createOpaqueToken();
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    await runTransactionWithRetry(this.connection, async (session) => {
      const live = await this.lockLoginProof(
        user._id,
        membership.businessId,
        membership._id,
        membership.history.at(-1)?.eventId ?? null,
        fingerprint(user.passwordHash!),
        session,
        invitationId,
      );
      const factor = await this.totpCredentials
        .exists({ userId: user._id, status: 'ACTIVE' })
        .session(session);
      if (
        (type === 'SECOND_FACTOR' && !factor) ||
        (type === 'TOTP_ENROLMENT' &&
          (factor || !requiresTotp(live.membership)))
      )
        throw authenticationRequired();
      await this.consumeChallenge(preAuth._id, session);
      await this.challenges.create(
        [
          {
            selector: issued.selector,
            verifierHash: issued.verifierHash,
            userId: user._id,
            businessId: membership.businessId,
            membershipId: membership._id,
            onboardingInvitationId: invitationId ?? null,
            membershipHistoryEventId:
              membership.history.at(-1)?.eventId ?? null,
            type,
            proofTotpCredentialId: factor?._id ?? null,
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
      context: await this.buildContext(
        persisted,
        user,
        membership,
        databaseSession,
      ),
    };
  }

  private async buildContext(
    session: AuthSessionRecord,
    user: UserDocument,
    membership: MembershipDocument,
    databaseSession?: ClientSession,
  ): Promise<AuthenticatedContext> {
    const active = await this.memberships.findActiveByUser(
      user._id,
      databaseSession,
    );
    const businesses = await this.businesses.findActiveByIds(
      active.map((item) => item.businessId),
      databaseSession,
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
    type: AuthChallengeRecord['type'] | AuthChallengeRecord['type'][],
  ): Promise<AuthChallengeRecord> {
    const parsed = this.parseCredential(credential);
    const now = new Date();
    const challenge = await this.challenges
      .findOne({
        selector: parsed.selector,
        type: Array.isArray(type) ? { $in: type } : type,
      })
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
    invitationId?: Types.ObjectId | null,
  ) {
    await fenceBusiness(this.connection, businessId, session);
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
      !membership ||
      !canSignIn(membership) ||
      !membership.userId.equals(userId) ||
      !sameId(membership.history.at(-1)?.eventId ?? null, historyId)
    )
      throw authenticationRequired();
    if (invitationId) {
      if (
        membership.status !== MembershipStatus.Invited ||
        !(await this.eligibleInvitation(user, membership, invitationId)
          .session(session)
          .exec())
      )
        throw authenticationRequired();
      if (
        membership.roles.includes(MembershipRole.Staff) &&
        (!membership.staffProfileId ||
          !(await lockPendingProfile(
            this.connection,
            businessId,
            membership.staffProfileId,
            session,
          )))
      )
        throw authError(
          403,
          'STAFF_PROFILE_REQUIRED',
          'A pending staff profile is required.',
        );
    } else if (membership.status !== MembershipStatus.Active) {
      throw authenticationRequired();
    }
    await fenceMembership(
      this.connection,
      { userId, businessId, membershipId },
      session,
      membership.status,
    );
    return { user, membership, business };
  }

  private lockChallengeIdentity(
    challenge: AuthChallengeRecord,
    session: ClientSession,
  ) {
    if (!challenge.userId || !challenge.businessId || !challenge.membershipId)
      throw authenticationRequired();
    return this.lockLoginProof(
      challenge.userId,
      challenge.businessId,
      challenge.membershipId,
      challenge.membershipHistoryEventId,
      challenge.passwordProofFingerprint,
      session,
      challenge.onboardingInvitationId,
    );
  }

  private async assertChallengeIdentity(challenge: AuthChallengeRecord) {
    const { userId, businessId, membershipId, passwordProofFingerprint } =
      challenge;
    if (!userId || !businessId || !membershipId || !passwordProofFingerprint)
      throw authenticationRequired();
    const scope = trustedBusinessContext(businessId);
    const [user, membership, business] = await Promise.all([
      this.users.findForAuthenticationById(userId),
      this.memberships.findById(scope, membershipId),
      this.businesses.findById(scope),
    ]);
    if (
      !user?.passwordHash ||
      !user.emailNormalized ||
      !user.emailVerifiedAt ||
      user.status !== UserStatus.Active ||
      !equalDigest(passwordProofFingerprint, fingerprint(user.passwordHash)) ||
      business?.status !== BusinessStatus.Active ||
      membership?.status !== MembershipStatus.Active ||
      !membership.userId.equals(userId) ||
      !canSignIn(membership) ||
      (membership.roles.includes(MembershipRole.Staff) &&
        !membership.staffProfileId) ||
      !sameId(
        membership.history.at(-1)?.eventId ?? null,
        challenge.membershipHistoryEventId,
      )
    )
      throw authenticationRequired();
    return { user, membership };
  }

  private eligibleInvitation(
    user: UserDocument,
    membership: MembershipDocument,
    invitationId?: Types.ObjectId,
  ) {
    return this.connection.model<Invitation>('AuthInvitation').findOne({
      ...(invitationId ? { _id: invitationId } : {}),
      businessId: membership.businessId,
      membershipId: membership._id,
      userId: user._id,
      emailNormalizedSnapshot: user.emailNormalized,
      status: 'ACCEPTED',
      revokedAt: null,
      onboardingCompletedAt: null,
      emailVerifiedAt: { $type: 'date' },
      expiresAt: { $gt: new Date() },
      rolesSnapshot: { $all: membership.roles, $size: membership.roles.length },
    });
  }

  private async finishLogin(
    user: UserDocument,
    membership: MembershipDocument,
    invitationId: Types.ObjectId | null | undefined,
    methods: string[],
    session: ClientSession,
  ) {
    const scope = trustedBusinessContext(membership.businessId);
    let current = membership;
    if (invitationId) {
      if (
        membership.roles.includes(MembershipRole.Staff) &&
        (!membership.staffProfileId ||
          !(await lockPendingProfile(
            this.connection,
            membership.businessId,
            membership.staffProfileId,
            session,
            user._id,
          )))
      )
        throw authError(
          403,
          'STAFF_PROFILE_REQUIRED',
          'A pending staff profile is required.',
        );
      const filter = this.eligibleInvitation(
        user,
        membership,
        invitationId,
      ).getFilter();
      const completed = await this.connection
        .model<Invitation>('AuthInvitation')
        .updateOne(
          filter,
          { $set: { onboardingCompletedAt: new Date() } },
          { session },
        )
        .exec();
      if (completed.modifiedCount !== 1) throw authenticationRequired();
      await this.memberships.appendAuthorizationChange(
        scope,
        membership._id,
        membership,
        { roles: membership.roles, status: MembershipStatus.Active },
        user._id,
        'INVITATION_ONBOARDING_COMPLETED',
        session,
      );
      const activated = await this.memberships.findById(
        scope,
        membership._id,
        session,
      );
      if (!activated) throw authenticationRequired();
      current = activated;
    }
    await this.users.recordSuccessfulLogin(user._id, new Date(), session);
    return this.createSession(
      user._id,
      current._id,
      current.businessId,
      current.history.at(-1)?.eventId ?? null,
      methods,
      session,
    );
  }

  private liveChallengeFilter() {
    return {
      consumedAt: null,
      revokedAt: null,
      expiresAt: { $gt: new Date() },
      $expr: { $lt: ['$attempts', '$maxAttempts'] },
    };
  }

  private async consumeChallenge(
    challengeId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    const result = await this.challenges.updateOne(
      {
        _id: challengeId,
        ...this.liveChallengeFilter(),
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
      expiresAt: authAuditExpiry(
        now,
        this.config.get<number>('AUTH_AUDIT_RETENTION_DAYS'),
      ),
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
