import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
  });

  const configService = app.get(ConfigService);
  const proxies = configService.getOrThrow<string[]>('TRUSTED_PROXY_CIDRS');
  app.set('trust proxy', proxies.length ? proxies : false);

  // API versioning
  app.setGlobalPrefix('api/v1');

  // CORS configuration
  app.enableCors({
    origin: configService.getOrThrow<string>('FRONTEND_ORIGIN'),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
    exposedHeaders: ['Retry-After'],
  });

  const port = configService.getOrThrow<number>('API_PORT');

  await app.listen(port);

  console.log(`Salon API running at http://localhost:${port}/api/v1`);
}

void bootstrap().catch(() => {
  console.error('Salon API could not start.');
  process.exitCode = 1;
});
