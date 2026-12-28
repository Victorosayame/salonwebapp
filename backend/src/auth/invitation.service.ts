import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import {
  mongo,
  Types,
  type ClientSession,
  type Connection,
  type InferSchemaType,
  type Model,
} from 'mongoose';

import { Business } from '../businesses/business.schema';
import {
  BusinessStatus,
  MembershipRole as Role,
  MembershipStatus as Status,
  UserStatus,
} from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import { Membership } from '../memberships/membership.schema';
import { User } from '../users/user.schema';
import { lockPendingProfile } from '../staff/staff-profile.schema';
import {
  createOpaqueToken,
  equalDigest,
  parseOpaqueCredential,
  verifyPassword,
} from './auth.crypto';
import { authError, invalidCredentials } from './auth.errors';
import type { AuthChallengeSchema } from './auth.schemas';
import type { AuthenticatedContext } from './auth.types';
import {
  EmailVerificationService,
  invalidProof,
  type Invitation,
  type VerificationToken,
} from './email-verification.service';
import { hashInitialPassword } from './initial-password-policy';

const rolesAllowed = [Role.Manager, Role.Receptionist, Role.Staff];
const notFound = () =>
  authError(404, 'INVITATION_NOT_FOUND', 'Invitation not found.');
const notPending = () =>
  authError(409, 'INVITATION_NOT_PENDING', 'Invitation is not pending.');
const conflict = () =>
  authError(
    409,
    'MEMBERSHIP_ALREADY_EXISTS',
    'A membership or onboarding attempt already exists.',
  );
const forbidden = () =>
  authError(
    403,
    'INVITATION_FORBIDDEN',
    'Invitation management is restricted.',
  );
const invalidCursor = () =>
  authError(400, 'INVALID_CURSOR', 'Invalid invitation cursor.');
type Challenge = InferSchemaType<typeof AuthChallengeSchema>;
type InviteRow = Invitation & { _id: Types.ObjectId; createdAt: Date };
type InviteDetails = {
  email: string;
  displayName: string;
  roles: Role[];
  staffProfileId?: string;
};

