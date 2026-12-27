import { createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  Types,
  type ClientSession,
  type Connection,
  type InferSchemaType,
  type Model,
  type QueryFilter,
} from 'mongoose';
import type { Business } from '../businesses/business.schema';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import type { Membership } from '../memberships/membership.schema';
import type { User } from '../users/user.schema';
import {
  createOpaqueToken,
  decryptTotpSecret,
  equalDigest,
  hashPassword,
  matchTotpStep,
  parseOpaqueToken,
  verifyPassword,
  type TotpKeyring,
} from './auth.crypto';
import { authError, authenticationRequired } from './auth.errors';
import { recordFactorFailure, totpFailureReset } from './auth-state';
import type {
  AuthChallengeSchema,
  AuthSessionSchema,
  PasswordResetTokenSchema,
  TotpCredentialSchema,
} from './auth.schemas';
import type { AuthenticatedContext } from './auth.types';
import { validateInitialPassword } from './initial-password-policy';
import {
  AuthMailTransportError,
  OnboardingMail,
  type AuthMailMessage,
} from './onboarding-mail';
import { PasswordAudit, type PasswordAuditContext } from './password-audit';

const activeProof = { usedAt: null, revokedAt: null };
const invalidProof = () =>
  authError(
    400,
    'INVALID_OR_EXPIRED_TOKEN',
    'The token is invalid or expired.',
  );
const invalidReauth = () =>
  authError(
    401,
    'REAUTHENTICATION_FAILED',
    'Could not verify your current credentials.',
  );
const parse = (token: string) => {
  const proof = parseOpaqueToken(token);
  if (!proof) throw invalidProof();
  return proof;
};
type Proof = ReturnType<typeof parse>;
type Reset = InferSchemaType<typeof PasswordResetTokenSchema>;
const mandatory = (roles: MembershipRole[]) =>
  roles.some(
    (role) =>
      role === MembershipRole.Owner ||
      role === MembershipRole.Manager ||
      role === MembershipRole.Staff,
  );

