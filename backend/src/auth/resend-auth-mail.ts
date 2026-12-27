import {
  AuthMailTransportError,
  OnboardingMail,
  type AuthMailMessage,
} from './onboarding-mail';

const subjects = {
  INVITATION: 'Your salon invitation',
  VERIFICATION: 'Verify your email address',
  PASSWORD_RESET: 'Reset your password',
  PASSWORD_CHANGED: 'Your password was changed',
  PASSWORD_RESET_COMPLETED: 'Your password was reset',
  RECOVERY_CODE_USED: 'A recovery code was used',
  TOTP_REPLACED: 'Your authenticator was replaced and prior sessions ended',
  RECOVERY_CODES_REGENERATED: 'Your recovery codes were replaced',
  SESSION_REVOKED: 'A session revocation was requested for your account',
} as const;

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

export class ResendAuthMail extends OnboardingMail {
  constructor(
    private readonly from: string,
    private readonly key: string,
    private readonly transport: typeof fetch = fetch,
  ) {
    super();
  }

  async send(message: AuthMailMessage, idempotencyKey: string): Promise<void> {
    const subject = subjects[message.kind];
    const resetHint =
      message.kind === 'PASSWORD_RESET'
        ? 'This link expires 30 minutes after issuance. Ignore this email if you did not request it.'
        : '';
    const details =
      'link' in message
        ? [message.link, resetHint].filter(Boolean).join('\n')
        : `This action occurred at ${message.at.toISOString()}. If it was not you, contact support through the salon website.`;
    const text = `${subject}\n\n${details}`;
    const html =
      'link' in message
        ? `<p><a href="${escapeHtml(message.link)}">${escapeHtml(subject)}</a></p>${resetHint ? `<p>${resetHint}</p>` : ''}`
        : `<p>${escapeHtml(subject)}</p><p>${escapeHtml(details)}</p>`;
    let response: Response;
    try {
      response = await this.transport('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
        headers: {
          Authorization: `Bearer ${this.key}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.email],
          subject,
          text,
          html,
        }),
      });
    } catch {
      throw new AuthMailTransportError(true);
    }
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok) {
      throw new AuthMailTransportError(
        response.status === 429 || response.status >= 500,
      );
    }
  }
}
