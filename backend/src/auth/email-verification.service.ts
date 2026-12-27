import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { authAuditExpiry, DAY_MS } from './audit-retention';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type {
  ClientSession,
  Connection,
  InferSchemaType,
  Model,
  Types,
} from 'mongoose';

import { Business } from '../businesses/business.schema';
import {
  BusinessStatus,
  MembershipRole,
  MembershipStatus,
  UserStatus,
} from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import { Membership } from '../memberships/membership.schema';
import { User } from '../users/user.schema';
import {
  createOpaqueToken,
  equalDigest,
  parseOpaqueCredential,
} from './auth.crypto';
import { authError } from './auth.errors';
import type {
  AuthInvitationSchema,
  AuthSecurityEventSchema,
  EmailVerificationTokenSchema,
} from './auth.schemas';
import { OnboardingMail, type OnboardingMessage } from './onboarding-mail';

export type Invitation = InferSchemaType<typeof AuthInvitationSchema>;
export type VerificationToken = InferSchemaType<
  typeof EmailVerificationTokenSchema
>;
type SecurityEvent = InferSchemaType<typeof AuthSecurityEventSchema>;

export const invalidProof = () =>
  authError(
    400,
    'INVALID_OR_EXPIRED_TOKEN',
    'The token is invalid or has expired.',
  );

@Injectable()
export class EmailVerificationService {
  constructor(
    @InjectConnection() protected readonly connection: Connection,
    @InjectModel(Business.name) protected readonly businesses: Model<Business>,
    @InjectModel(User.name) protected readonly users: Model<User>,
    @InjectModel(Membership.name)
    protected readonly memberships: Model<Membership>,
    @InjectModel('AuthInvitation')
    protected readonly invitations: Model<Invitation>,
    @InjectModel('EmailVerificationToken')
    protected readonly tokens: Model<VerificationToken>,
    @InjectModel('AuthSecurityEvent')
    private readonly events: Model<SecurityEvent>,
    private readonly mail: OnboardingMail,
    private readonly config: ConfigService,
  ) {}

  findDefaultBusiness(session?: ClientSession) {
    return this.businesses
      .findOne({
        slug: this.config.getOrThrow<string>('DEFAULT_BUSINESS_SLUG'),
        status: BusinessStatus.Active,
      })
      .session(session ?? null)
      .exec();
  }

  async issue(
    scope: {
      businessId: Types.ObjectId;
      userId: Types.ObjectId;
      membershipId: Types.ObjectId;
    },
    email: string,
    invitation: { _id: Types.ObjectId; expiresAt: Date } | null,
    session: ClientSession,
  ) {
    const issued = createOpaqueToken();
    const purpose = invitation ? 'INVITATION_ACCEPTANCE' : 'OWNER_BOOTSTRAP';
    const slot = {
      ...scope,
      purpose,
      invitationId: invitation?._id ?? null,
      usedAt: null,
      revokedAt: null,
    };
    const values = {
      selector: issued.selector,
      verifierHash: issued.verifierHash,
      emailNormalizedSnapshot: email,
      expiresAt: new Date(
        Math.min(
          Date.now() + DAY_MS,
          invitation?.expiresAt.getTime() ?? Infinity,
        ),
      ),
    };
    const replaced = await this.tokens.updateOne(
      slot,
      { $set: values },
      { session, runValidators: true },
    );
    if (!replaced.matchedCount)
      await this.tokens.create([{ ...slot, ...values }], { session });
    return { email, token: issued.token, kind: 'VERIFICATION' as const };
  }

