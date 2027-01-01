import ipaddr from 'ipaddr.js';

const defaults = {
  paymentInitialize: [10, 60],
  paymentStatus: [30, 60],
  bookingHold: [10, 60],
  bookingCreate: [10, 60],
  bookingLookup: [30, 60],
  availability: [60, 60],
  login: [5, 60],
  registration: [3, 60],
  passwordRecovery: [3, 900],
  passwordResetTokenAttempt: [5, 900, 30],
  passwordChange: [5, 900, 30],
  emailVerificationResend: [3, 900],
  totpVerification: [5, 60],
  recoveryCodeVerification: [5, 60],
  reauthentication: [5, 900, 30],
  recoveryCodeRegeneration: [5, 900, 30],
  selfSessionRevocation: [20, 900, 60],
  adminSessionRevocation: [10, 900, 30],
  invitationCreation: [10, 3600],
  csrfBootstrap: [60, 900],
  emailVerificationConfirm: [5, 900, 30],
  invitationAcceptance: [5, 900, 30],
  invitationResend: [20, 3600, 60],
  totpEnrolment: [5, 900, 30],
} as const;

export type AuthRatePolicy = keyof typeof defaults;
export interface RatePolicy {
  readonly ipLimit: number;
  readonly accountLimit: number;
  readonly windowSeconds: number;
}

export function parseAuthRatePolicies(
  raw: unknown,
): Record<AuthRatePolicy, RatePolicy> {
  const overrides = raw === undefined || raw === '' ? {} : parseJson(raw);
  if (Object.keys(overrides).some((name) => !Object.hasOwn(defaults, name)))
    invalidPolicies();
  return Object.fromEntries(
    Object.entries(defaults).map(([name, [limit, windowSeconds, ipLimit]]) => {
      const override = Object.hasOwn(overrides, name) ? overrides[name] : {};
      if (!isRecord(override)) invalidPolicies();
      if (
        Object.keys(override).some(
          (field) =>
            !['ipLimit', 'accountLimit', 'windowSeconds'].includes(field),
        )
      )
        invalidPolicies();
      const resolved = {
        ipLimit: ipLimit ?? limit,
        accountLimit: limit,
        windowSeconds,
        ...override,
      };
      for (const value of Object.values(resolved)) {
        if (
          typeof value !== 'number' ||
          !Number.isSafeInteger(value) ||
          value < 1 ||
          value > 86_400
        )
          invalidPolicies();
      }
      return [name, resolved];
    }),
  ) as Record<AuthRatePolicy, RatePolicy>;
}

function parseJson(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string') return invalidPolicies();
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value)) return value;
  } catch {
    return invalidPolicies();
  }
  return invalidPolicies();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidPolicies(): never {
  throw new Error(
    'AUTH_RATE_LIMIT_POLICIES_JSON must contain valid endpoint policy overrides.',
  );
}

export function parseTrustedProxies(raw: unknown): string[] {
  if (raw === undefined || raw === '') return [];
  if (typeof raw !== 'string')
    throw new Error(
      'TRUSTED_PROXY_CIDRS must contain explicit ingress addresses.',
    );
  const values = raw.split(',').map((value) => value.trim());
  if (
    values.some((value) => {
      if (!value.includes('/')) return !ipaddr.isValid(value);
      try {
        const [, prefix] = ipaddr.parseCIDR(value);
        return prefix === 0;
      } catch {
        return true;
      }
    })
  )
    throw new Error(
      'TRUSTED_PROXY_CIDRS must contain explicit ingress addresses.',
    );
  return values;
}

export function networkSubject(address: string): string {
  const ip = ipaddr.process(address);
  const bits = ip.kind() === 'ipv4' ? 24 : 64;
  return `${ip.kind()}:${Buffer.from(ip.toByteArray().slice(0, bits / 8)).toString('hex')}/${bits}`;
}
