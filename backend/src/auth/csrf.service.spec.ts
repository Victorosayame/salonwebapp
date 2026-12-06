import { ConfigService } from '@nestjs/config';

import { createOpaqueToken } from './auth.crypto';
import { CsrfService } from './csrf.service';

describe('CsrfService (covers AC-9)', () => {
  const origin = 'https://salon.example';
  const service = new CsrfService(
    new ConfigService({
      AUTH_CSRF_HMAC_KEY: Buffer.alloc(32, 9),
      FRONTEND_ORIGIN: origin,
    }),
  );
  const credential = createOpaqueToken().token;

  it('accepts the matching token, exact origin, and JSON content type', () => {
    expect(() =>
      service.assertToken(
        {
          headers: {
            origin,
            'content-type': 'application/json; charset=utf-8',
            'x-csrf-token': service.token('session', credential),
          },
        },
        'session',
        credential,
      ),
    ).not.toThrow();
  });

  it.each([
    ['missing token', { origin, 'content-type': 'application/json' }],
    [
      'invalid token',
      {
        origin,
        'content-type': 'application/json',
        'x-csrf-token': Buffer.alloc(32, 1).toString('base64url'),
      },
    ],
    [
      'cross origin',
      {
        origin: 'https://attacker.example',
        'content-type': 'application/json',
        'x-csrf-token': service.token('session', credential),
      },
    ],
    [
      'null origin',
      {
        origin: 'null',
        'content-type': 'application/json',
        'x-csrf-token': service.token('session', credential),
      },
    ],
    [
      'wrong content type',
      {
        origin,
        'content-type': 'text/plain',
        'x-csrf-token': service.token('session', credential),
      },
    ],
  ])('rejects %s', (_caseName, headers) => {
    expect(() =>
      service.assertToken({ headers }, 'session', credential),
    ).toThrow('The request could not be verified.');
  });
});
