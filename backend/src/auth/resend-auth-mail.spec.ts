import { jest } from '@jest/globals';
import { ResendAuthMail } from './resend-auth-mail';

describe('Resend auth adapter (P4-2, P4-13, P4-14)', () => {
  const message = {
    kind: 'PASSWORD_RESET' as const,
    email: 'fictional@example.test',
    link: 'https://salon.example/reset-password#token=fixture',
  };

  it('sends a single transactional message with a separate idempotency header', async () => {
    const send = jest
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 200 }));
    await new ResendAuthMail(
      'Salon <auth@example.test>',
      're_fixture',
      send,
    ).send(message, 'event-id');
    const [url, options] = send.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: { 'Idempotency-Key': 'event-id' },
    });
    expect(options?.body).toEqual(expect.stringContaining(message.link));
    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [429, true],
    [503, true],
    [401, false],
    [422, false],
  ])(
    'classifies HTTP %i without retaining raw provider details',
    async (status, retryable) => {
      const send = jest
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(message.link, { status }));
      await expect(
        new ResendAuthMail('auth@example.test', 're_fixture', send).send(
          message,
          'event-id',
        ),
      ).rejects.toMatchObject({
        retryable,
        message: 'Auth mail transport could not accept the message.',
      });
    },
  );

  it('treats an aborted HTTP request as a retryable error with a safe message', async () => {
    const send = jest
      .fn<typeof fetch>()
      .mockRejectedValue(new Error(message.link));
    await expect(
      new ResendAuthMail('auth@example.test', 're_fixture', send).send(
        message,
        'event-id',
      ),
    ).rejects.toMatchObject({
      retryable: true,
      message: 'Auth mail transport could not accept the message.',
    });
  });
});
