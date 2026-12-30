import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  Header,
  Headers,
  Injectable,
  Param,
  Post,
  Req,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from '../auth/auth.service';
import { AuthCookieService } from '../auth/auth-cookie.service';
import { CsrfService } from '../auth/csrf.service';
import { readRawAuthCookie } from '../auth/auth.validation';
import {
  AuthExceptionFilter,
  authError,
  authRequestId,
} from '../auth/auth.errors';
import {
  CsrfGuard,
  CsrfProtected,
  SessionAuthGuard,
} from '../auth/auth.guards';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import {
  BookingIntentInput,
  CreateBookingInput,
  StaffBookingInput,
} from './booking.dto';
import { BookingService } from './booking.service';

@Injectable()
export class OptionalBookingSessionGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookieService,
    private readonly csrf: CsrfService,
  ) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const credential = readRawAuthCookie(
      request.headers.cookie,
      this.cookies.sessionName,
    );
    if (
      !credential &&
      request.headers.cookie
        ?.split(';')
        .some(
          (pair) => pair.split('=', 1)[0].trim() === this.cookies.sessionName,
        )
    )
      throw authError(
        401,
        'AUTHENTICATION_REQUIRED',
        'Authentication is required.',
      );
    if (credential) {
      request.auth = await this.auth.authenticateSession(credential);
      if (request.method !== 'GET')
        this.csrf.assertToken(request, 'session', credential);
    }
    return true;
  }
}
@Injectable()
export class BookingRateGuard implements CanActivate {
  constructor(private readonly rates: RateLimitService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>(),
      response = context.switchToHttp().getResponse<Response>();
    await this.rates.enforce(
      request.method === 'GET'
        ? 'bookingLookup'
        : request.path.includes('appointment-holds')
          ? 'bookingHold'
          : 'bookingCreate',
      request,
      response,
    );
    return true;
  }
}
const validation = new ValidationPipe({
  transform: true,
  whitelist: true,
  forbidNonWhitelisted: true,
  exceptionFactory: () =>
    authError(400, 'INVALID_BOOKING_INPUT', 'Invalid booking input.'),
});
const validReference = (value: string) => {
  if (!/^[a-f0-9-]{24,64}$/.test(value))
    throw authError(400, 'INVALID_BOOKING_INPUT', 'Invalid booking reference.');
  return value;
};

@Controller('public')
@UseGuards(BookingRateGuard, OptionalBookingSessionGuard)
@UseFilters(AuthExceptionFilter)
@UsePipes(validation)
export class PublicBookingController {
  constructor(private readonly booking: BookingService) {}
  @Post('appointment-holds')
  @Header('Cache-Control', 'no-store')
  hold(
    @Body() body: BookingIntentInput,
    @Headers('idempotency-key') key: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.booking.hold(body, key, request.auth, authRequestId(request));
  }
  @Delete('appointment-holds/:id')
  @Header('Cache-Control', 'no-store')
  release(
    @Param('id') id: string,
    @Headers('x-booking-hold-token') proof: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.booking.release(
      validReference(id),
      proof,
      request.auth,
      authRequestId(request),
    );
  }
  @Post('appointments')
  @Header('Cache-Control', 'no-store')
  create(
    @Body() body: CreateBookingInput,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('x-booking-hold-token') proof: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.booking.create(
      body,
      key,
      proof,
      request.auth,
      'ONLINE',
      undefined,
      authRequestId(request),
    );
  }
  @Get('appointments/:reference')
  @Header('Cache-Control', 'no-store')
  lookup(
    @Param('reference') reference: string,
    @Headers('x-appointment-access-token') proof: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.booking.lookup(validReference(reference), proof, request.auth);
  }
}

@Controller('admin/appointments')
@UseGuards(SessionAuthGuard, BookingRateGuard)
@UseFilters(AuthExceptionFilter)
@UsePipes(validation)
export class AssistedBookingController {
  constructor(private readonly booking: BookingService) {}
  @Post()
  @Header('Cache-Control', 'no-store')
  @CsrfProtected('session')
  @UseGuards(CsrfGuard)
  create(
    @Body() body: StaffBookingInput,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('x-booking-hold-token') proof: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.booking.create(
      body,
      key,
      proof,
      request.auth,
      body.source,
      body.overrideReasonCode,
      authRequestId(request),
    );
  }
}
