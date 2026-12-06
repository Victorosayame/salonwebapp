import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

const requestIds = new WeakMap<Request, string>();

export function authRequestId(request: Request): string {
  const id = requestIds.get(request) ?? randomUUID();
  requestIds.set(request, id);
  return id;
}

@Catch()
export class AuthExceptionFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const requestId = authRequestId(http.getRequest<Request>());
    response.setHeader('Cache-Control', 'no-store');
    if (error instanceof HttpException) {
      const body = error.getResponse();
      if (typeof body === 'object') {
        response.status(error.getStatus()).json({ ...body, requestId });
        return;
      }
    }
    response.status(503).json({
      statusCode: 503,
      code: 'AUTH_DEPENDENCY_UNAVAILABLE',
      message: 'Authentication is temporarily unavailable.',
      requestId,
    });
  }
}

export function authError(
  statusCode: number,
  code: string,
  message: string,
): HttpException {
  return new HttpException(
    { statusCode, code, message, requestId: randomUUID() },
    statusCode,
  );
}

export const authenticationRequired = () =>
  authError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');

export const invalidCredentials = () =>
  authError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');

export const invalidCsrf = () =>
  authError(403, 'CSRF_INVALID', 'The request could not be verified.');
