import {
  ArgumentsHost,
  Body,
  Catch,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
} from '@nestjs/common';
import {
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { Response } from 'express';
import { Types } from 'mongoose';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import type { AuthRatePolicy } from '../rate-limit/rate-limit.config';
import { AuthCookieService } from './auth-cookie.service';
import {
  authError,
  AuthExceptionFilter,
  authenticationRequired,
} from './auth.errors';
import { AuthService } from './auth.service';
import type { AuthenticatedRequest } from './auth.types';
import { createAuthValidationPipe, readRawAuthCookie } from './auth.validation';
import { CsrfService } from './csrf.service';
import { PasswordAudit } from './password-audit';
import { SessionAdministrationService } from './session-administration.service';

const dto = createAuthValidationPipe();
const badInput = () =>
  authError(400, 'INVALID_AUTH_INPUT', 'Invalid authentication input.');

class RecoveryCodeDto {
  @IsString()
  @MaxLength(128)
  recoveryCode!: string;
}

class ReauthenticationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[0-9]{6}$/)
  code?: string;
}

@Catch()
export class SessionAdministrationFilter extends AuthExceptionFilter {
  constructor(private readonly audit: PasswordAudit) {
    super();
  }

  override catch(error: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<AuthenticatedRequest>();
    const response = host.switchToHttp().getResponse<Response>();
    const status = error instanceof HttpException ? error.getStatus() : 503;
    if (status === 429 && !response.hasHeader('Retry-After'))
      response.setHeader('Retry-After', 1);
    if (request.method !== 'GET') {
      void this.audit.record(
        this.audit.capture(request, request.auth),
        status === 429
          ? 'AUTH_RATE_LIMIT_DENIED'
          : 'AUTH_SECURITY_REQUEST_DENIED',
        status >= 500 ? 'DEPENDENCY_UNAVAILABLE' : 'REQUEST_REJECTED',
        status >= 500 ? 'FAILURE' : 'DENIED',
        request.auth?.userId,
      );
    }
    super.catch(error, host);
  }
}

@Controller()
@UseFilters(SessionAdministrationFilter)
export class SessionAdministrationController {
  constructor(
    private readonly auth: AuthService,
    private readonly service: SessionAdministrationService,
    private readonly limiter: RateLimitService,
    private readonly cookies: AuthCookieService,
    private readonly csrf: CsrfService,
  ) {}

  @Post('auth/2fa/recovery')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  async recover(
    @Body(dto) body: RecoveryCodeDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const token = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.challengeName,
    );
    await this.limiter.enforce(
      'recoveryCodeVerification',
      request,
      response,
      () =>
        token
          ? this.auth.totpRateLimitSubject(token)
          : Promise.resolve(undefined),
    );
    if (!token) throw authenticationRequired();
    this.csrf.assertToken(request, 'challenge', token);
    const result = await this.auth.redeemRecoveryCode(
      token,
      body.recoveryCode,
      request,
    );
    this.cookies.setChallenge(response, result.token, result.expiresAt);
    return {
      next: 'REPLACE_TOTP',
      challengeExpiresAt: result.expiresAt.toISOString(),
      csrfToken: result.csrfToken,
    };
  }

  @Post('auth/reauthenticate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async reauthenticate(
    @Body(dto) body: ReauthenticationDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { auth, token } = await this.authorizeWrite(
      request,
      response,
      'reauthentication',
    );
    const result = await this.service.reauthenticate(
      auth,
      token,
      body.password,
      body.code,
      request,
    );
    this.cookies.setSession(response, result.token, result.expiresAt);
    return {
      reauthenticatedAt: result.at.toISOString(),
      validUntil: result.validUntil.toISOString(),
      csrfToken: result.csrfToken,
    };
  }

  @Post('auth/2fa/recovery-codes/regenerate')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async regenerate(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertEmpty(body);
    const { auth, token } = await this.authorizeWrite(
      request,
      response,
      'recoveryCodeRegeneration',
    );
    return this.service.regenerate(auth, token, request);
  }

  @Get('auth/sessions')
  @Header('Cache-Control', 'no-store')
  async list(
    @Query() query: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
  ) {
    const token = this.sessionToken(request);
    const auth = await this.auth.authenticateSession(token, false);
    this.csrf.assertOriginIfPresent(request);
    if (Object.keys(query).some((key) => key !== 'limit' && key !== 'cursor'))
      throw badInput();
    const limit =
      query.limit === undefined
        ? 25
        : typeof query.limit === 'string' && /^\d{1,3}$/.test(query.limit)
          ? Number(query.limit)
          : 0;
    if (limit < 1 || limit > 100) throw badInput();
    if (
      query.cursor !== undefined &&
      (typeof query.cursor !== 'string' || !query.cursor)
    )
      throw authError(400, 'INVALID_CURSOR', 'Invalid session cursor.');
    return this.service.list(auth, token, limit, query.cursor);
  }

  @Delete('auth/sessions/:sessionId')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async revoke(
    @Param('sessionId') id: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertEmpty(body);
    const { auth, token } = await this.authorizeWrite(
      request,
      response,
      'selfSessionRevocation',
    );
    if (
      await this.service.revoke(auth, token, request, {
        kind: 'SELF',
        id: parseId(id),
      })
    ) {
      this.cookies.clearSession(response);
      this.cookies.clearChallenge(response);
    }
  }

  @Post('auth/sessions/revoke-others')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async revokeOthers(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertEmpty(body);
    const { auth, token } = await this.authorizeWrite(
      request,
      response,
      'selfSessionRevocation',
    );
    await this.service.revoke(auth, token, request, { kind: 'OTHERS' });
  }

  @Delete('admin/sessions/:sessionId')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async adminRevoke(
    @Param('sessionId') id: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertEmpty(body);
    const { auth, token } = await this.authorizeWrite(
      request,
      response,
      'adminSessionRevocation',
    );
    await this.service.revoke(auth, token, request, {
      kind: 'ADMIN_SESSION',
      id: parseId(id),
    });
  }

  @Delete('admin/memberships/:membershipId/sessions')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async adminRevokeMembership(
    @Param('membershipId') id: string,
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    assertEmpty(body);
    const { auth, token } = await this.authorizeWrite(
      request,
      response,
      'adminSessionRevocation',
    );
    await this.service.revoke(auth, token, request, {
      kind: 'ADMIN_MEMBERSHIP',
      id: parseId(id),
    });
  }

  private async authorizeWrite(
    request: AuthenticatedRequest,
    response: Response,
    policy: AuthRatePolicy,
  ) {
    const token = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.sessionName,
    );
    await this.limiter.enforce(policy, request, response, async () => {
      if (!token) return undefined;
      try {
        request.auth = await this.auth.authenticateSession(token, false);
        return request.auth.userId.toHexString();
      } catch (error) {
        if (error instanceof HttpException && error.getStatus() === 401)
          return undefined;
        throw error;
      }
    });
    if (!token || !request.auth) throw authenticationRequired();
    this.csrf.assertToken(request, 'session', token);
    return { auth: request.auth, token };
  }

  private sessionToken(request: AuthenticatedRequest) {
    const token = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.sessionName,
    );
    if (!token) throw authenticationRequired();
    return token;
  }
}

function parseId(id: string) {
  if (!/^[a-f0-9]{24}$/.test(id)) throw badInput();
  return new Types.ObjectId(id);
}

function assertEmpty(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length
  )
    throw badInput();
}
