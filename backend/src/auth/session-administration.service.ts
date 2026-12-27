import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import type { Request } from 'express';
import {
  Types,
  type ClientSession,
  type Connection,
  type InferSchemaType,
  type Model,
} from 'mongoose';
import { MembershipRole, MembershipStatus } from '../core/core.enums';
import { runTransactionWithRetry } from '../core/transaction';
import { MembershipRepository } from '../memberships/membership.repository';
import { UserRepository } from '../users/user.repository';
import {
  createOpaqueToken,
  decryptTotpSecret,
  deriveCsrfToken,
  matchTotpStep,
  parseOpaqueToken,
  verifyPassword,
  type TotpKeyring,
} from './auth.crypto';
import { authError, authenticationRequired } from './auth.errors';
import {
  fenceBusiness,
  fenceMembership,
  issueRecoverySet,
  recordFactorFailure,
  replayedFactor,
  revokeAuthState,
  totpFailureReset,
} from './auth-state';
import type {
  AuthChallengeSchema,
  AuthSessionSchema,
  TotpCredentialSchema,
  TotpRecoveryCodeSchema,
} from './auth.schemas';
import type { AuthenticatedContext } from './auth.types';
import { PasswordAudit } from './password-audit';
import { SecurityNotices } from './security-notices';

type Session = InferSchemaType<typeof AuthSessionSchema>;
const forbidden = () =>
  authError(403, 'FORBIDDEN', 'This operation is not permitted.');
const required = () =>
  authError(
    403,
    'REAUTHENTICATION_REQUIRED',
    'Sign in again to confirm this action.',
  );
const invalid = () =>
  authError(
    401,
    'REAUTHENTICATION_FAILED',
    'Could not verify your current credentials.',
  );
const missing = (membership = false) =>
  authError(
    404,
    membership ? 'MEMBERSHIP_NOT_FOUND' : 'SESSION_NOT_FOUND',
    'The requested resource was not found.',
  );
const invalidCursor = () =>
  authError(400, 'INVALID_CURSOR', 'Invalid session cursor.');
const requiredFactor = (roles: MembershipRole[]) =>
  roles.some(
    (role) =>
      role === MembershipRole.Owner ||
      role === MembershipRole.Manager ||
      role === MembershipRole.Staff,
  );
const liveDates = (now: Date) => ({
  revokedAt: null,
  idleExpiresAt: { $gt: now },
  absoluteExpiresAt: { $gt: now },
});
const effectiveExpiry = (
  row: Pick<Session, 'idleExpiresAt' | 'absoluteExpiresAt'>,
) => new Date(Math.min(+row.idleExpiresAt, +row.absoluteExpiresAt));

