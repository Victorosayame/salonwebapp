import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from '../app.module';
import { PaymentProvider } from './payment.provider';
import type { PaymentConfig } from './payment.config';
import { PaymentsService } from './payments.service';
import { PaymentsWorker } from './payments.worker';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(AppModule, {
    abortOnError: false,
  });
  const config = app.get(ConfigService);
  if (
    !config.get<PaymentConfig | null>('PAYMENT_CONFIG')?.workerEnabled ||
    !app.get(PaymentProvider).enabled
  ) {
    await app.close();
    throw new Error('Payment worker configuration is disabled.');
  }
  const worker = new PaymentsWorker(
    config,
    app.get(PaymentProvider),
    app.get(PaymentsService),
  );
  worker.onModuleInit();
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await worker.onModuleDestroy();
    await app.close();
  };
  const shutdown = () => {
    void stop().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
void bootstrap().catch(() => {
  console.error('Payment worker could not start.');
  process.exitCode = 1;
});
