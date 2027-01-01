import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Header,
  Headers,
  HttpCode,
  Injectable,
  Param,
  Post,
  Req,
  UseFilters,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { IsIn, Matches } from 'class-validator';
import type { Request, Response } from 'express';
import { OptionalBookingSessionGuard } from '../appointments/booking.controller';
import { AuthExceptionFilter, authError } from '../auth/auth.errors';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { CsrfService } from '../auth/csrf.service';
import { RateLimitService } from '../rate-limit/rate-limit.service';
import { PaymentsService } from './payments.service';

class InitializeInput {
  @Matches(/^[a-f0-9-]{24,64}$/)
  appointmentReference!: string;
  @IsIn(['REQUIRED', 'INCLUDE_OPTIONAL'])
  depositSelection!: 'REQUIRED' | 'INCLUDE_OPTIONAL';
}
@Injectable()
export class PaymentRateGuard implements CanActivate {
  constructor(private readonly rates: RateLimitService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    await this.rates.enforce(
      request.method === 'GET' ? 'paymentStatus' : 'paymentInitialize',
      request,
      context.switchToHttp().getResponse<Response>(),
    );
    return true;
  }
}
@Controller()
@UseFilters(AuthExceptionFilter)
@UseGuards(PaymentRateGuard, OptionalBookingSessionGuard)
@UsePipes(
  new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
    exceptionFactory: () =>
      authError(400, 'INVALID_PAYMENT_INPUT', 'Invalid payment input.'),
  }),
)
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly csrf: CsrfService,
  ) {}
  @Post('payments/provider/initialize')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  initialize(
    @Body() body: InitializeInput,
    @Headers('idempotency-key') key: string | undefined,
    @Headers('x-appointment-access-token') proof: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    this.csrf.assertOrigin(request);
    this.csrf.assertJson(request);
    return this.payments.initialize(body, key, proof, request.auth);
  }
  @Get('public/appointments/:reference/payment-status')
  @Header('Cache-Control', 'no-store')
  status(
    @Param('reference') reference: string,
    @Headers('x-appointment-access-token') proof: string | undefined,
    @Req() request: AuthenticatedRequest,
  ) {
    if (!/^[a-f0-9-]{24,64}$/.test(reference))
      throw authError(
        400,
        'INVALID_PAYMENT_INPUT',
        'Invalid appointment reference.',
      );
    return this.payments.status(reference, proof, request.auth);
  }
}
@Controller('payments/provider')
@UseFilters(AuthExceptionFilter)
export class PaymentWebhookController {
  constructor(private readonly payments: PaymentsService) {}
  @Post('webhook')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async webhook(
    @Req() request: Request,
    @Headers('paystack-signature') signature: string | undefined,
  ) {
    if (!Buffer.isBuffer(request.body))
      throw authError(
        400,
        'INVALID_PAYMENT_EVENT',
        'An original JSON webhook body is required.',
      );
    await this.payments.webhook(request.body, signature);
  }
}
