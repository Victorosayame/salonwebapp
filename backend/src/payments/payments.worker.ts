import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PaymentConfig } from './payment.config';
import { PaymentProvider } from './payment.provider';
import { PaymentsService } from './payments.service';

@Injectable()
export class PaymentsWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private flight?: Promise<void>;
  private readonly logger = new Logger(PaymentsWorker.name);
  constructor(
    private readonly config: ConfigService,
    private readonly provider: PaymentProvider,
    private readonly payments: PaymentsService,
  ) {}
  onModuleInit() {
    if (
      !this.config.get<PaymentConfig | null>('PAYMENT_CONFIG')?.workerEnabled ||
      !this.provider.enabled
    )
      return;
    this.timer = setInterval(() => {
      if (this.flight) return;
      this.flight = this.payments
        .processBatch()
        .catch(() => {
          this.logger.error({ event: 'PAYMENT_WORKER_BATCH_FAILED' });
        })
        .finally(() => {
          this.flight = undefined;
        });
    }, 5000);
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.flight;
  }
}