@Injectable()
export class InvitationService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Business.name) private readonly businesses: Model<Business>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(Membership.name)
    private readonly memberships: Model<Membership>,
    @InjectModel('AuthInvitation')
    private readonly invitations: Model<Invitation>,
    @InjectModel('EmailVerificationToken')
    private readonly tokens: Model<VerificationToken>,
    @InjectModel('AuthChallenge') private readonly challenges: Model<Challenge>,
    private readonly emailProof: EmailVerificationService,
  ) {}

  async create(
    actor: AuthenticatedContext,
    details: InviteDetails,
    requestId: string,
  ) {
    const result = await this.write(async (session) => {
      await this.assertActor(actor, details.roles, session);
      const isStaff = details.roles.includes(Role.Staff);
      if (isStaff !== Boolean(details.staffProfileId))
        throw authError(
          400,
          'INVALID_AUTH_INPUT',
          'STAFF invitations require a staff profile.',
        );
      const staffProfileId = details.staffProfileId
        ? new Types.ObjectId(details.staffProfileId)
        : null;
      let user = await this.users
        .findOne({ emailNormalized: details.email })
        .session(session)
        .exec();
      if (!user)
        [user] = await this.users.create(
          [
            {
              emailNormalized: details.email,
              displayName: details.displayName,
              status: UserStatus.Active,
            },
          ],
          { session },
        );
      if (user.status !== UserStatus.Active) throw conflict();
      await this.users.updateOne(
        { _id: user._id },
        { $inc: { __v: 1 } },
        { session, timestamps: false },
      );
      const scope = { businessId: actor.businessId, userId: user._id };
      if (
        staffProfileId &&
        !(await lockPendingProfile(
          this.connection,
          actor.businessId,
          staffProfileId,
          session,
        ))
      )
        throw authError(
          404,
          'STAFF_PROFILE_NOT_FOUND',
          'Pending staff profile not found.',
        );
      let membership = await this.memberships
        .findOne(scope)
        .session(session)
        .exec();
      if (!membership)
        [membership] = await this.memberships.create(
          [
            {
              ...scope,
              roles: details.roles,
              status: Status.Invited,
              invitedByUserId: actor.userId,
              staffProfileId,
            },
          ],
          { session },
        );
      if (
        membership.status !== Status.Invited ||
        !sameRoles(membership.roles, details.roles) ||
        (staffProfileId
          ? !membership.staffProfileId?.equals(staffProfileId)
          : Boolean(membership.staffProfileId))
      )
        throw conflict();
      const old = await this.invitations
        .findOne({
          ...scope,
          membershipId: membership._id,
          $or: [
            { status: 'PENDING' },
            {
              status: 'ACCEPTED',
              onboardingCompletedAt: null,
              revokedAt: null,
            },
          ],
        })
        .sort({ status: -1, expiresAt: -1 })
        .session(session)
        .exec();
      if (old) {
        if (old.expiresAt > new Date()) throw conflict();
        await this.retire(old, actor.userId, session);
      }
      const invitation = await this.issue(
        actor,
        membership._id,
        user._id,
        details,
        session,
      );
      await this.emailProof.audit(
        old ? 'INVITATION_REISSUED' : 'INVITATION_CREATED',
        requestId,
        invitation.row,
        session,
      );
      return invitation;
    });
    this.emailProof.deliver(result.message, requestId);
    return project(result.row);
  }

  async list(actor: AuthenticatedContext, limit: number, cursor?: string) {
    const allowed = await this.assertActor(actor);
    const before = cursor ? decodeCursor(cursor) : undefined;
    const rows = await this.invitations
      .find({
        businessId: actor.businessId,
        rolesSnapshot: { $not: { $elemMatch: { $nin: allowed } } },
        ...(before
          ? {
              $or: [
                { createdAt: { $lt: before.date } },
                { createdAt: before.date, _id: { $lt: before.id } },
              ],
            }
          : {}),
      })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .exec();
    const last = rows[limit - 1];
    return {
      items: rows.slice(0, limit).map(project),
      nextCursor:
        rows.length > limit
          ? Buffer.from(
              `${last.createdAt.toISOString()}|${last._id.toHexString()}`,
            ).toString('base64url')
          : null,
    };
  }

  async resend(
    actor: AuthenticatedContext,
    id: Types.ObjectId,
    requestId: string,
  ) {
    const result = await this.write(async (session) => {
      const old = await this.pending(actor, id, session);
      const member = await this.memberships
        .findOne({
          _id: old.membershipId,
          businessId: actor.businessId,
          userId: old.userId,
          status: Status.Invited,
        })
        .session(session)
        .exec();
      const user = await this.users
        .findOne({
          _id: old.userId,
          status: UserStatus.Active,
          emailNormalized: old.emailNormalizedSnapshot,
        })
        .session(session)
        .exec();
      if (!member || !user || !sameRoles(member.roles, old.rolesSnapshot))
        throw notPending();
      if (
        member.roles.includes(Role.Staff) &&
        (!member.staffProfileId ||
          !(await lockPendingProfile(
            this.connection,
            actor.businessId,
            member.staffProfileId,
            session,
          )))
      )
        throw notPending();
      await this.retire(old, actor.userId, session);
      const invitation = await this.issue(
        actor,
        member._id,
        user._id,
        {
          email: old.emailNormalizedSnapshot,
          displayName: old.displayNameSnapshot,
          roles: member.roles,
        },
        session,
      );
      await this.emailProof.audit(
        'INVITATION_REISSUED',
        requestId,
        invitation.row,
        session,
      );
      return invitation;
    });
    this.emailProof.deliver(result.message, requestId);
    return project(result.row);
  }

  async revoke(
    actor: AuthenticatedContext,
    id: Types.ObjectId,
    requestId: string,
  ): Promise<void> {
    await this.write(async (session) => {
      const invitation = await this.pending(actor, id, session);
      await this.retire(invitation, actor.userId, session);
      await this.emailProof.audit(
        'INVITATION_REVOKED',
        requestId,
        invitation,
        session,
      );
    });
  }

  async subject(token: string): Promise<string | undefined> {
    const parsed = parseOpaqueCredential(token);
    if (!parsed) return undefined;
    const business = await this.emailProof.findDefaultBusiness();
    if (!business) return undefined;
    const row = await this.invitations
      .findOne({ businessId: business._id, selector: parsed.selector })
      .select('+verifierHash')
      .exec();
    return row && equalDigest(row.verifierHash, parsed.verifierHash)
      ? row._id.toHexString()
      : undefined;
  }

  async accept(
    token: string,
    challengeToken: string,
    displayName: string,
    password: string,
    requestId: string,
  ) {
    const parsed = parseOpaqueCredential(token);
    const preAuth = parseOpaqueCredential(challengeToken);
    const business = await this.emailProof.findDefaultBusiness();
    if (!parsed || !preAuth || !business) throw invalidProof();
    await this.assertPreAuth(preAuth);
    const old = await this.invitations
      .findOne({
        businessId: business._id,
        selector: parsed.selector,
      })
      .select('+verifierHash')
      .exec();
    if (
      !old ||
      !equalDigest(old.verifierHash, parsed.verifierHash) ||
      old.expiresAt <= new Date() ||
      old.revokedAt
    )
      throw invalidProof();
    if (old.status !== 'PENDING') throw notPending();
    const user = await this.users
      .findOne({
        _id: old.userId,
        emailNormalized: old.emailNormalizedSnapshot,
        status: UserStatus.Active,
      })
      .select('+passwordHash')
      .exec();
    if (!user) throw invalidProof();
    const previous = user.passwordHash;
    const passwordHash = previous ?? (await hashInitialPassword(password));
    if (previous && !(await verifyPassword(previous, password)))
      throw invalidCredentials();
    const issued = await this.write(async (session) => {
      const now = new Date();
      await this.assertPreAuth(preAuth, session);
      const currentBusiness =
        await this.emailProof.findDefaultBusiness(session);
      if (!currentBusiness?._id.equals(business._id)) throw invalidProof();
      const scope = {
        businessId: business._id,
        membershipId: old.membershipId,
        userId: user._id,
      };
      const member = await this.memberships
        .findOne({
          _id: old.membershipId,
          businessId: business._id,
          userId: user._id,
          status: Status.Invited,
        })
        .session(session)
        .exec();
      if (!member || !sameRoles(member.roles, old.rolesSnapshot))
        throw invalidProof();
      const changed = await this.invitations.updateOne(
        {
          _id: old._id,
          ...scope,
          selector: parsed.selector,
          verifierHash: parsed.verifierHash,
          emailNormalizedSnapshot: user.emailNormalized,
          expiresAt: { $gt: now },
          status: 'PENDING',
          revokedAt: null,
        },
        { $set: { status: 'ACCEPTED', acceptedAt: now } },
        { session },
      );
      if (!changed.modifiedCount) throw notPending();
      const identity = await this.users.updateOne(
        {
          _id: user._id,
          emailNormalized: old.emailNormalizedSnapshot,
          status: UserStatus.Active,
          passwordHash: previous ?? null,
        },
        { $set: { displayName, ...(previous ? {} : { passwordHash }) } },
        { session, runValidators: true },
      );
      if (!identity.matchedCount) throw invalidProof();
      const message = await this.emailProof.issue(
        scope,
        old.emailNormalizedSnapshot,
        old,
        session,
      );
      await this.emailProof.audit(
        'INVITATION_ACCEPTED',
        requestId,
        scope,
        session,
      );
      return message;
    });
    this.emailProof.deliver(issued, requestId);
    return { next: 'VERIFY_EMAIL' };
  }

  private async assertPreAuth(
    credential: NonNullable<ReturnType<typeof parseOpaqueCredential>>,
    session?: ClientSession,
  ) {
    const row = await this.challenges
      .findOne({
        selector: credential.selector,
        type: 'PRE_AUTH',
        expiresAt: { $gt: new Date() },
        revokedAt: null,
        consumedAt: null,
      })
      .select('+verifierHash')
      .session(session ?? null)
      .exec();
    if (!row || !equalDigest(row.verifierHash, credential.verifierHash))
      throw invalidProof();
  }

  private async assertActor(
    actor: AuthenticatedContext,
    target?: readonly string[],
    session?: ClientSession,
  ) {
    const business = await this.businesses
      .exists({ _id: actor.businessId, status: BusinessStatus.Active })
      .session(session ?? null);
    const user = await this.users
      .exists({
        _id: actor.userId,
        status: UserStatus.Active,
        emailVerifiedAt: { $type: 'date' },
      })
      .session(session ?? null);
    const member = await this.memberships
      .findOne({
        _id: actor.membershipId,
        businessId: actor.businessId,
        userId: actor.userId,
        status: Status.Active,
      })
      .session(session ?? null)
      .exec();
    if (!business || !user || !member) throw forbidden();
    const allowed = member.roles.includes(Role.Owner)
      ? rolesAllowed
      : member.roles.includes(Role.Manager)
        ? [Role.Receptionist, Role.Staff]
        : [];
    if (!allowed.length) throw forbidden();
    if (
      target &&
      (!target.length ||
        target.some((role) => !rolesAllowed.includes(role as Role)))
    )
      throw authError(
        422,
        'INVITATION_ROLE_NOT_ALLOWED',
        'The invitation roles are not allowed.',
      );
    if (target?.some((role) => !allowed.includes(role as Role)))
      throw forbidden();
    if (session) {
      await this.users.updateOne(
        { _id: actor.userId },
        { $inc: { __v: 1 } },
        { session, timestamps: false },
      );
      await this.memberships.updateOne(
        { _id: member._id, businessId: actor.businessId },
        { $inc: { __v: 1 } },
        { session, timestamps: false },
      );
    }
    return allowed;
  }

  private async pending(
    actor: AuthenticatedContext,
    id: Types.ObjectId,
    session: ClientSession,
  ) {
    const row = await this.invitations
      .findOne({ _id: id, businessId: actor.businessId })
      .session(session)
      .exec();
    if (!row) throw notFound();
    await this.assertActor(actor, row.rolesSnapshot, session);
    if (row.status !== 'PENDING') throw notPending();
    return row;
  }

  private async retire(
    row: InviteRow,
    actor: Types.ObjectId,
    session: ClientSession,
  ) {
    const now = new Date();
    const changed = await this.invitations.updateOne(
      {
        _id: row._id,
        businessId: row.businessId,
        status: row.status,
        revokedAt: null,
      },
      { $set: { status: 'REVOKED', revokedAt: now, revokedByUserId: actor } },
      { session },
    );
    if (!changed.modifiedCount) throw notPending();
    await this.tokens.updateMany(
      {
        businessId: row.businessId,
        invitationId: row._id,
        usedAt: null,
        revokedAt: null,
      },
      { $set: { revokedAt: now } },
      { session },
    );
    await this.challenges.updateMany(
      {
        businessId: row.businessId,
        userId: row.userId,
        onboardingInvitationId: row._id,
        consumedAt: null,
        revokedAt: null,
      },
      { $set: { revokedAt: now } },
      { session },
    );
  }

  private async issue(
    actor: AuthenticatedContext,
    membershipId: Types.ObjectId,
    userId: Types.ObjectId,
    details: InviteDetails,
    session: ClientSession,
  ) {
    // MongoDB may already have removed the old invitation through its TTL index.
    await this.challenges.updateMany(
      {
        businessId: actor.businessId,
        userId,
        membershipId,
        onboardingInvitationId: { $ne: null },
        consumedAt: null,
        revokedAt: null,
      },
      { $set: { revokedAt: new Date() } },
      { session },
    );
    const token = createOpaqueToken();
    const [row] = await this.invitations.create(
      [
        {
          businessId: actor.businessId,
          invitedByUserId: actor.userId,
          userId,
          membershipId,
          emailNormalizedSnapshot: details.email,
          displayNameSnapshot: details.displayName,
          rolesSnapshot: details.roles as Invitation['rolesSnapshot'],
          selector: token.selector,
          verifierHash: token.verifierHash,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 7 * 86_400_000),
        },
      ],
      { session },
    );
    return {
      row,
      message: {
        email: details.email,
        token: token.token,
        kind: 'INVITATION' as const,
      },
    };
  }

  private async write<T>(operation: (session: ClientSession) => Promise<T>) {
    try {
      return await runTransactionWithRetry(this.connection, operation);
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000)
        throw conflict();
      throw error;
    }
  }
}

export function sameRoles(left: readonly string[], right: readonly string[]) {
  return (
    left.length === right.length && left.every((role) => right.includes(role))
  );
}

function project(row: InviteRow) {
  return {
    id: row._id.toHexString(),
    membershipId: row.membershipId.toHexString(),
    email: row.emailNormalizedSnapshot,
    displayName: row.displayNameSnapshot,
    roles: row.rolesSnapshot,
    status:
      row.status === 'PENDING' && row.expiresAt <= new Date()
        ? 'EXPIRED'
        : row.status,
    expiresAt: row.expiresAt.toISOString(),
  };
}

function decodeCursor(cursor: string) {
  if (!/^[\w-]{1,100}$/.test(cursor)) throw invalidCursor();
  const bytes = Buffer.from(cursor, 'base64url');
  if (bytes.toString('base64url') !== cursor) throw invalidCursor();
  const [value, id, extra] = bytes.toString().split('|');
  const date = new Date(value);
  if (
    extra !== undefined ||
    !/^[a-f0-9]{24}$/.test(id ?? '') ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString() !== value
  )
    throw invalidCursor();
  return { date, id: new Types.ObjectId(id) };
}
