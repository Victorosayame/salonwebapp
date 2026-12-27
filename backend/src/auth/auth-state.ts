import { randomBytes } from 'node:crypto';
import {
  type ClientSession,
  type Connection,
  type InferSchemaType,
  Types,
} from 'mongoose';
import { BusinessStatus, MembershipStatus } from '../core/core.enums';
import type { Business } from '../businesses/business.schema';
import type { Membership } from '../memberships/membership.schema';
import { authError, authenticationRequired } from './auth.errors';
import { hashPassword } from './auth.crypto';
import type {
  AuthChallengeSchema,
  AuthSessionSchema,
  TotpCredentialSchema,
} from './auth.schemas';

export const challengeTypes = [
  'SECOND_FACTOR',
  'TOTP_ENROLMENT',
  'TOTP_REPLACEMENT',
];
export const totpFailureReset = {
  failureCount: 0,
  blockedUntil: null,
  recentFailureTimes: [],
};
export const invalidFactor = () =>
  authError(401, 'INVALID_SECOND_FACTOR', 'Invalid security code.');
export const replayedFactor = () =>
  authError(409, 'TOTP_REPLAYED', 'This security code was already used.');

export async function fenceBusiness(
  connection: Connection,
  id: Types.ObjectId,
  session: ClientSession,
) {
  const result = await connection
    .model<Business>('Business')
    .updateOne(
      { _id: id, status: BusinessStatus.Active },
      { $inc: { __v: 1 } },
      { session, timestamps: false },
    );
  if (!result.matchedCount) throw authenticationRequired();
}

export async function fenceMembership(
  connection: Connection,
  scope: {
    userId: Types.ObjectId;
    businessId: Types.ObjectId;
    membershipId: Types.ObjectId;
  },
  session: ClientSession,
  status = MembershipStatus.Active,
) {
  const result = await connection.model<Membership>('Membership').updateOne(
    {
      _id: scope.membershipId,
      businessId: scope.businessId,
      userId: scope.userId,
      status,
    },
    { $inc: { __v: 1 } },
    { session, timestamps: false },
  );
  if (!result.matchedCount) throw authenticationRequired();
}

export async function revokeAuthState(
  connection: Connection,
  scope: {
    userId: Types.ObjectId;
    businessId?: Types.ObjectId;
    membershipId?: Types.ObjectId;
  },
  now: Date,
  reason: string,
  session: ClientSession,
  options: {
    keep?: Types.ObjectId;
    only?: Types.ObjectId;
    liveOnly?: boolean;
  } = {},
) {
  const sessions = await connection
    .model<InferSchemaType<typeof AuthSessionSchema>>('AuthSession')
    .updateMany(
      {
        ...scope,
        revokedAt: null,
        ...(options.keep ? { _id: { $ne: options.keep } } : {}),
        ...(options.only ? { _id: options.only } : {}),
        ...(options.liveOnly
          ? { idleExpiresAt: { $gt: now }, absoluteExpiresAt: { $gt: now } }
          : {}),
      },
      { $set: { revokedAt: now, revocationReasonCode: reason } },
      { session },
    );
  if (options.only) return sessions.modifiedCount;
  const challenges = await connection
    .model<InferSchemaType<typeof AuthChallengeSchema>>('AuthChallenge')
    .updateMany(
      {
        ...scope,
        type: { $in: challengeTypes },
        consumedAt: null,
        revokedAt: null,
      },
      { $set: { revokedAt: now } },
      { session },
    );
  return sessions.modifiedCount + challenges.modifiedCount;
}

export async function issueRecoverySet(
  userId: Types.ObjectId,
  totpCredentialId: Types.ObjectId,
) {
  const setId = new Types.ObjectId();
  const recoveryCodes: string[] = [];
  const records: {
    userId: Types.ObjectId;
    totpCredentialId: Types.ObjectId;
    setId: Types.ObjectId;
    codeHash: string;
    status: 'ACTIVE';
    schemaVersion: number;
  }[] = [];
  for (let index = 0; index < 10; index++) {
    const code = randomBytes(16).toString('base64url');
    recoveryCodes.push(code);
    records.push({
      userId,
      totpCredentialId,
      setId,
      codeHash: await hashPassword(code),
      status: 'ACTIVE',
      schemaVersion: 1,
    });
  }
  return { recoveryCodes, records };
}

export async function recordFactorFailure(
  connection: Connection,
  factorId: Types.ObjectId,
  at: Date,
  session: ClientSession,
) {
  const factors =
    connection.model<InferSchemaType<typeof TotpCredentialSchema>>(
      'TotpCredential',
    );
  const factor = await factors
    .findOne({ _id: factorId, status: 'ACTIVE' })
    .session(session)
    .exec();
  if (!factor || (factor.blockedUntil && factor.blockedUntil > at)) return;
  const recent = factor.get('recentFailureTimes') as Date[] | undefined;
  const times = (factor.blockedUntil ? [] : (recent ?? []))
    .filter((value) => +value > +at - 900_000)
    .slice(-9);
  times.push(at);
  await factors.updateOne(
    { _id: factorId, status: 'ACTIVE' },
    {
      $set: {
        recentFailureTimes: times,
        failureCount: times.length,
        blockedUntil: times.length === 10 ? new Date(+at + 900_000) : null,
      },
    },
    { session },
  );
}
