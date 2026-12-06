import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';

@Injectable()
export class AuthCookieService {
  readonly sessionName: string;
  readonly challengeName: string;
  private readonly secure: boolean;

  constructor(config: ConfigService) {
    this.secure = config.get<string>('NODE_ENV') === 'production';
    this.sessionName = this.secure ? '__Host-salon_session' : 'salon_session';
    this.challengeName = this.secure
      ? '__Host-salon_auth_challenge'
      : 'salon_auth_challenge';
  }

  setSession(response: Response, token: string, expiresAt: Date): void {
    this.set(response, this.sessionName, token, expiresAt);
  }

  setChallenge(response: Response, token: string, expiresAt: Date): void {
    this.set(response, this.challengeName, token, expiresAt);
  }

  clearSession(response: Response): void {
    response.clearCookie(this.sessionName, this.options());
  }

  clearChallenge(response: Response): void {
    response.clearCookie(this.challengeName, this.options());
  }

  private set(
    response: Response,
    name: string,
    value: string,
    expiresAt: Date,
  ): void {
    response.cookie(name, value, {
      ...this.options(),
      expires: expiresAt,
      maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
    });
  }

  private options() {
    return {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'lax' as const,
      path: '/',
    };
  }
}
