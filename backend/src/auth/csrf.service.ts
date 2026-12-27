import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

import { deriveCsrfToken, equalDigest } from './auth.crypto';
import { invalidCsrf } from './auth.errors';

@Injectable()
export class CsrfService {
  private readonly key: Buffer;
  private readonly origin: string;

  constructor(config: ConfigService) {
    this.key = config.getOrThrow<Buffer>('AUTH_CSRF_HMAC_KEY');
    this.origin = config.getOrThrow<string>('FRONTEND_ORIGIN');
  }

  token(kind: 'challenge' | 'session', credential: string): string {
    return deriveCsrfToken(kind, credential, this.key);
  }

  assertOrigin(request: Pick<Request, 'headers'>): void {
    if (request.headers.origin !== this.origin) throw invalidCsrf();
  }

  assertOriginIfPresent(request: Pick<Request, 'headers'>): void {
    if (request.headers.origin !== undefined) this.assertOrigin(request);
  }

  assertJson(request: Pick<Request, 'headers'>): void {
    const contentType = request.headers['content-type'];
    if (
      typeof contentType !== 'string' ||
      !/^application\/json(?:;|$)/i.test(contentType)
    )
      throw invalidCsrf();
  }

  assertToken(
    request: Pick<Request, 'headers'>,
    kind: 'challenge' | 'session',
    credential: string,
  ): void {
    this.assertOrigin(request);
    this.assertJson(request);
    const supplied = request.headers['x-csrf-token'];
    if (typeof supplied !== 'string') throw invalidCsrf();
    const expected = this.token(kind, credential);
    const left = Buffer.from(supplied, 'base64url');
    const right = Buffer.from(expected, 'base64url');
    if (
      supplied !== left.toString('base64url') ||
      left.length !== 32 ||
      !equalDigest(left, right)
    )
      throw invalidCsrf();
  }
}