@Injectable()
export class SessionAdministrationService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel('AuthSession') private readonly sessions: Model<Session>,
    @InjectModel('TotpCredential')
    private readonly factors: Model<
      InferSchemaType<typeof TotpCredentialSchema>
    >,
    @InjectModel('TotpRecoveryCode')
    private readonly codes: Model<
      InferSchemaType<typeof TotpRecoveryCodeSchema>
    >,
    @InjectModel('AuthChallenge')
    private readonly challenges: Model<
      InferSchemaType<typeof AuthChallengeSchema>
    >,
    private readonly users: UserRepository,
    private readonly memberships: MembershipRepository,
    private readonly config: ConfigService,
    private readonly audit: PasswordAudit,
    private readonly notices: SecurityNotices,
  ) {}

  async list(
    auth: AuthenticatedContext,
    credential: string,
    limit: number,
    cursor?: string,
  ) {
    const source = await this.sessions
      .findOne(this.sessionFilter(auth, credential))
      .select('membershipHistoryEventId')
      .exec();
    if (!source) throw authenticationRequired();
    const boundary = cursor ? this.readCursor(auth, cursor) : null;
    const rows = await this.sessions
      .find({
        businessId: auth.businessId,
        userId: auth.userId,
        membershipId: auth.membershipId,
        membershipHistoryEventId: source.membershipHistoryEventId ?? null,
        ...liveDates(new Date()),
        ...(boundary
          ? {
              $or: [
                { createdAt: { $lt: boundary.at } },
                { createdAt: boundary.at, _id: { $lt: boundary.id } },
              ],
            }
          : {}),
      })
      .select('_id createdAt lastSeenAt idleExpiresAt absoluteExpiresAt')
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .exec();
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row._id.toHexString(),
        createdAt: row.createdAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
        expiresAt: effectiveExpiry(row).toISOString(),
      })),
      currentSessionId: auth.session.id,
      nextCursor:
        last && rows.length > limit
          ? this.writeCursor(auth, last.createdAt, last._id)
          : null,
    };
  }

  async reauthenticate(
    auth: AuthenticatedContext,
    credential: string,
    password: string,
    code: string | undefined,
    request: Request,
  ) {
    const observed = await this.users.findForAuthenticationById(auth.userId);
    if (
      !observed?.passwordHash ||
      !(await verifyPassword(observed.passwordHash, password))
    )
      throw invalid();
    const issued = createOpaqueToken();
    const evidence = this.audit.capture(request, auth);
    const result = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const { row, user, membership, factor } = await this.lockCurrent(
          auth,
          credential,
          session,
        );
        if (user.passwordHash !== observed.passwordHash) throw invalid();
        const now = new Date();
        let mfa = false;
        if (factor || requiredFactor(membership.roles)) {
          if (
            !factor ||
            !code ||
            (factor.blockedUntil && factor.blockedUntil > now)
          )
            throw invalid();
          const secret = decryptTotpSecret(
            factor,
            factor._id.toHexString(),
            this.config.getOrThrow<TotpKeyring>('AUTH_TOTP_KEYRING'),
          );
          const step = await matchTotpStep(secret, code, now);
          if (step === null) {
            await recordFactorFailure(
              this.connection,
              factor._id,
              now,
              session,
            );
            await this.audit.record(
              evidence,
              'TOTP_FAILED',
              'REAUTHENTICATION_FAILED',
              'FAILURE',
              auth.userId,
              session,
              now,
            );
            return null;
          }
          if (
            factor.lastAcceptedStep != null &&
            step <= factor.lastAcceptedStep
          )
            throw replayedFactor();
          const currentStep = Math.floor(Date.now() / 30_000);
          if (step < currentStep - 1 || step > currentStep) throw invalid();
          await this.factors.updateOne(
            { _id: factor._id, status: 'ACTIVE' },
            { $set: { ...totpFailureReset, lastAcceptedStep: step } },
            { session },
          );
          mfa = true;
        }
        const at = new Date();
        const id = new Types.ObjectId();
        const changed = await this.sessions.updateOne(
          this.sessionFilter(auth, credential, at),
          {
            $set: {
              revokedAt: at,
              revocationReasonCode: 'REAUTHENTICATED',
              replacedBySessionId: id,
            },
          },
          { session },
        );
        if (!changed.modifiedCount) throw authenticationRequired();
        const idleExpiresAt = new Date(
          Math.min(
            +row.absoluteExpiresAt,
            +at +
              60_000 *
                this.config.getOrThrow<number>('AUTH_SESSION_IDLE_MINUTES'),
          ),
        );
        await this.sessions.create(
          [
            {
              _id: id,
              selector: issued.selector,
              verifierHash: issued.verifierHash,
              userId: auth.userId,
              businessId: auth.businessId,
              membershipId: auth.membershipId,
              membershipHistoryEventId: row.membershipHistoryEventId,
              authenticationMethods: mfa ? ['PASSWORD', 'TOTP'] : ['PASSWORD'],
              reauthenticatedAt: at,
              mfaVerifiedAt: mfa ? at : null,
              absoluteExpiresAt: row.absoluteExpiresAt,
              idleExpiresAt,
              lastSeenAt: at,
              schemaVersion: 1,
            },
          ],
          { session },
        );
        await this.audit.record(
          evidence,
          'SESSION_ROTATED',
          'REAUTHENTICATED',
          'SUCCESS',
          auth.userId,
          session,
          at,
        );
        return {
          at,
          expiresAt: row.absoluteExpiresAt,
          validUntil: new Date(Math.min(+at + 600_000, +idleExpiresAt)),
        };
      },
    );
    if (!result) throw invalid();
    return {
      ...result,
      token: issued.token,
      csrfToken: deriveCsrfToken(
        'session',
        issued.token,
        this.config.getOrThrow<Buffer>('AUTH_CSRF_HMAC_KEY'),
      ),
    };
  }

  async regenerate(
    auth: AuthenticatedContext,
    credential: string,
    request: Request,
  ) {
    const active = await this.factors.exists({
      userId: auth.userId,
      status: 'ACTIVE',
    });
    const row = await this.sessions
      .findOne(this.sessionFilter(auth, credential))
      .exec();
    if (!active || !row) throw required();
    this.assertRecent(row, true, new Date());
    const { recoveryCodes, records } = await issueRecoverySet(
      auth.userId,
      active._id,
    );
    const evidence = this.audit.capture(request, auth);
    const result = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const live = await this.lockCurrent(auth, credential, session);
        const at = new Date();
        this.assertRecent(live.row, true, at);
        if (!live.factor?._id.equals(active._id)) throw required();
        const consumed = await this.sessions.updateOne(
          {
            ...this.sessionFilter(auth, credential, at),
            reauthenticatedAt: live.row.reauthenticatedAt,
          },
          { $set: { reauthenticatedAt: null } },
          { session },
        );
        if (!consumed.modifiedCount) throw required();
        await this.codes.updateMany(
          {
            userId: auth.userId,
            totpCredentialId: active._id,
            status: 'ACTIVE',
          },
          { $set: { status: 'REVOKED', revokedAt: at } },
          { session },
        );
        await this.challenges.updateMany(
          {
            userId: auth.userId,
            type: 'TOTP_REPLACEMENT',
            replacesTotpCredentialId: active._id,
            consumedAt: null,
            revokedAt: null,
          },
          { $set: { revokedAt: at } },
          { session },
        );
        await this.codes.insertMany(records, { session });
        const event = await this.audit.record(
          evidence,
          'RECOVERY_CODES_REGENERATED',
          'NEW_CODE_SET',
          'SUCCESS',
          auth.userId,
          session,
          at,
        );
        return { at, event: event!, email: live.user.emailNormalized };
      },
    );
    this.notices.afterCommit(
      'RECOVERY_CODES_REGENERATED',
      result.email,
      result.at,
      result.event,
      auth.userId,
      evidence,
    );
    return { recoveryCodes, remainingCodeCount: recoveryCodes.length };
  }

  async revoke(
    auth: AuthenticatedContext,
    credential: string,
    request: Request,
    action:
      | { kind: 'SELF'; id: Types.ObjectId }
      | { kind: 'OTHERS' }
      | { kind: 'ADMIN_SESSION'; id: Types.ObjectId }
      | { kind: 'ADMIN_MEMBERSHIP'; id: Types.ObjectId },
  ) {
    const evidence = this.audit.capture(request, auth);
    const admin =
      action.kind === 'ADMIN_SESSION' || action.kind === 'ADMIN_MEMBERSHIP';
    if (
      admin &&
      !auth.roles.some(
        (role) =>
          role === MembershipRole.Owner || role === MembershipRole.Manager,
      )
    )
      throw forbidden();
    const result = await runTransactionWithRetry(
      this.connection,
      async (session) => {
        const id = action.kind === 'ADMIN_SESSION' ? action.id : null;
        const adminRow = id
          ? await this.sessions
              .findOne({ _id: id, businessId: auth.businessId })
              .session(session)
              .exec()
          : null;
        if (id && !adminRow) throw missing();
        const targetMembershipId =
          action.kind === 'ADMIN_MEMBERSHIP'
            ? action.id
            : adminRow?.membershipId;
        const target = targetMembershipId
          ? await this.memberships.findById(auth, targetMembershipId, session)
          : null;
        if (
          admin &&
          (!target || (adminRow && !adminRow.userId.equals(target.userId)))
        )
          throw missing(action.kind === 'ADMIN_MEMBERSHIP');
        const live = await this.lockCurrent(
          auth,
          credential,
          session,
          target?.userId,
        );
        if (admin && target) {
          if (target.userId.equals(auth.userId)) throw forbidden();
          const owner = live.membership.roles.includes(MembershipRole.Owner);
          const manager = live.membership.roles.includes(
            MembershipRole.Manager,
          );
          if (!owner && !manager) throw forbidden();
          this.assertRecent(live.row, true, new Date());
          if (
            target.status !== MembershipStatus.Active ||
            (!owner &&
              (!target.roles.length ||
                !target.roles.every(
                  (role) =>
                    role === MembershipRole.Receptionist ||
                    role === MembershipRole.Staff,
                )))
          )
            throw forbidden();
          await fenceMembership(
            this.connection,
            {
              userId: target.userId,
              businessId: auth.businessId,
              membershipId: target._id,
            },
            session,
          );
        }
        const at = new Date();
        if (action.kind === 'OTHERS')
          this.assertRecent(
            live.row,
            !!live.factor || requiredFactor(live.membership.roles),
            at,
          );
        if (admin) this.assertRecent(live.row, true, at);
        const userId = target?.userId ?? auth.userId;
        const only = action.kind === 'SELF' ? action.id : (id ?? undefined);
        if (
          action.kind === 'SELF' &&
          !(await this.sessions
            .exists({ _id: action.id, userId, businessId: auth.businessId })
            .session(session))
        )
          throw missing();
        const scope = {
          userId,
          businessId: auth.businessId,
          ...(target ? { membershipId: target._id } : {}),
        };
        const changed = await revokeAuthState(
          this.connection,
          scope,
          at,
          action.kind === 'SELF'
            ? 'SELF_REVOKED'
            : action.kind === 'OTHERS'
              ? 'OTHER_SESSIONS_REVOKED'
              : 'ADMIN_REVOKED',
          session,
          {
            only,
            keep: action.kind === 'OTHERS' ? live.row._id : undefined,
            liveOnly: true,
          },
        );
        if (!changed) return null;
        const targetUser = target
          ? await this.users.findById(userId, session)
          : live.user;
        const event = await this.audit.record(
          {
            ...evidence,
            membershipId: target?._id ?? evidence.membershipId,
            sessionId: only?.toHexString() ?? evidence.sessionId,
          },
          'SESSION_REVOKED',
          action.kind,
          'SUCCESS',
          userId,
          session,
          at,
        );
        return {
          at,
          event: event!,
          email: targetUser?.emailVerifiedAt
            ? targetUser.emailNormalized
            : null,
          userId,
        };
      },
    );
    if (result)
      this.notices.afterCommit(
        'SESSION_REVOKED',
        result.email,
        result.at,
        result.event,
        result.userId,
        evidence,
      );
    return (
      action.kind === 'SELF' && action.id.toHexString() === auth.session.id
    );
  }

  private sessionFilter(
    auth: AuthenticatedContext,
    credential: string,
    now = new Date(),
  ) {
    const proof = parseOpaqueToken(credential);
    if (!proof) throw authenticationRequired();
    return {
      _id: new Types.ObjectId(auth.session.id),
      ...proof,
      userId: auth.userId,
      businessId: auth.businessId,
      membershipId: auth.membershipId,
      ...liveDates(now),
    };
  }

  private async lockCurrent(
    auth: AuthenticatedContext,
    credential: string,
    session: ClientSession,
    targetUserId?: Types.ObjectId,
  ) {
    await fenceBusiness(this.connection, auth.businessId, session);
    const ids = [
      ...new Set(
        [auth.userId.toHexString(), targetUserId?.toHexString()].filter(
          (value): value is string => !!value,
        ),
      ),
    ].sort();
    for (const id of ids) {
      if (
        !(await this.users.lockActiveIdentity(new Types.ObjectId(id), session))
      )
        throw authenticationRequired();
    }
    await fenceMembership(this.connection, auth, session);
    const user = await this.users.findForAuthenticationById(
      auth.userId,
      session,
    );
    const membership = await this.memberships.findById(
      auth,
      auth.membershipId,
      session,
    );
    const row = await this.sessions
      .findOne(this.sessionFilter(auth, credential))
      .session(session)
      .exec();
    const factor = await this.factors
      .findOne({ userId: auth.userId, status: 'ACTIVE' })
      .select('+ciphertext +iv +authTag')
      .session(session)
      .exec();
    if (
      !row ||
      !user?.emailVerifiedAt ||
      !user.emailNormalized ||
      !membership ||
      (membership.history.at(-1)?.eventId?.toHexString() ?? null) !==
        (row.membershipHistoryEventId?.toHexString() ?? null) ||
      (!requiredFactor(membership.roles) &&
        !membership.roles.includes(MembershipRole.Receptionist)) ||
      (membership.roles.includes(MembershipRole.Staff) &&
        !membership.staffProfileId) ||
      ((requiredFactor(membership.roles) || factor) &&
        (!factor || !row.authenticationMethods.includes('TOTP')))
    )
      throw authenticationRequired();
    // Contend with logout even when the requested operation keeps the caller.
    const fenced = await this.sessions.updateOne(
      this.sessionFilter(auth, credential),
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
    if (!fenced.matchedCount) throw authenticationRequired();
    return { row, user, membership, factor };
  }

  private assertRecent(row: Session, mfa: boolean, now: Date) {
    const at = row.reauthenticatedAt;
    if (
      !at ||
      +at > +now ||
      +at + 600_000 <= +now ||
      effectiveExpiry(row) <= now ||
      (mfa && (!row.mfaVerifiedAt || +row.mfaVerifiedAt !== +at))
    )
      throw required();
  }

  private signCursor(auth: AuthenticatedContext, at: string, id: string) {
    return createHmac(
      'sha256',
      this.config.getOrThrow<Buffer>('AUTH_AUDIT_HMAC_KEY'),
    )
      .update(
        JSON.stringify([
          'auth-session-cursor-v1',
          auth.userId.toHexString(),
          auth.businessId.toHexString(),
          at,
          id,
        ]),
      )
      .digest('base64url');
  }

  private writeCursor(
    auth: AuthenticatedContext,
    at: Date,
    id: Types.ObjectId,
  ) {
    return Buffer.from(
      JSON.stringify([
        1,
        at.toISOString(),
        id.toHexString(),
        this.signCursor(auth, at.toISOString(), id.toHexString()),
      ]),
    ).toString('base64url');
  }

  private readCursor(auth: AuthenticatedContext, cursor: string) {
    if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor))
      throw invalidCursor();
    try {
      const bytes = Buffer.from(cursor, 'base64url');
      if (bytes.toString('base64url') !== cursor) throw invalidCursor();
      const decoded: unknown = JSON.parse(bytes.toString('utf8'));
      if (!Array.isArray(decoded) || decoded.length !== 4)
        throw invalidCursor();
      const [version, at, id, mac] = decoded as unknown[];
      if (
        version !== 1 ||
        typeof at !== 'string' ||
        typeof id !== 'string' ||
        !/^[a-f0-9]{24}$/.test(id) ||
        typeof mac !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(mac)
      )
        throw invalidCursor();
      const time = new Date(at);
      if (
        time.toISOString() !== at ||
        !timingSafeEqual(
          Buffer.from(mac),
          Buffer.from(this.signCursor(auth, at, id)),
        )
      )
        throw invalidCursor();
      return { at: time, id: new Types.ObjectId(id) };
    } catch {
      throw invalidCursor();
    }
  }
}
