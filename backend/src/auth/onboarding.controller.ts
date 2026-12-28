import {
  type ArgumentsHost,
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
  UseGuards,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { MembershipRole } from '../core/core.enums';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { AuthCookieService } from './auth-cookie.service';
import { CurrentAuthentication } from './auth.decorators';
import { VerifyTotpDto } from './auth.dto';
import {
  authError,
  authRequestId,
  AuthExceptionFilter,
  authenticationRequired,
} from './auth.errors';
import {
  AuthBootstrapGuard,
  CsrfGuard,
  CsrfProtected,
  SessionAuthGuard,
} from './auth.guards';
import { AuthService } from './auth.service';
import type { AuthenticatedContext } from './auth.types';
import { createAuthValidationPipe, readRawAuthCookie } from './auth.validation';
import { parseOpaqueCredential } from './auth.crypto';
import { EmailVerificationService } from './email-verification.service';
import { InvitationService } from './invitation.service';

const dto = createAuthValidationPipe();

@Catch()
export class OnboardingExceptionFilter extends AuthExceptionFilter {
  constructor(private readonly verification: EmailVerificationService) {
    super();
  }

  override catch(error: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    const status = error instanceof HttpException ? error.getStatus() : 503;
    const respond = () => super.catch(error, host);
    void this.verification
      .auditRequestFailure(
        authRequestId(request),
        status === 401 || status === 403,
      )
      .then(respond, respond);
  }
}
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class VerificationEmailDto {
  @Transform((source: { value: unknown }) => {
    const value = trim(source);
    return typeof value === 'string' ? value.toLowerCase() : value;
  })
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

class VerificationTokenDto {
  @Matches(/^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/)
  token!: string;
}

class InvitationDto extends VerificationEmailDto {
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsString()
  @Matches(/^[a-f0-9]{24}$/i)
  staffProfileId?: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @ArrayUnique()
  @IsEnum(MembershipRole, { each: true })
  roles!: MembershipRole[];
}

class InvitationAcceptanceDto extends VerificationTokenDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName!: string;

  @IsString()
  password!: string;
}

@Controller('auth')
@UseFilters(OnboardingExceptionFilter)
export class OnboardingController {
  constructor(
    private readonly verification: EmailVerificationService,
    private readonly invitations: InvitationService,
    private readonly limiter: RateLimitService,
    private readonly cookies: AuthCookieService,
    private readonly auth: AuthService,
  ) {}

  @Post('email-verification/resend')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthBootstrapGuard)
  async resend(
    @Body(dto) body: VerificationEmailDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.limiter.enforce(
      'emailVerificationResend',
      request,
      response,
      body.email,
    );
    await this.verification.resend(body.email, authRequestId(request));
    return {
      message: 'If verification is available, you will receive an email.',
    };
  }

  @Post('email-verification/confirm')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  @UseGuards(AuthBootstrapGuard)
  async confirm(
    @Body(dto) body: VerificationTokenDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.limiter.enforce(
      'emailVerificationConfirm',
      request,
      response,
      parseOpaqueCredential(body.token)?.selector,
    );
    await this.verification.confirm(body.token, authRequestId(request));
  }

  @Post('invitations/accept')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('challenge')
  @UseGuards(CsrfGuard)
  async accept(
    @Body(dto) body: InvitationAcceptanceDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.limiter.enforce('invitationAcceptance', request, response, () =>
      this.invitations.subject(body.token),
    );
    return this.invitations.accept(
      body.token,
      this.challenge(request),
      body.displayName,
      body.password,
      authRequestId(request),
    );
  }

  @Post('2fa/enrolment')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('challenge')
  @UseGuards(CsrfGuard)
  async enrol(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const token = this.challenge(request);
    await this.limiter.enforce('totpEnrolment', request, response, () =>
      this.auth.totpRateLimitSubject(token, 'ENROLMENT'),
    );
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
    return this.auth.beginTotpEnrolment(token);
  }

  @Post('2fa/enrolment/confirm')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('challenge')
  @UseGuards(CsrfGuard)
  async activate(
    @Body(dto) body: VerifyTotpDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const token = this.challenge(request);
    await this.limiter.enforce('totpEnrolment', request, response, () =>
      this.auth.totpRateLimitSubject(token, 'ENROLMENT'),
    );
    const result = await this.auth.confirmTotpEnrolment(
      body.code,
      token,
      request,
    );
    this.cookies.setSession(response, result.token, result.expiresAt);
    this.cookies.clearChallenge(response);
    return {
      user: result.context.user,
      currentMembership: result.context.currentMembership,
      session: result.context.session,
      csrfToken: result.csrfToken,
      recoveryCodes: result.recoveryCodes,
      remainingCodeCount: result.recoveryCodes.length,
    };
  }

  private challenge(request: Request) {
    const token = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.challengeName,
    );
    if (!token) throw authenticationRequired();
    return token;
  }
}

@Controller('business/memberships/invitations')
@UseFilters(OnboardingExceptionFilter)
export class InvitationController {
  constructor(
    private readonly invitations: InvitationService,
    private readonly limiter: RateLimitService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @UseGuards(SessionAuthGuard)
  list(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    if (
      (limit !== undefined &&
        (typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(limit))) ||
      (cursor !== undefined && typeof cursor !== 'string')
    )
      throw authError(
        400,
        'INVALID_AUTH_INPUT',
        'Invalid invitation pagination.',
      );
    return this.invitations.list(
      actor,
      limit === undefined ? 25 : Number(limit),
      cursor,
    );
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard, SessionAuthGuard)
  async create(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Body(dto) body: InvitationDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.limiter.enforce(
      'invitationCreation',
      request,
      response,
      `${actor.businessId.toHexString()}:${actor.userId.toHexString()}`,
    );
    return this.invitations.create(actor, body, authRequestId(request));
  }

  @Post(':id/resend')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard, SessionAuthGuard)
  async resend(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param('id') id: string,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.limiter.enforce(
      'invitationResend',
      request,
      response,
      `${actor.businessId.toHexString()}:${actor.userId.toHexString()}`,
    );
    return this.invitations.resend(actor, objectId(id), authRequestId(request));
  }

  @Delete(':id')
  @HttpCode(204)
  @CsrfProtected('session')
  @UseGuards(CsrfGuard, SessionAuthGuard)
  revoke(
    @CurrentAuthentication() actor: AuthenticatedContext,
    @Param('id') id: string,
    @Req() request: Request,
  ) {
    return this.invitations.revoke(actor, objectId(id), authRequestId(request));
  }
}

function objectId(id: string) {
  if (!/^[a-f0-9]{24}$/i.test(id))
    throw authError(
      400,
      'INVALID_AUTH_INPUT',
      'Invalid invitation identifier.',
    );
  return new Types.ObjectId(id);
}
