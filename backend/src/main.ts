import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureHttpApplication } from './http/application-setup';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
  });

  const configService = app.get(ConfigService);
  configureHttpApplication(app, configService);

  const port = configService.getOrThrow<number>('API_PORT');

  await app.listen(port);

  console.log(`Salon API running at http://localhost:${port}/api/v1`);
}

void bootstrap().catch(() => {
  console.error('Salon API could not start.');
  process.exitCode = 1;
});
