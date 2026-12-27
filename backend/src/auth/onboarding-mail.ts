export interface OnboardingMessage {
  kind: 'INVITATION' | 'VERIFICATION';
  email: string;
  link: string;
}

export type AuthMailMessage =
  | OnboardingMessage
  | { kind: 'PASSWORD_RESET'; email: string; link: string }
  | {
      kind:
        | 'PASSWORD_CHANGED'
        | 'PASSWORD_RESET_COMPLETED'
        | 'RECOVERY_CODE_USED'
        | 'TOTP_REPLACED'
        | 'RECOVERY_CODES_REGENERATED'
        | 'SESSION_REVOKED';
      email: string;
      at: Date;
    };

export abstract class OnboardingMail {
  abstract send(
    message: AuthMailMessage,
    idempotencyKey: string,
  ): Promise<void>;
}

export class AuthMailTransportError extends Error {
  constructor(readonly retryable: boolean) {
    super('Auth mail transport could not accept the message.');
  }
}

export class DisabledAuthMail extends OnboardingMail {
  send(): Promise<void> {
    return Promise.reject(new Error('Auth mail delivery is disabled.'));
  }
}
