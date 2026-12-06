import { jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';

import { AuthCookieService } from './auth-cookie.service';

describe('AuthCookieService (covers AC-7, AC-9)', () => {
  it('sets production host cookies with browser inaccessible security attributes', () => {
    const cookie = jest.fn();
    const response = { cookie } as unknown as Response;
    const service = new AuthCookieService(
      new ConfigService({ NODE_ENV: 'production' }),
    );
    const expiresAt = new Date(Date.now() + 60_000);

    service.setSession(response, 'credential', expiresAt);

    expect(service.sessionName).toBe('__Host-salon_session');
    expect(cookie).toHaveBeenCalledWith(
      '__Host-salon_session',
      'credential',
      expect.objectContaining({
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        expires: expiresAt,
      }),
    );
    expect(cookie.mock.calls[0]?.[2]).not.toHaveProperty('domain');
  });

  it('uses nonprefixed cookies for local HTTP and clears the same scope', () => {
    const clearCookie = jest.fn();
    const response = { clearCookie } as unknown as Response;
    const service = new AuthCookieService(
      new ConfigService({ NODE_ENV: 'development' }),
    );

    service.clearSession(response);

    expect(clearCookie).toHaveBeenCalledWith('salon_session', {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
    });
  });
});
