import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { parseCookie } from 'cookie';
import { parseOpaqueCredential, parseOpaqueToken } from './auth.crypto';

export function createAuthValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    transform: true,
    transformOptions: { enableImplicitConversion: false },
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    validationError: { target: false, value: false },
    exceptionFactory: () =>
      new BadRequestException({
        statusCode: 400,
        code: 'INVALID_AUTH_INPUT',
        message: 'Invalid authentication input.',
      }),
  });
}

export function normalizeAuthEmail(value: string): string | undefined {
  const normalized = value.trim().toLowerCase();
  return normalized.length <= 254 && isEmail(normalized)
    ? normalized
    : undefined;
}

export function readAuthCookie(header: string | undefined, name: string) {
  if (!header) return null;
  const occurrences = header
    .split(';')
    .filter((pair) => pair.split('=', 1)[0].trim() === name);
  if (occurrences.length !== 1) return null;
  const value = parseCookie(header, { decode: (raw) => raw })[name];
  return value ? parseOpaqueToken(value) : null;
}

export function readRawAuthCookie(
  header: string | undefined,
  name: string,
): string | null {
  if (!header) return null;
  const occurrences = header
    .split(';')
    .filter((pair) => pair.split('=', 1)[0].trim() === name);
  if (occurrences.length !== 1) return null;
  const value = parseCookie(header, { decode: (raw) => raw })[name];
  return value && parseOpaqueCredential(value) ? value : null;
}
