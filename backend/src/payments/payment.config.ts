import { Types } from 'mongoose';

export interface PaymentConfig {
  businessId: Types.ObjectId;
  merchantConfigId: string;
  providerMode: 'TEST' | 'LIVE';
  secretKey: string;
  signingSecrets: ReadonlyMap<string, string>;
  callbackUrl: string;
  providerIoEnabled: boolean;
  workerEnabled: boolean;
}
export function parsePaymentConfig(
  values: Record<string, unknown>,
  frontendOrigin: string,
): PaymentConfig | null {
  const enabled = values.PAYMENTS_ENABLED ?? 'false';
  if (enabled !== 'false' && enabled !== 'true')
    throw new Error('PAYMENTS_ENABLED must be true or false.');
  if (enabled === 'false') return null;
  const invalid = (): never => {
    throw new Error(
      'Invalid payment configuration. Check the documented merchant, mode, signing and callback settings.',
    );
  };
  const business = values.PAYMENTS_BUSINESS_ID,
    merchant = values.PAYSTACK_MERCHANT_CONFIG_ID,
    mode = values.PAYSTACK_MODE,
    key = values.PAYSTACK_SECRET_KEY;
  if (
    typeof business !== 'string' ||
    !/^[a-f0-9]{24}$/.test(business) ||
    typeof merchant !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(merchant) ||
    (mode !== 'TEST' && mode !== 'LIVE') ||
    typeof key !== 'string' ||
    !new RegExp('^sk_' + mode.toLowerCase() + '_[A-Za-z0-9_-]{16,256}$').test(
      key,
    )
  )
    invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(values.PAYSTACK_WEBHOOK_SECRETS_JSON));
  } catch {
    invalid();
  }
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 4)
    invalid();
  const secrets = new Map<string, string>();
  for (const entry of parsed as unknown[]) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('keyId' in entry) ||
      !('secret' in entry) ||
      typeof entry.keyId !== 'string' ||
      !/^whk_[A-Za-z0-9_-]{1,64}$/.test(entry.keyId) ||
      typeof entry.secret !== 'string' ||
      !/^whsec_[A-Za-z0-9_-]{16,256}$/.test(entry.secret) ||
      secrets.has(entry.keyId)
    )
      invalid();
    const row = entry as { keyId: string; secret: string };
    secrets.set(row.keyId, row.secret);
  }
  let callback: URL;
  try {
    callback = new URL(String(values.PAYSTACK_CALLBACK_URL));
  } catch {
    return invalid();
  }
  if (
    callback.origin !== new URL(frontendOrigin).origin ||
    callback.protocol !== 'https:' ||
    callback.username ||
    callback.password ||
    callback.search ||
    callback.hash
  )
    invalid();
  const bool = (name: string) => {
    const value = values[name] ?? 'false';
    if (value !== 'true' && value !== 'false') invalid();
    return value === 'true';
  };
  return {
    businessId: new Types.ObjectId(business as string),
    merchantConfigId: merchant as string,
    providerMode: mode as 'TEST' | 'LIVE',
    secretKey: key as string,
    signingSecrets: secrets,
    callbackUrl: callback.href,
    providerIoEnabled: bool('PAYMENTS_PROVIDER_IO_ENABLED'),
    workerEnabled: bool('PAYMENTS_WORKER_ENABLED'),
  };
}
