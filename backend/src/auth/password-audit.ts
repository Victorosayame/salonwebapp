import { createHmac } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { authAuditExpiry } from './audit-retention';
import { InjectModel } from '@nestjs/mongoose';
import type { Request } from 'express';
import type { ClientSession, InferSchemaType, Model, Types } from 'mongoose';
import { networkSubject } from '../rate-limit/rate-limit.config';
import { authRequestId } from './auth.errors';
import type { AuthSecurityEventSchema } from './auth.schemas';
import type { AuthenticatedContext } from './auth.types';

type Event = InferSchemaType<typeof AuthSecurityEventSchema>;
type Outcome = Event['outcome'];

@Injectable()
export class PasswordAudit {
  private readonly logger = new Logger(PasswordAudit.name);

  constructor(
    @InjectModel('AuthSecurityEvent') private readonly events: Model<Event>,
    private readonly config: ConfigService,
  ) {}

  capture(request: Request, auth?: AuthenticatedContext) {
    const key = this.config.getOrThrow<Buffer>('AUTH_AUDIT_HMAC_KEY');
    const hash = (label: string, value: string) =>
      createHmac('sha256', key)
        .update(label)
        .update('\0')
        .update(value)
        .digest();
    let ipHash: Buffer | undefined;
    try {
      ipHash = hash(
        'ip',
        networkSubject(request.ip ?? request.socket.remoteAddress ?? ''),
      );
    } catch {
      // Network evidence is optional.
    }
    const ua = request.get('user-agent');
    return {
      requestId: authRequestId(request),
      ipHash,
      userAgentHash: ua ? hash('user-agent', ua) : undefined,
      actorUserId: auth?.userId,
      businessId: auth?.businessId,
      membershipId: auth?.membershipId,
      sessionId: auth?.session.id,
    };
  }

  async record(
    context: PasswordAuditContext,
    eventType: string,
    reasonCode: string,
    outcome: Outcome,
    targetUserId?: Types.ObjectId,
    session?: ClientSession,
    occurredAt = new Date(),
  ) {
    try {
      const [event] = await this.events.create(
        [
          {
            ...context,
            eventType,
            reasonCode,
            targetUserId,
            outcome,
            severity: outcome === 'SUCCESS' ? 'INFO' : 'WARN',
            occurredAt,
            expiresAt: authAuditExpiry(
              occurredAt,
              this.config.get<number>('AUTH_AUDIT_RETENTION_DAYS'),
            ),
            schemaVersion: 1,
          },
        ],
        { session },
      );
      return event._id;
    } catch (error) {
      if (session) throw error;
      this.logger.warn('Password security event could not be recorded.');
    }
  }
}

export type PasswordAuditContext = ReturnType<PasswordAudit['capture']>;
