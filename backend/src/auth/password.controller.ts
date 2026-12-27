import {
  Body,
  Catch,
  Controller,
  Header,
  HttpCode,
  HttpException,
  Post,
  Req,
  Res,
  UseFilters,
  type ArgumentsHost,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { Request, Response } from 'express';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { AuthCookieService } from './auth-cookie.service';
import { parseOpaqueToken } from './auth.crypto';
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
import { PasswordService } from './password.service';

const dto = createAuthValidationPipe();

class ForgotPasswordDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

class ResetProofDto {
  @IsString()
  token!: string;
}

class ResetPasswordDto extends ResetProofDto {
  @IsString()
  newPassword!: string;
}

class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  currentPassword!: string;

  @IsString()
  newPassword!: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[0-9]{6}$/)
  code?: string;
}

@Catch()
export class PasswordExceptionFilter extends AuthExceptionFilter {
  constructor(private readonly audit: PasswordAudit) {
    super();
  }

  override catch(error: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<AuthenticatedRequest>();
    const status = error instanceof HttpException ? error.getStatus() : 503;
    const path = request.path.toLowerCase().replace(/\/+$/, '');
    const change = path.endsWith('/change-password');
    const reset =
      path.endsWith('/reset-password') ||
      path.endsWith('/reset-password/verify');
    const respond = () => super.catch(error, host);
    if (status === 429 || change || reset) {
      const context = this.audit.capture(request, request.auth);
      void this.audit
        .record(
          context,
          status === 429
            ? 'AUTH_RATE_LIMIT_DENIED'
            : change
              ? 'PASSWORD_CHANGE_FAILED'
              : 'PASSWORD_RESET_PROOF_FAILED',
          status === 429
            ? change
              ? 'PASSWORD_CHANGE'
              : reset
                ? 'RESET_PROOF'
                : 'PASSWORD_RECOVERY'
            : status === 503
              ? 'DEPENDENCY_UNAVAILABLE'
              : 'REQUEST_REJECTED',
          status === 429 || status === 403 ? 'DENIED' : 'FAILURE',
          request.auth?.userId,
        )
        .then(respond, respond);
      return;
    }
    respond();
  }
}

@Controller('auth')
@UseFilters(PasswordExceptionFilter)
export class PasswordController {
  constructor(
    private readonly passwords: PasswordService,
    private readonly audit: PasswordAudit,
    private readonly auth: AuthService,
    private readonly cookies: AuthCookieService,
    private readonly csrf: CsrfService,
    private readonly limiter: RateLimitService,
    private readonly config: ConfigService,
  ) {}

  @Post('forgot-password')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  async forgot(
    @Body(dto) body: ForgotPasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.validatePublicRequest(request);
    await this.limiter.enforce(
      'passwordRecovery',
      request,
      response,
      body.email,
    );
    await this.passwords.forgot(body.email, this.audit.capture(request));
    return {
      message: 'If password reset is available, you will receive an email.',
    };
  }

  @Post('reset-password/verify')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async verify(
    @Body() input: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.admitProof(request, response, input);
    const body = (await dto.transform(input, {
      type: 'body',
      metatype: ResetProofDto,
    })) as ResetProofDto;
    await this.passwords.verify(body.token, this.audit.capture(request));
  }

  @Post('reset-password')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async reset(
    @Body() input: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.admitProof(request, response, input);
    const body = (await dto.transform(input, {
      type: 'body',
      metatype: ResetPasswordDto,
    })) as ResetPasswordDto;
    await this.passwords.reset(
      body.token,
      body.newPassword,
      this.audit.capture(request),
    );
  }

  @Post('change-password')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async change(
    @Body(dto) body: ChangePasswordDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const credential = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.sessionName,
    );
    if (!credential) throw authenticationRequired();
    const auth = await this.auth.authenticateSession(credential, false);
    request.auth = auth;
    this.csrf.assertToken(request, 'session', credential);
    await this.limiter.enforce(
      'passwordChange',
      request,
      response,
      auth.userId.toHexString(),
    );
    await this.passwords.change(
      auth,
      credential,
      body,
      this.audit.capture(request, auth),
    );
    this.cookies.clearSession(response);
    this.cookies.clearChallenge(response);
  }

  private async admitProof(
    request: Request,
    response: Response,
    input: unknown,
  ) {
    this.validatePublicRequest(request);
    await this.limiter.enforce(
      'passwordResetTokenAttempt',
      request,
      response,
      () => {
        const token =
          typeof input === 'object' && input !== null && 'token' in input
            ? input.token
            : undefined;
        const parsed =
          typeof token === 'string' ? parseOpaqueToken(token) : null;
        // Preserve the case-sensitive selector through the limiter's normalization.
        return Promise.resolve(
          parsed
            ? Buffer.from(parsed.selector, 'base64url').toString('hex')
            : undefined,
        );
      },
    );
  }

  private validatePublicRequest(request: Request) {
    if (!(
      this.config.get<boolean>('AUTH_PASSWORD_RECOVERY_ENABLED') ??
      this.config.get('NODE_ENV') === 'test'
    ))
      throw authError(404, 'NOT_FOUND', 'Resource not found.');
    if (request.headers.origin !== undefined) this.csrf.assertOrigin(request);
    this.csrf.assertJson(request);
  }
}