@Injectable()
export class PasswordService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel('User') private readonly users: Model<User>,
    @InjectModel('Business') private readonly businesses: Model<Business>,
    @InjectModel('Membership') private readonly memberships: Model<Membership>,
    @InjectModel('PasswordResetToken') private readonly tokens: Model<Reset>,
    @InjectModel('AuthSession')
    private readonly sessions: Model<InferSchemaType<typeof AuthSessionSchema>>,
    @InjectModel('AuthChallenge')
    private readonly challenges: Model<
      InferSchemaType<typeof AuthChallengeSchema>
    >,
    @InjectModel('TotpCredential')
    private readonly factors: Model<
      InferSchemaType<typeof TotpCredentialSchema>
    >,
    private readonly config: ConfigService,
    private readonly mail: OnboardingMail,
    private readonly audit: PasswordAudit,
  ) {}

  async forgot(email: string, context: PasswordAuditContext) {
    const started = performance.now();
    try {
      const material = createOpaqueToken();
      const user = await this.users
        .findOne({ emailNormalized: email })
        .select('+passwordHash')
        .exec();
      if (
        user?.status === UserStatus.Active &&
        user.passwordHash &&
        user.emailVerifiedAt
      ) {
        const observed = {
          _id: user._id,
          status: UserStatus.Active,
          passwordHash: user.passwordHash,
          emailNormalized: email,
          emailVerifiedAt: user.emailVerifiedAt,
        };
        try {
          let next = material;
          const issued = await runTransactionWithRetry(
            this.connection,
            async (session) => {
              const credential = next;
              next = createOpaqueToken();
              const locked = await this.users.updateOne(
                observed,
                { $inc: { __v: 1 } },
                { session, timestamps: false },
              );
              if (!locked.matchedCount) return null;
              const expiresAt = new Date(Date.now() + 30 * 60_000);
              await this.tokens.updateOne(
                { userId: user._id, ...activeProof },
                {
                  $set: {
                    selector: credential.selector,
                    verifierHash: credential.verifierHash,
                    expiresAt,
                    emailNormalizedSnapshot: email,
                    emailVerifiedAtSnapshot: observed.emailVerifiedAt,
                    ...activeProof,
                  },
                },
                { upsert: true, runValidators: true, session },
              );
              return { ...credential, expiresAt };
            },
          );
          if (issued) {
            const link = new URL(
              '/reset-password',
              this.config.get<string>('AUTH_PUBLIC_FRONTEND_URL') ??
                this.config.getOrThrow<string>('FRONTEND_ORIGIN'),
            );
            link.hash = new URLSearchParams({ token: issued.token }).toString();
            this.deliver(
              { kind: 'PASSWORD_RESET', email, link: link.toString() },
              issued.selector,
              context,
              user._id,
              async () =>
                (await this.tokens.exists({
                  userId: user._id,
                  selector: issued.selector,
                  ...activeProof,
                  expiresAt: { $gt: new Date() },
                })) !== null,
            );
          }
        } catch {
          await this.audit.record(
            context,
            'PASSWORD_RESET_ISSUANCE_FAILED',
            'ISSUANCE_FAILED',
            'FAILURE',
            user._id,
          );
        }
      }
      await this.audit.record(
        context,
        'PASSWORD_RESET_REQUESTED',
        'REQUEST_ACCEPTED',
        'SUCCESS',
      );
    } finally {
      const floor =
        this.config.get<number>('AUTH_PASSWORD_RECOVERY_RESPONSE_MS') ?? 1800;
      await delay(Math.max(0, floor - (performance.now() - started)));
    }
  }

  async verify(token: string, context: PasswordAuditContext) {
    const { user } = await this.readProof(parse(token));
    await this.audit.record(
      context,
      'PASSWORD_RESET_PROOF_VERIFIED',
      'VALID_PROOF',
      'SUCCESS',
      user._id,
    );
  }

  async reset(
    token: string,
    newPassword: string,
    context: PasswordAuditContext,
  ) {
    const proof = parse(token);
    const { reset, user } = await this.readProof(proof);
    const replacement = await this.newHash(user.passwordHash, newPassword);
    const notice = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const userFilter = {
          _id: user._id,
          status: UserStatus.Active,
          passwordHash: user.passwordHash,
          emailNormalized: reset.emailNormalizedSnapshot,
          emailVerifiedAt: reset.emailVerifiedAtSnapshot,
        };
        const locked = await this.users.updateOne(
          userFilter,
          { $inc: { __v: 1 } },
          { session, timestamps: false },
        );
        if (!locked.matchedCount) throw invalidProof();
        const now = new Date();
        const consumed = await this.tokens.updateOne(
          {
            _id: reset._id,
            userId: user._id,
            ...proof,
            ...activeProof,
            expiresAt: { $gt: now },
          },
          { $set: { usedAt: now } },
          { session },
        );
        if (!consumed.matchedCount) throw invalidProof();
        await this.replace(
          userFilter,
          user._id,
          replacement,
          now,
          'PASSWORD_RESET',
          session,
        );
        const event = await this.audit.record(
          context,
          'PASSWORD_RESET_COMPLETED',
          'PASSWORD_RESET',
          'SUCCESS',
          user._id,
          session,
          now,
        );
        return { at: now, id: event!.toHexString() };
      },
    );
    this.deliver(
      {
        kind: 'PASSWORD_RESET_COMPLETED',
        email: reset.emailNormalizedSnapshot,
        at: notice.at,
      },
      notice.id,
      context,
      user._id,
    );
  }

  async change(
    auth: AuthenticatedContext,
    credential: string,
    input: { currentPassword: string; newPassword: string; code?: string },
    context: PasswordAuditContext,
  ) {
    const proof = parseOpaqueToken(credential);
    const user = await this.users
      .findById(auth.userId)
      .select('+passwordHash')
      .exec();
    if (
      !proof ||
      !user?.emailNormalized ||
      !user.emailVerifiedAt ||
      user.status !== UserStatus.Active ||
      !user.passwordHash
    )
      throw authenticationRequired();
    if (!(await verifyPassword(user.passwordHash, input.currentPassword)))
      throw invalidReauth();
    const factorFilter = { userId: auth.userId, status: 'ACTIVE' };
    const factor = await this.factors
      .findOne(factorFilter)
      .select('+ciphertext +iv +authTag')
      .exec();
    let step: number | null = null;
    if (factor || mandatory(auth.roles)) {
      if (
        !factor ||
        !input.code ||
        (factor.blockedUntil && factor.blockedUntil > new Date())
      )
        throw invalidReauth();
      const secret = decryptTotpSecret(
        factor,
        factor._id.toHexString(),
        this.config.getOrThrow<TotpKeyring>('AUTH_TOTP_KEYRING'),
      );
      step = await matchTotpStep(secret, input.code, new Date());
      if (
        step !== null &&
        factor.lastAcceptedStep != null &&
        step <= factor.lastAcceptedStep
      )
        throw invalidReauth();
    }
    const replacement =
      factor && step === null
        ? null
        : await this.newHash(user.passwordHash, input.newPassword);
    const email = user.emailNormalized;
    const notice = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const business = await this.businesses.updateOne(
          { _id: auth.businessId, status: BusinessStatus.Active },
          { $inc: { __v: 1 } },
          { session, timestamps: false },
        );
        if (!business.matchedCount) throw authenticationRequired();
        const userFilter = {
          _id: auth.userId,
          status: UserStatus.Active,
          passwordHash: user.passwordHash,
          emailNormalized: email,
          emailVerifiedAt: user.emailVerifiedAt,
        };
        const locked = await this.users.updateOne(
          userFilter,
          { $inc: { __v: 1 } },
          { session, timestamps: false },
        );
        if (!locked.matchedCount) throw invalidReauth();
        const memberFilter = {
          _id: auth.membershipId,
          userId: auth.userId,
          businessId: auth.businessId,
          status: MembershipStatus.Active,
        };
        const member = await this.memberships
          .findOne(memberFilter)
          .session(session)
          .exec();
        const now = new Date();
        const sessionFilter = {
          _id: new Types.ObjectId(auth.session.id),
          userId: auth.userId,
          businessId: auth.businessId,
          membershipId: auth.membershipId,
          ...proof,
          revokedAt: null,
          idleExpiresAt: { $gt: now },
          absoluteExpiresAt: { $gt: now },
        };
        const live = await this.sessions
          .findOne(sessionFilter)
          .session(session)
          .exec();
        const historyId =
          member?.history.at(-1)?.eventId?.toHexString() ?? null;
        if (
          !member ||
          !live ||
          historyId !==
            (live.membershipHistoryEventId?.toHexString() ?? null) ||
          (!mandatory(member.roles) &&
            !member.roles.includes(MembershipRole.Receptionist)) ||
          (member.roles.includes(MembershipRole.Staff) &&
            !member.staffProfileId) ||
          ((mandatory(member.roles) || factor) &&
            !live.authenticationMethods.includes('TOTP'))
        )
          throw authenticationRequired();
        await this.memberships.updateOne(
          memberFilter,
          { $inc: { __v: 1 } },
          { session, timestamps: false },
        );
        if (factor && step === null) {
          const checked = await this.sessions.updateOne(
            sessionFilter,
            { $inc: { __v: 1 } },
            { session, timestamps: false },
          );
          if (!checked.matchedCount) throw authenticationRequired();
          await recordFactorFailure(this.connection, factor._id, now, session);
          await this.audit.record(
            context,
            'TOTP_FAILED',
            'PASSWORD_CHANGE_FAILED',
            'FAILURE',
            auth.userId,
            session,
            now,
          );
          return null;
        }
        if (factor && step !== null) {
          const currentStep = Math.floor(Date.now() / 30_000);
          if (step < currentStep - 1 || step > currentStep)
            throw invalidReauth();
          const claimed = await this.factors.updateOne(
            {
              ...factorFilter,
              _id: factor._id,
              $and: [
                {
                  $or: [
                    { lastAcceptedStep: null },
                    { lastAcceptedStep: { $lt: step } },
                  ],
                },
                {
                  $or: [
                    { blockedUntil: null },
                    { blockedUntil: { $lte: new Date() } },
                  ],
                },
              ],
            },
            { $set: { ...totpFailureReset, lastAcceptedStep: step } },
            { session },
          );
          if (!claimed.matchedCount) throw invalidReauth();
        } else if (
          mandatory(member.roles) ||
          (await this.factors.exists(factorFilter).session(session))
        ) {
          throw invalidReauth();
        }
        const current = await this.sessions.updateOne(
          {
            ...sessionFilter,
            idleExpiresAt: { $gt: new Date() },
            absoluteExpiresAt: { $gt: new Date() },
          },
          {
            $set: { revokedAt: now, revocationReasonCode: 'PASSWORD_CHANGED' },
          },
          { session },
        );
        if (!current.matchedCount) throw authenticationRequired();
        await this.replace(
          userFilter,
          auth.userId,
          replacement!,
          now,
          'PASSWORD_CHANGED',
          session,
        );
        const event = await this.audit.record(
          context,
          'PASSWORD_CHANGED',
          'PASSWORD_CHANGED',
          'SUCCESS',
          auth.userId,
          session,
          now,
        );
        return { at: now, id: event!.toHexString() };
      },
    );
    if (!notice) throw invalidReauth();
    this.deliver(
      { kind: 'PASSWORD_CHANGED', email, at: notice.at },
      notice.id,
      context,
      auth.userId,
    );
  }

  private async readProof(proof: Proof) {
    const reset = await this.tokens
      .findOne({ selector: proof.selector })
      .select('+verifierHash')
      .exec();
    if (
      !reset ||
      !equalDigest(reset.verifierHash, proof.verifierHash) ||
      reset.usedAt ||
      reset.revokedAt ||
      reset.expiresAt <= new Date() ||
      !reset.emailNormalizedSnapshot ||
      !reset.emailVerifiedAtSnapshot
    )
      throw invalidProof();
    const user = await this.users
      .findById(reset.userId)
      .select('+passwordHash')
      .exec();
    if (
      !user?.passwordHash ||
      user.status !== UserStatus.Active ||
      user.emailNormalized !== reset.emailNormalizedSnapshot ||
      user.emailVerifiedAt?.getTime() !==
        reset.emailVerifiedAtSnapshot.getTime()
    )
      throw invalidProof();
    return { reset, user: { _id: user._id, passwordHash: user.passwordHash } };
  }

  private async newHash(previous: string, password: string) {
    validateInitialPassword(password);
    if (await verifyPassword(previous, password))
      throw authError(
        422,
        'PASSWORD_POLICY_FAILED',
        'Choose a password different from your current password.',
      );
    return hashPassword(password);
  }

  private async replace(
    filter: QueryFilter<User>,
    userId: Types.ObjectId,
    passwordHash: string,
    now: Date,
    reason: 'PASSWORD_RESET' | 'PASSWORD_CHANGED',
    session: ClientSession,
  ) {
    const updated = await this.users.updateOne(
      filter,
      { $set: { passwordHash } },
      { session, runValidators: true },
    );
    if (!updated.matchedCount)
      throw reason === 'PASSWORD_RESET' ? invalidProof() : invalidReauth();
    await this.tokens.updateMany(
      { userId, ...activeProof },
      { $set: { revokedAt: now } },
      { session },
    );
    await this.sessions.updateMany(
      { userId, revokedAt: null },
      { $set: { revokedAt: now, revocationReasonCode: reason } },
      { session },
    );
    await this.challenges.updateMany(
      {
        userId,
        type: { $in: ['SECOND_FACTOR', 'TOTP_ENROLMENT', 'TOTP_REPLACEMENT'] },
        consumedAt: null,
        revokedAt: null,
      },
      { $set: { revokedAt: now } },
      { session },
    );
  }

  private deliver(
    message: AuthMailMessage,
    identifier: string,
    context: PasswordAuditContext,
    userId: Types.ObjectId,
    live?: () => Promise<boolean>,
  ) {
    const key = createHmac(
      'sha256',
      this.config.getOrThrow<Buffer>('AUTH_AUDIT_HMAC_KEY'),
    )
      .update(message.kind)
      .update('\0')
      .update(identifier)
      .digest('hex');
    setImmediate(() => {
      void this.send(message, key, context, userId, live);
    });
  }

  private async send(
    message: AuthMailMessage,
    key: string,
    context: PasswordAuditContext,
    userId: Types.ObjectId,
    live?: () => Promise<boolean>,
  ) {
    let outcome: 'SUCCESS' | 'FAILURE' = 'FAILURE';
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (live && !(await live())) break;
        try {
          await this.mail.send(message, key);
          outcome = 'SUCCESS';
          break;
        } catch (error) {
          if (
            !(error instanceof AuthMailTransportError) ||
            !error.retryable ||
            attempt === 1
          )
            break;
          await delay(1_000);
        }
      }
    } catch {
      // Delivery and its revalidation never change the committed result.
    }
    await this.audit.record(
      context,
      outcome === 'SUCCESS'
        ? 'AUTH_MAIL_DELIVERY_SUCCEEDED'
        : 'AUTH_MAIL_DELIVERY_FAILED',
      message.kind,
      outcome,
      userId,
    );
  }
}
