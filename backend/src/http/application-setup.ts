import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import type { IncomingMessage } from 'node:http';
import { raw } from 'express';
import { authRequestId } from '../auth/auth.errors';

function isAuthPath(request: IncomingMessage): boolean {
  return /^\/api\/v1\/(?:auth|business\/memberships\/invitations|admin\/sessions|admin\/memberships\/[^/?]+\/sessions)(?:\/|\?|$)/i.test(
    request.url ?? '',
  );
}

function spec0005InputCode(request: IncomingMessage): string | undefined {
  const path = request.url?.split('?', 1)[0] ?? '';
  if (/^\/api\/v1\/payments(?:\/|$)/i.test(path))
    return 'INVALID_PAYMENT_INPUT';
  if (
    /^\/api\/v1\/(?:public\/(?:appointment-holds|appointments)|admin\/appointments)(?:\/|$)/i.test(
      path,
    )
  )
    return 'INVALID_BOOKING_INPUT';
  if (
    /^\/api\/v1\/admin\/(?:business\/hours|staff\/[^/]+\/schedule)\/?$/i.test(
      path,
    )
  )
    return 'INVALID_SCHEDULE_INPUT';
  if (/^\/api\/v1\/admin\/(?:service-categories|services)(?:\/|$)/i.test(path))
    return 'INVALID_CATALOGUE_INPUT';
  if (/^\/api\/v1\/admin\/staff(?:\/|$)/i.test(path))
    return 'INVALID_STAFF_INPUT';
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
      'Idempotency-Key',
      'X-Booking-Hold-Token',
      'X-Appointment-Access-Token',
    ],
    exposedHeaders: ['Retry-After', 'ETag'],
  });
  app.use(
    '/api/v1/payments/provider/webhook',
    raw({ type: 'application/json', limit: '256kb', inflate: false }),
  );
  app.useBodyParser('json', {
    limit: '8kb',
    type: (request: IncomingMessage) =>
      (isAuthPath(request) ||
        ['INVALID_BOOKING_INPUT', 'INVALID_PAYMENT_INPUT'].includes(
          spec0005InputCode(request) ?? '',
        )) &&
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
      const auth = isAuthPath(request);
      const inputCode = auth
        ? 'INVALID_AUTH_INPUT'
        : spec0005InputCode(request);
      if (
        !inputCode ||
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
        code:
          status === 413
            ? auth
              ? 'AUTH_BODY_TOO_LARGE'
              : 'REQUEST_BODY_TOO_LARGE'
            : inputCode,
        message:
          status === 413
            ? auth
              ? 'Authentication input is too large.'
              : 'Request body is too large.'
            : auth
              ? 'Invalid authentication input.'
              : 'Invalid request body.',
        requestId: authRequestId(request),
      });
    },
  );
}
