import { jest } from '@jest/globals';
import { createHmac } from 'node:crypto';
import { Types } from 'mongoose';
import { parsePaymentConfig, type PaymentConfig } from './payment.config';
import { DisabledPaymentProvider } from './payment.provider';
import {
  parseProviderJson,
  PaystackProvider,
  verifyPaystackSignature,
} from './paystack.provider';

const now = new Date('2027-01-01T09:00:00Z');
const secret = 'whsec_' + 'a'.repeat(24);
const cfg: PaymentConfig = {
  businessId: new Types.ObjectId(),
  merchantConfigId: 'fictional',
  providerMode: 'TEST',
  secretKey: 'sk_test_' + 'b'.repeat(24),
  signingSecrets: new Map([
    ['whk_current', secret],
    ['whk_previous', 'whsec_' + 'c'.repeat(24)],
  ]),
  callbackUrl: 'https://salon.example.test/payment-return',
  providerIoEnabled: false,
  workerEnabled: false,
};
function sign(
  raw: Buffer,
  timestamp = Math.floor(+now / 1000),
  kid = 'whk_current',
  signingSecret = secret,
) {
  return `t=${timestamp},v1=${kid}:${createHmac('sha512', signingSecret)
    .update(timestamp + '.')
    .update(raw)
    .digest('hex')}`;
}
describe('Paystack boundary without external I/O', () => {
  const raw = Buffer.from('{ "event": "charge.success" }');
  it('checks exact original bytes and both rotated secrets', () => {
    expect(
      verifyPaystackSignature(raw, sign(raw), cfg.signingSecrets, now),
    ).toBe(true);
    expect(
      verifyPaystackSignature(
        raw,
        sign(
          raw,
          undefined,
          'whk_previous',
          cfg.signingSecrets.get('whk_previous'),
        ),
        cfg.signingSecrets,
        now,
      ),
    ).toBe(true);
    expect(
      verifyPaystackSignature(
        Buffer.from('{"event":"charge.success"}'),
        sign(raw),
        cfg.signingSecrets,
        now,
      ),
    ).toBe(false);
  });
  it.each([
    undefined,
    '',
    'abc',
    't=1,v1=bad',
    't=1,t=2,v1=bad',
    createHmac('sha512', secret).update(raw).digest('hex'),
  ])('rejects malformed or legacy signature %s', (header) => {
    expect(verifyPaystackSignature(raw, header, cfg.signingSecrets, now)).toBe(
      false,
    );
  });
  it.each([-301, 301])('rejects timestamp offset %s', (offset) => {
    expect(
      verifyPaystackSignature(
        raw,
        sign(raw, Math.floor(+now / 1000) + offset),
        cfg.signingSecrets,
        now,
      ),
    ).toBe(false);
  });
  it('accepts both timestamp boundaries, unknown key rotation cannot authorize', () => {
    expect(
      verifyPaystackSignature(
        raw,
        sign(raw, Math.floor(+now / 1000) - 300),
        cfg.signingSecrets,
        now,
      ),
    ).toBe(true);
    expect(
      verifyPaystackSignature(
        raw,
        sign(raw, undefined, 'whk_foreign'),
        cfg.signingSecrets,
        now,
      ),
    ).toBe(false);
    expect(
      verifyPaystackSignature(
        raw,
        sign(raw) + ',v1=whk_foreign:' + '0'.repeat(128),
        cfg.signingSecrets,
        now,
      ),
    ).toBe(true);
  });
  it('preserves uint64 IDs losslessly using Node 24', () => {
    expect(
      parseProviderJson('{"id":18446744073709551615,"amount":5000}'),
    ).toEqual({ id: '18446744073709551615', amount: 5000 });
  });
  const input = {
    reference: 'a'.repeat(48),
    email: 'guest@example.test',
    amountKobo: 5000,
    currency: 'NGN' as const,
  };
  function provider(body: string | object, status = 200) {
    const transport = jest.fn<typeof fetch>().mockResolvedValue(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), {
        status,
      }),
    );
    return { transport, adapter: new PaystackProvider(cfg, transport) };
  }
  it('initializes fixed hosted checkout with server reference and integer kobo', async () => {
    const { adapter, transport } = provider({
      status: true,
      data: {
        reference: input.reference,
        authorization_url: 'https://checkout.paystack.com/fictional',
      },
    });
    expect(await adapter.initialize(input)).toEqual({
      kind: 'READY',
      reference: input.reference,
      checkoutUrl: 'https://checkout.paystack.com/fictional',
    });
    const [url, options] = transport.mock.calls[0];
    expect(url).toBe('https://api.paystack.co/transaction/initialize');
    expect(JSON.parse(options!.body as string)).toEqual({
      reference: input.reference,
      email: input.email,
      amount: '5000',
      currency: 'NGN',
      callback_url: cfg.callbackUrl,
    });
    expect(options!.redirect).toBe('error');
  });
  it.each([
    'http://checkout.paystack.com/a',
    'https://evil.example/a',
    'https://user@checkout.paystack.com/a',
  ])('rejects unsafe checkout URL %s', async (url) => {
    expect(
      await provider({
        status: true,
        data: { reference: input.reference, authorization_url: url },
      }).adapter.initialize(input),
    ).toEqual({ kind: 'UNKNOWN' });
  });
  it('distinguishes definite rejection from timeout and ambiguous failure', async () => {
    expect(
      await provider({ status: false }, 400).adapter.initialize(input),
    ).toEqual({ kind: 'FAILED', code: 'PROVIDER_REJECTED' });
    expect(await provider({}, 500).adapter.initialize(input)).toEqual({
      kind: 'UNKNOWN',
    });
    const transport = jest
      .fn<typeof fetch>()
      .mockRejectedValue(new Error('timeout'));
    expect(
      await new PaystackProvider(cfg, transport).initialize(input),
    ).toEqual({ kind: 'UNKNOWN' });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  const data = {
    id: '18446744073709551615',
    reference: input.reference,
    status: 'success',
    amount: 5000,
    currency: 'NGN',
    domain: 'test',
    paid_at: now.toISOString(),
  };
  it('requires actual success, keeps amount, currency, reference and mode for service validation', async () => {
    expect(
      await provider({ status: true, data }).adapter.verify(input.reference),
    ).toEqual({
      kind: 'SUCCESS',
      reference: input.reference,
      transactionId: data.id,
      amountKobo: 5000,
      currency: 'NGN',
      providerMode: 'TEST',
      paidAt: now,
    });
    expect(
      await provider({
        status: true,
        data: { ...data, status: 'pending' },
      }).adapter.verify(input.reference),
    ).toMatchObject({ kind: 'PENDING' });
    expect(
      await provider({
        status: true,
        data: { ...data, status: 'failed' },
      }).adapter.verify(input.reference),
    ).toMatchObject({ kind: 'FAILED' });
    expect(
      await provider({ status: false, data }).adapter.verify(input.reference),
    ).toEqual({ kind: 'UNKNOWN' });
  });
  it.each([
    { id: '18446744073709551616' },
    { id: '0' },
    { amount: 1.5 },
    { paid_at: '2027-01-01' },
    { domain: 'dev' },
  ])('rejects malformed evidence %j', async (change) => {
    expect(
      await provider({
        status: true,
        data: { ...data, ...change },
      }).adapter.verify(input.reference),
    ).toEqual({ kind: 'UNKNOWN' });
  });
  it('defaults to disabled and validates complete configuration without revealing secrets', async () => {
    expect(parsePaymentConfig({}, 'https://salon.example.test')).toBeNull();
    expect(await new DisabledPaymentProvider().verify()).toEqual({
      kind: 'UNKNOWN',
    });
    const values = {
      PAYMENTS_ENABLED: 'true',
      PAYMENTS_BUSINESS_ID: String(cfg.businessId),
      PAYSTACK_MERCHANT_CONFIG_ID: cfg.merchantConfigId,
      PAYSTACK_MODE: 'TEST',
      PAYSTACK_SECRET_KEY: cfg.secretKey,
      PAYSTACK_WEBHOOK_SECRETS_JSON: JSON.stringify([
        { keyId: 'whk_current', secret },
      ]),
      PAYSTACK_CALLBACK_URL: cfg.callbackUrl,
    };
    expect(
      parsePaymentConfig(values, 'https://salon.example.test'),
    ).toMatchObject({
      providerMode: 'TEST',
      workerEnabled: false,
      providerIoEnabled: false,
    });
    expect(() =>
      parsePaymentConfig(
        { ...values, PAYSTACK_MODE: 'LIVE' },
        'https://salon.example.test',
      ),
    ).toThrow('Invalid payment configuration');
    expect(() =>
      parsePaymentConfig(
        { ...values, PAYSTACK_CALLBACK_URL: 'https://foreign.example.test/a' },
        'https://salon.example.test',
      ),
    ).toThrow();
    expect(() =>
      parsePaymentConfig(
        { ...values, PAYMENTS_WORKER_ENABLED: 'yes' },
        'https://salon.example.test',
      ),
    ).toThrow();
  });
});