  async resend(email: string, requestId: string): Promise<void> {
    const issued = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const business = await this.findDefaultBusiness(session);
        const user = await this.users
          .findOne({ emailNormalized: email, status: UserStatus.Active })
          .select('+passwordHash')
          .session(session)
          .exec();
        if (!business || !user?.passwordHash) return null;
        const membership = await this.memberships
          .findOne({ businessId: business._id, userId: user._id })
          .session(session)
          .exec();
        if (!membership) return null;
        const scope = {
          businessId: business._id,
          userId: user._id,
          membershipId: membership._id,
        };
        const invitation =
          membership.status === MembershipStatus.Invited
            ? await this.invitations
                .findOne({
                  ...scope,
                  status: 'ACCEPTED',
                  revokedAt: null,
                  emailNormalizedSnapshot: email,
                  emailVerifiedAt: null,
                  onboardingCompletedAt: null,
                  expiresAt: { $gt: new Date() },
                })
                .session(session)
                .exec()
            : null;
        if (
          !invitation &&
          !(
            membership.status === MembershipStatus.Active &&
            membership.roles.includes(MembershipRole.Owner) &&
            !user.emailVerifiedAt
          )
        )
          return null;
        await this.users.updateOne(
          { _id: user._id },
          { $inc: { __v: 1 } },
          { session, timestamps: false },
        );
        const message = await this.issue(scope, email, invitation, session);
        await this.audit(
          'EMAIL_VERIFICATION_ISSUED',
          requestId,
          scope,
          session,
        );
        return message;
      },
    );
    if (issued) this.deliver(issued, requestId);
  }

  async confirm(token: string, requestId: string): Promise<void> {
    const credential = parseOpaqueCredential(token);
    if (!credential) throw invalidProof();
    await runTransactionWithRetry(this.connection, async (session) => {
      const now = new Date();
      const business = await this.findDefaultBusiness(session);
      if (!business) throw invalidProof();
      const proof = await this.tokens
        .findOne({
          businessId: business._id,
          selector: credential.selector,
          usedAt: null,
          revokedAt: null,
          expiresAt: { $gt: now },
        })
        .select('+verifierHash')
        .session(session)
        .exec();
      if (!proof || !equalDigest(proof.verifierHash, credential.verifierHash))
        throw invalidProof();
      const user = await this.users
        .findOne({
          _id: proof.userId,
          emailNormalized: proof.emailNormalizedSnapshot,
          status: UserStatus.Active,
        })
        .select('+passwordHash')
        .session(session)
        .exec();
      const member = await this.memberships
        .findOne({
          _id: proof.membershipId,
          userId: proof.userId,
          businessId: business._id,
        })
        .session(session)
        .exec();
      if (!user?.passwordHash || !member) throw invalidProof();
      if (proof.purpose === 'OWNER_BOOTSTRAP' && !proof.invitationId) {
        if (
          member.status !== MembershipStatus.Active ||
          !member.roles.includes(MembershipRole.Owner) ||
          user.emailVerifiedAt
        )
          throw invalidProof();
        // Fence concurrent owner status changes before recording proof.
        await this.memberships.updateOne(
          { _id: member._id, businessId: business._id },
          { $inc: { __v: 1 } },
          { session, timestamps: false },
        );
      } else if (
        proof.purpose === 'INVITATION_ACCEPTANCE' &&
        proof.invitationId &&
        member.status === MembershipStatus.Invited
      ) {
        const verified = await this.invitations.updateOne(
          {
            _id: proof.invitationId,
            businessId: business._id,
            membershipId: member._id,
            userId: user._id,
            emailNormalizedSnapshot: proof.emailNormalizedSnapshot,
            status: 'ACCEPTED',
            revokedAt: null,
            expiresAt: { $gt: now },
            emailVerifiedAt: null,
            onboardingCompletedAt: null,
            rolesSnapshot: { $all: member.roles, $size: member.roles.length },
          },
          { $set: { emailVerifiedAt: now } },
          { session },
        );
        if (!verified.modifiedCount) throw invalidProof();
      } else throw invalidProof();
      const used = await this.tokens.updateOne(
        {
          _id: proof._id,
          selector: credential.selector,
          usedAt: null,
          revokedAt: null,
          expiresAt: { $gt: now },
        },
        { $set: { usedAt: now } },
        { session },
      );
      if (!used.modifiedCount) throw invalidProof();
      await this.users.updateOne(
        {
          _id: user._id,
          emailNormalized: proof.emailNormalizedSnapshot,
          status: UserStatus.Active,
        },
        { $set: { emailVerifiedAt: user.emailVerifiedAt ?? now } },
        { session },
      );
      await this.audit(
        'EMAIL_VERIFICATION_CONFIRMED',
        requestId,
        {
          businessId: business._id,
          membershipId: member._id,
          userId: user._id,
        },
        session,
      );
    });
  }

  async audit(
    eventType: string,
    requestId: string,
    scope: {
      businessId: Types.ObjectId;
      membershipId: Types.ObjectId;
      userId: Types.ObjectId;
    },
    session: ClientSession,
  ): Promise<void> {
    const now = new Date();
    await this.events.insertMany(
      [
        {
          eventType,
          reasonCode: eventType,
          outcome: 'SUCCESS',
          severity: 'INFO',
          requestId,
          businessId: scope.businessId,
          membershipId: scope.membershipId,
          targetUserId: scope.userId,
          occurredAt: now,
          expiresAt: authAuditExpiry(
            now,
            this.config.get<number>('AUTH_AUDIT_RETENTION_DAYS'),
          ),
        },
      ],
      { session },
    );
  }

  deliver(
    message: Omit<OnboardingMessage, 'link'> & { token: string },
    requestId: string,
  ): void {
    // Defer delivery so public resend timing does not depend on the transport.
    setImmediate(() => void this.deliverAfterCommit(message, requestId));
  }

  async auditRequestFailure(requestId: string, denied: boolean): Promise<void> {
    const now = new Date();
    await this.events
      .create({
        eventType: 'ONBOARDING_REQUEST_FAILED',
        reasonCode: denied
          ? 'ONBOARDING_AUTHORIZATION_DENIED'
          : 'ONBOARDING_REQUEST_REJECTED',
        outcome: denied ? 'DENIED' : 'FAILURE',
        severity: 'WARN',
        requestId,
        occurredAt: now,
        expiresAt: authAuditExpiry(
          now,
          this.config.get<number>('AUTH_AUDIT_RETENTION_DAYS'),
        ),
      })
      .catch(() => undefined);
  }

  private async deliverAfterCommit(
    message: Omit<OnboardingMessage, 'link'> & { token: string },
    requestId: string,
  ) {
    let delivered = false;
    try {
      const url = new URL(
        this.config.get<string>('AUTH_PUBLIC_FRONTEND_URL') ??
          this.config.getOrThrow<string>('FRONTEND_ORIGIN'),
      );
      url.pathname =
        message.kind === 'INVITATION' ? '/invitations/accept' : '/verify-email';
      url.hash = new URLSearchParams({ token: message.token }).toString();
      await this.mail.send(
        {
          kind: message.kind,
          email: message.email,
          link: url.toString(),
        },
        `onboarding-${message.kind}-${requestId}`,
      );
      delivered = true;
    } catch {
      // The committed token remains valid and can be replaced by resend.
    }
    const now = new Date();
    await this.events
      .create({
        eventType: 'ONBOARDING_MAIL',
        reasonCode: message.kind,
        outcome: delivered ? 'SUCCESS' : 'FAILURE',
        severity: delivered ? 'INFO' : 'WARN',
        requestId,
        occurredAt: now,
        expiresAt: authAuditExpiry(
          now,
          this.config.get<number>('AUTH_AUDIT_RETENTION_DAYS'),
        ),
      })
      .catch(() => undefined);
  }
}
