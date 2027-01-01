import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { OptionalBookingSessionGuard } from '../appointments/booking.controller';
import type { PaymentConfig } from './payment.config';
import { DisabledPaymentProvider, PaymentProvider } from './payment.provider';
import { PaystackProvider } from './paystack.provider';
import { PaymentsService } from './payments.service';
import {
  PaymentRateGuard,
  PaymentsController,
  PaymentWebhookController,
} from './payments.controller';

@Module({
  imports: [AuthModule, RateLimitModule],
  controllers: [PaymentsController, PaymentWebhookController],
  providers: [
    PaymentsService,
    PaymentRateGuard,
    OptionalBookingSessionGuard,
    {
      provide: PaymentProvider,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const value = config.get<PaymentConfig | null>('PAYMENT_CONFIG');
        return value?.providerIoEnabled
          ? new PaystackProvider(value)
          : new DisabledPaymentProvider();
      },
    },
  ],
})
export class PaymentsModule {}
