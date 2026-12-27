import { createHmac } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Types } from 'mongoose';
import {
  AuthMailTransportError,
  OnboardingMail,
  type AuthMailMessage,
} from './onboarding-mail';
import { PasswordAudit, type PasswordAuditContext } from './password-audit';

type NoticeKind = Extract<AuthMailMessage, { at: Date }>['kind'];

@Injectable()
export class SecurityNotices {
  constructor(
    private readonly mail: OnboardingMail,
    private readonly audit: PasswordAudit,
    private readonly config: ConfigService,
  ) {}

  afterCommit(
    kind: NoticeKind,
    email: string | null,
    at: Date,
    eventId: Types.ObjectId,
    userId: Types.ObjectId,
    evidence: PasswordAuditContext,
  ) {
    const key = createHmac(
      'sha256',
      this.config.getOrThrow<Buffer>('AUTH_AUDIT_HMAC_KEY'),
    )
      .update('auth-notice\0')
      .update(kind)
      .update('\0')
      .update(eventId.toHexString())
      .digest('hex');
    setImmediate(() => void this.send(kind, email, at, key, userId, evidence));
  }

  private async send(
    kind: NoticeKind,
    email: string | null,
    at: Date,
    key: string,
    userId: Types.ObjectId,
    evidence: PasswordAuditContext,
  ) {
    if (!email) {
      await this.audit.record(
        evidence,
        'AUTH_MAIL_DELIVERY_SKIPPED',
        kind,
        'DENIED',
        userId,
      );
      return;
    }
    let delivered = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.mail.send({ kind, email, at }, key);
        delivered = true;
        break;
      } catch (error) {
        if (
          !(error instanceof AuthMailTransportError) ||
          !error.retryable ||
          attempt === 1
        )
          break;
        await delay(1000);
      }
    }
    await this.audit.record(
      evidence,
      delivered ? 'AUTH_MAIL_DELIVERY_SUCCEEDED' : 'AUTH_MAIL_DELIVERY_FAILED',
      kind,
      delivered ? 'SUCCESS' : 'FAILURE',
      userId,
    );
  }
}
