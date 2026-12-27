import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseFilters,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { RateLimitService } from '../rate-limit/rate-limit.service';
import { AuthCookieService } from './auth-cookie.service';
import { CurrentAuthentication } from './auth.decorators';
import { LoginDto, VerifyTotpDto } from './auth.dto';
import {
  authenticationRequired,
  authError,
  AuthExceptionFilter,
} from './auth.errors';
import {
  AuthBootstrapGuard,
  CsrfGuard,
  CsrfProtected,
  SessionAuthGuard,
} from './auth.guards';
import { AuthService, type FullAuthenticationResult } from './auth.service';
import type { AuthenticatedContext } from './auth.types';
import {
  createAuthValidationPipe,
  normalizeAuthEmail,
  readRawAuthCookie,
} from './auth.validation';
import { CsrfService } from './csrf.service';

@Controller('auth')
@UseFilters(AuthExceptionFilter)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly csrf: CsrfService,
    private readonly cookies: AuthCookieService,
    private readonly limiter: RateLimitService,
  ) {}

  @Post('csrf')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthBootstrapGuard)
  async bootstrapCsrf(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      Object.keys(body).length
    )
      throw authError(
        400,
        'INVALID_AUTH_INPUT',
        'Invalid authentication input.',
      );
    await this.limiter.enforce('csrfBootstrap', request, response);
    const issued = await this.auth.createPreAuthChallenge(request);
    this.cookies.setChallenge(response, issued.token, issued.expiresAt);
    return {
      csrfToken: issued.csrfToken,
      expiresAt: issued.expiresAt.toISOString(),
    };
  }

  @Get('csrf')
  @Header('Cache-Control', 'no-store')
  async getCsrf(
    @Req() request: Request,
    @Query() query: Record<string, unknown>,
  ) {
    const origin = request.headers.origin;
    if (origin !== undefined) this.csrf.assertOrigin(request);
    const challenge = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.challengeName,
    );
    const session = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.sessionName,
    );
    if (
      Object.keys(query).some((key) => key !== 'kind') ||
      (query.kind !== undefined && query.kind !== 'challenge')
    ) {
      throw authError(
        400,
        'INVALID_AUTH_INPUT',
        'Invalid authentication input.',
      );
    }
    const kind =
      query.kind === 'challenge'
        ? 'challenge'
        : session
          ? 'session'
          : 'challenge';
    const credential = kind === 'session' ? session : challenge;
    if (!credential) throw authenticationRequired();
    const result = await this.auth.getCsrfForCredential(kind, credential);
    return {
      csrfToken: result.csrfToken,
      expiresAt: result.expiresAt.toISOString(),
    };
  }

  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('challenge')
  @UseGuards(CsrfGuard)
  async login(
    @Body(createAuthValidationPipe()) body: LoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const normalized = normalizeAuthEmail(body.email);
    await this.limiter.enforce('login', request, response, normalized);
    if (!normalized) {
      // Validation normally rejects this. Keep the service boundary closed.
      throw authenticationRequired();
    }
    const challenge = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.challengeName,
    );
    if (!challenge) throw authenticationRequired();
    const result = await this.auth.login(
      normalized,
      body.password,
      challenge,
      request,
    );
    if ('next' in result) {
      this.cookies.setChallenge(response, result.token, result.expiresAt);
      response.status(202);
      return {
        next: result.next,
        challengeExpiresAt: result.expiresAt.toISOString(),
        csrfToken: result.csrfToken,
      };
    }
    return this.completeAuthentication(response, result);
  }

  @Post('2fa/verify')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('challenge')
  @UseGuards(CsrfGuard)
  async verifyTotp(
    @Body(createAuthValidationPipe()) body: VerifyTotpDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const challenge = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.challengeName,
    );
    if (!challenge) throw authenticationRequired();
    await this.limiter.enforce('totpVerification', request, response, () =>
      this.auth.totpRateLimitSubject(challenge),
    );
    const result = await this.auth.verifyTotp(body.code, challenge, request);
    return this.completeAuthentication(response, result);
  }

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionAuthGuard)
  me(@CurrentAuthentication() context: AuthenticatedContext) {
    return {
      user: context.user,
      currentMembership: context.currentMembership,
      activeMemberships: context.activeMemberships,
      session: context.session,
    };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(AuthBootstrapGuard)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const session = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.sessionName,
    );
    if (session) {
      this.csrf.assertToken(request, 'session', session);
      await this.auth.logout(session, request);
    }
    this.cookies.clearSession(response);
    this.cookies.clearChallenge(response);
  }

  private completeAuthentication(
    response: Response,
    result: FullAuthenticationResult,
  ) {
    this.cookies.setSession(response, result.token, result.expiresAt);
    this.cookies.clearChallenge(response);
    return {
      user: result.context.user,
      currentMembership: result.context.currentMembership,
      session: result.context.session,
      csrfToken: result.csrfToken,
    };
  }
}
