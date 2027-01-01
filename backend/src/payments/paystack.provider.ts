import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  PaymentProvider,
  type DepositInitialization,
  type Initialization,
  type Verification,
} from './payment.provider';
import type { PaymentConfig } from './payment.config';
import { positiveKobo } from './payment.domain';

export function parseProviderJson(raw: string): unknown {
  // Node 24's reviver source preserves unsigned 64-bit identifiers before Number rounding.
  return JSON.parse(
    raw,
    (key: string, value: unknown, context?: { source?: string }): unknown => {
      if (key === 'id' && typeof value === 'number') {
        if (context?.source && /^\d+$/.test(context.source))
          return context.source;
        if (!Number.isSafeInteger(value))
          throw new Error('Unsafe provider identifier');
        return String(value);
      }
      return value;
    },
  );
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid provider shape');
  return value as Record<string, unknown>;
}
export function verifyPaystackSignature(
  raw: Buffer,
  header: string | undefined,
  secrets: ReadonlyMap<string, string>,
  now = new Date(),
): boolean {
  if (
    !Buffer.isBuffer(raw) ||
    raw.length > 256 * 1024 ||
    !header ||
    header.length > 4096
  )
    return false;
  let timestamp: string | undefined;
  const entries: { kid: string; hex: string }[] = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) return false;
    const key = part.slice(0, i).trim(),
      value = part.slice(i + 1).trim();
    if (key === 't') {
      if (timestamp || !/^\d{1,13}$/.test(value)) return false;
      timestamp = value;
    } else if (key === 'v1') {
      const m = /^(whk_[A-Za-z0-9_-]{1,64}):([a-f0-9]{128})$/.exec(value);
      if (!m) return false;
      entries.push({ kid: m[1], hex: m[2] });
    }
  }
  if (
    !timestamp ||
    !entries.length ||
    Math.abs(Math.floor(+now / 1000) - Number(timestamp)) > 300
  )
    return false;
  let valid = false;
  for (const entry of entries) {
    const secret = secrets.get(entry.kid);
    if (!secret) continue;
    const expected = createHmac('sha512', secret)
      .update(timestamp + '.')
      .update(raw)
      .digest();
    valid = timingSafeEqual(expected, Buffer.from(entry.hex, 'hex')) || valid;
  }
  return valid;
}
export class PaystackProvider extends PaymentProvider {
  readonly enabled = true;
  constructor(
    private readonly config: PaymentConfig,
    private readonly transport: typeof fetch = fetch,
  ) {
    super();
  }
  private async request(
    path: string,
    input?: object,
  ): Promise<{ status: number; body: unknown }> {
    const response = await this.transport('https://api.paystack.co' + path, {
      method: input ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: 'Bearer ' + this.config.secretKey,
        'Content-Type': 'application/json',
      },
      ...(input ? { body: JSON.stringify(input) } : {}),
    });
    if (!response.body) throw new Error('Missing provider body');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        length += next.value.length;
        if (length > 256 * 1024) throw new Error('Provider response too large');
        chunks.push(next.value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    return {
      status: response.status,
      body: parseProviderJson(Buffer.concat(chunks).toString('utf8')),
    };
  }
  async initialize(input: DepositInitialization): Promise<Initialization> {
    try {
      const result = await this.request('/transaction/initialize', {
        reference: input.reference,
        email: input.email,
        amount: String(input.amountKobo),
        currency: 'NGN',
        callback_url: this.config.callbackUrl,
      });
      const body = record(result.body);
      if (result.status === 400 && body.status === false)
        return { kind: 'FAILED', code: 'PROVIDER_REJECTED' };
      if (result.status !== 200 || body.status !== true)
        return { kind: 'UNKNOWN' };
      const data = record(body.data);
      if (
        data.reference !== input.reference ||
        typeof data.authorization_url !== 'string'
      )
        return { kind: 'UNKNOWN' };
      const url = new URL(data.authorization_url);
      if (
        url.protocol !== 'https:' ||
        url.hostname !== 'checkout.paystack.com' ||
        url.port ||
        url.username ||
        url.password
      )
        return { kind: 'UNKNOWN' };
      return {
        kind: 'READY',
        reference: input.reference,
        checkoutUrl: url.href,
      };
    } catch {
      return { kind: 'UNKNOWN' };
    }
  }
  async verify(reference: string): Promise<Verification> {
    try {
      const result = await this.request(
        '/transaction/verify/' + encodeURIComponent(reference),
      );
      if (result.status !== 200) return { kind: 'UNKNOWN' };
      const body = record(result.body);
      if (body.status !== true) return { kind: 'UNKNOWN' };
      const data = record(body.data);
      if (
        typeof data.reference !== 'string' ||
        (data.domain !== 'test' && data.domain !== 'live')
      )
        return { kind: 'UNKNOWN' };
      const common = {
        reference: data.reference,
        providerMode:
          data.domain === 'test' ? ('TEST' as const) : ('LIVE' as const),
      };
      if (data.status === 'success') {
        if (
          typeof data.id !== 'string' ||
          !/^\d{1,20}$/.test(data.id) ||
          BigInt(data.id) < 1n ||
          BigInt(data.id) > 18446744073709551615n ||
          !positiveKobo(data.amount) ||
          typeof data.currency !== 'string' ||
          typeof data.paid_at !== 'string' ||
          !/(Z|[+-]\d\d:\d\d)$/.test(data.paid_at)
        )
          return { kind: 'UNKNOWN' };
        const paidAt = new Date(data.paid_at);
        if (!Number.isFinite(+paidAt)) return { kind: 'UNKNOWN' };
        return {
          kind: 'SUCCESS',
          ...common,
          transactionId: data.id,
          amountKobo: data.amount,
          currency: data.currency,
          paidAt,
        };
      }
      if (data.status === 'failed') return { kind: 'FAILED', ...common };
      if (data.status === 'reversed') return { kind: 'REVERSED', ...common };
      if (
        ['abandoned', 'ongoing', 'pending', 'processing', 'queued'].includes(
          String(data.status),
        )
      )
        return { kind: 'PENDING', ...common };
      return { kind: 'UNKNOWN' };
    } catch {
      return { kind: 'UNKNOWN' };
    }
  }
}
