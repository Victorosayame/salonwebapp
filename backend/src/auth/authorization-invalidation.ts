import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import type { ClientSession, Connection, Types } from 'mongoose';
import { revokeAuthState } from './auth-state';
import { PasswordAudit, type PasswordAuditContext } from './password-audit';
import { SecurityNotices } from './security-notices';

@Injectable()
export class AuthorizationInvalidation {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly audit: PasswordAudit,
    private readonly notices: SecurityNotices,
  ) {}

  async revoke(
    scope: {
      userId: Types.ObjectId;
      businessId?: Types.ObjectId;
      membershipId?: Types.ObjectId;
    },
    email: string | null,
    session: ClientSession,
    actorUserId?: Types.ObjectId,
  ) {
    const at = new Date();
    const reason = scope.businessId
      ? 'MEMBERSHIP_AUTHORIZATION_CHANGED'
      : 'USER_STATUS_CHANGED';
    const changed = await revokeAuthState(
      this.connection,
      scope,
      at,
      reason,
      session,
    );
    if (!scope.businessId) {
      await this.connection
        .model('PasswordResetToken')
        .updateMany(
          { userId: scope.userId, usedAt: null, revokedAt: null },
          { $set: { revokedAt: at } },
          { session },
        );
    }
    const evidence: PasswordAuditContext = {
      requestId: randomUUID(),
      actorUserId,
      businessId: scope.businessId,
      membershipId: scope.membershipId,
      sessionId: undefined,
      ipHash: undefined,
      userAgentHash: undefined,
    };
    const event = await this.audit.record(
      evidence,
      'AUTHORIZATION_STATE_INVALIDATED',
      reason,
      'SUCCESS',
      scope.userId,
      session,
      at,
    );
    if (changed && event)
      return () =>
        this.notices.afterCommit(
          'SESSION_REVOKED',
          email,
          at,
          event,
          scope.userId,
          evidence,
        );
  }
}
