import { validateEnvironment } from './environment';

const valid = {
  NODE_ENV: 'development',
  API_PORT: '4000',
  FRONTEND_ORIGIN: 'http://localhost:3000',
  DEFAULT_BUSINESS_SLUG: 'demo-salon',
  MONGODB_URI: 'mongodb://localhost:27017/salon_test_configuration',
  MONGODB_AUTO_INDEX: 'true',
  AUTH_CSRF_HMAC_KEY: Buffer.alloc(32, 1).toString('base64url'),
  AUTH_RATE_LIMIT_HMAC_KEY: Buffer.alloc(32, 4).toString('base64url'),
  AUTH_AUDIT_HMAC_KEY: Buffer.alloc(32, 2).toString('base64url'),
  AUTH_TOTP_CURRENT_KID: 'primary',
  AUTH_TOTP_KEYS_JSON: JSON.stringify({
    primary: Buffer.alloc(32, 3).toString('base64url'),
  }),
};

describe('startup configuration', () => {
  it('requires configured Resend and a matching HTTPS origin for production recovery (P4-13)', () => {
    const production = {
      ...valid,
      NODE_ENV: 'production',
      FRONTEND_ORIGIN: 'https://salon.example',
      AUTH_PASSWORD_RECOVERY_ENABLED: 'true',
    };
    expect(() => validateEnvironment(production)).toThrow(
      'Production password recovery requires configured auth mail.',
    );
    const configured = {
      ...production,
      AUTH_EMAIL_PROVIDER: 'resend',
      AUTH_EMAIL_FROM: 'Salon <auth@example.test>',
      RESEND_API_KEY: 're_fixture',
      AUTH_PUBLIC_FRONTEND_URL: 'https://salon.example/',
    };
    expect(validateEnvironment(configured)).toMatchObject({
      AUTH_PASSWORD_RECOVERY_ENABLED: true,
      AUTH_PUBLIC_FRONTEND_URL: 'https://salon.example',
      AUTH_PASSWORD_RECOVERY_RESPONSE_MS: 1800,
    });
    expect(() =>
      validateEnvironment({
        ...configured,
        AUTH_PUBLIC_FRONTEND_URL: 'https://foreign.example',
      }),
    ).toThrow('AUTH_PUBLIC_FRONTEND_URL');
    expect(() =>
      validateEnvironment({
        ...configured,
        RESEND_API_KEY: 'private-invalid-key',
      }),
    ).toThrow('RESEND_API_KEY');
  });

  it('parses numeric settings and disables automatic indexes in production', () => {
    expect(validateEnvironment(valid)).toMatchObject({
      API_PORT: 4000,
      MONGODB_AUTO_INDEX: true,
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: 10_000,
      AUTH_SESSION_IDLE_MINUTES: 30,
      AUTH_SESSION_ABSOLUTE_HOURS: 12,
      AUTH_AUDIT_RETENTION_DAYS: 180,
    });
    expect(
      validateEnvironment({ ...valid, NODE_ENV: 'production' })
        .MONGODB_AUTO_INDEX,
    ).toBe(false);
    expect(
      validateEnvironment({ ...valid, AUTH_AUDIT_RETENTION_DAYS: '90' })
        .AUTH_AUDIT_RETENTION_DAYS,
    ).toBe(90);
  });

  it.each([
    ['NODE_ENV', 'preview'],
    ['API_PORT', '65536'],
    ['API_PORT', '4.5'],
    ['FRONTEND_ORIGIN', '*'],
    ['FRONTEND_ORIGIN', 'https://example.test/path'],
    ['DEFAULT_BUSINESS_SLUG', 'Invalid Slug'],
    ['MONGODB_URI', undefined],
    ['MONGODB_URI', 'private-connection-text'],
    ['MONGODB_AUTO_INDEX', 'yes'],
    ['MONGODB_SERVER_SELECTION_TIMEOUT_MS', '0'],
    ['AUTH_CSRF_HMAC_KEY', 'invalid'],
    ['AUTH_AUDIT_HMAC_KEY', 'invalid'],
    ['AUTH_TOTP_CURRENT_KID', 'missing'],
    ['AUTH_SESSION_IDLE_MINUTES', '0'],
    ['AUTH_AUDIT_RETENTION_DAYS', '0'],
    ['AUTH_AUDIT_RETENTION_DAYS', '1.5'],
  ])(
    'rejects invalid %s without printing its supplied value',
    (name, value) => {
      const validate = () => validateEnvironment({ ...valid, [name]: value });
      expect(validate).toThrow(name);
      if (value === 'private-connection-text')
        expect(validate).not.toThrow(value);
    },
  );
});
