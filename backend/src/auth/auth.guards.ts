import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuthCookieService } from './auth-cookie.service';
import { authenticationRequired, invalidCsrf } from './auth.errors';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './auth.types';
import { readRawAuthCookie } from './auth.validation';
import { CsrfService } from './csrf.service';

const CSRF_KIND = 'auth:csrf-kind';
export const CsrfProtected = (kind: 'challenge' | 'session') =>
  SetMetadata(CSRF_KIND, kind);

@Injectable()
export class SessionAuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookieService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const credential = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.sessionName,
    );
    if (!credential) throw authenticationRequired();
    request.auth = await this.auth.authenticateSession(credential);
    return true;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly csrf: CsrfService,
    private readonly cookies: AuthCookieService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const kind = this.reflector.getAllAndOverride<'challenge' | 'session'>(
      CSRF_KIND,
      [context.getHandler(), context.getClass()],
    );
    if (!kind) return true;
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const credential = readRawAuthCookie(
      request.headers.cookie,
      kind === 'session'
        ? this.cookies.sessionName
        : this.cookies.challengeName,
    );
    if (!credential) throw invalidCsrf();
    this.csrf.assertToken(request, kind, credential);
    return true;
  }
}

@Injectable()
export class AuthBootstrapGuard implements CanActivate {
  constructor(private readonly csrf: CsrfService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    this.csrf.assertOrigin(request);
    this.csrf.assertJson(request);
    return true;
  }
}
