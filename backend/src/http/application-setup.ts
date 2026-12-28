import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import type { IncomingMessage } from 'node:http';
import { authRequestId } from '../auth/auth.errors';

function isAuthPath(request: IncomingMessage): boolean {
  return /^\/api\/v1\/(?:auth|business\/memberships\/invitations|admin\/sessions|admin\/memberships\/[^/?]+\/sessions)(?:\/|\?|$)/i.test(
    request.url ?? '',
  );
}

export function configureHttpApplication(
  app: NestExpressApplication,
  config: ConfigService,
): void {
  const proxies = config.getOrThrow<string[]>('TRUSTED_PROXY_CIDRS');
  app.set('trust proxy', proxies.length ? proxies : false);
  app.setGlobalPrefix('api/v1');
  const frontendOrigin = config.getOrThrow<string>('FRONTEND_ORIGIN');
  app.enableCors({
    origin: (origin, callback) => callback(null, origin === frontendOrigin),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'If-Match',
    ],
    exposedHeaders: ['Retry-After', 'ETag'],
  });
  app.useBodyParser('json', {
    limit: '8kb',
    type: (request: IncomingMessage) =>
      isAuthPath(request) &&
      /^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? ''),
  });
  app.useBodyParser('json');
  app.use(
    (
      error: unknown,
      request: Request,
      response: Response,
      next: NextFunction,
    ) => {
      if (
        !isAuthPath(request) ||
        typeof error !== 'object' ||
        error === null ||
        !('status' in error)
      ) {
        next(error);
        return;
      }
      const status = error.status;
      if (status !== 400 && status !== 413 && status !== 415) {
        next(error);
        return;
      }
      response.setHeader('Cache-Control', 'no-store');
      response.status(status).json({
        statusCode: status,
        code: status === 413 ? 'AUTH_BODY_TOO_LARGE' : 'INVALID_AUTH_INPUT',
        message:
          status === 413
            ? 'Authentication input is too large.'
            : 'Invalid authentication input.',
        requestId: authRequestId(request),
      });
    },
  );
}
