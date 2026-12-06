import { createHmac } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

import {
  networkSubject,
  type AuthRatePolicy,
  type RatePolicy,
} from './rate-limit.config';
import { RATE_LIMIT_STORE, type RateLimitStore } from './rate-limit.store';

@Injectable()
export class RateLimitService {
  constructor(
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    private readonly config: ConfigService,
  ) {}

  async enforce(
    policy: AuthRatePolicy,
    request: Pick<Request, 'ip' | 'socket'>,
    response: { setHeader(name: string, value: number): void },
    account?: string | (() => Promise<string | undefined>),
  ): Promise<void> {
    const policies = this.config.getOrThrow<Record<AuthRatePolicy, RatePolicy>>(
      'AUTH_RATE_LIMIT_POLICIES',
    );
    const { ipLimit, accountLimit, windowSeconds } = policies[policy];
    const now = new Date();
    const windowMs = windowSeconds * 1000;
    const start = Math.floor(now.getTime() / windowMs) * windowMs;
    const expiresAt = new Date(start + windowMs);
    const admit = (scope: 'ip' | 'account', subject: string, limit: number) => {
      const key = this.config.getOrThrow<Buffer>('AUTH_RATE_LIMIT_HMAC_KEY');
      const purpose = `${policy}:${scope}:${windowSeconds}`;
      return this.store.admit({
        purpose,
        limit,
        now,
        expiresAt,
        windowStartedAt: new Date(start),
        keyHash: createHmac('sha256', key)
          .update(purpose)
          .update('\0')
          .update(subject)
          .digest(),
      });
    };
    let allowed: boolean;
    try {
      const address = request.ip ?? request.socket.remoteAddress ?? '';
      allowed = await admit('ip', networkSubject(address), ipLimit);
      if (allowed) {
        const subject =
          typeof account === 'function' ? await account() : account;
        const normalized = subject?.trim().toLowerCase();
        if (normalized && normalized.length <= 254) {
          allowed = await admit('account', normalized, accountLimit);
        }
      }
    } catch {
      throw new ServiceUnavailableException({
        statusCode: 503,
        code: 'AUTH_DEPENDENCY_UNAVAILABLE',
        message: 'Authentication is temporarily unavailable.',
      });
    }
    if (!allowed) {
      response.setHeader(
        'Retry-After',
        Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000)),
      );
      throw new HttpException(
        {
          statusCode: 429,
          code: 'AUTH_RATE_LIMITED',
          message: 'Too many attempts. Try again later.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
