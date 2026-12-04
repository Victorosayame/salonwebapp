import { validateEnvironment } from './environment';

const valid = {
  NODE_ENV: 'development',
  API_PORT: '4000',
  FRONTEND_ORIGIN: 'http://localhost:3000',
  DEFAULT_BUSINESS_SLUG: 'demo-salon',
  MONGODB_URI: 'mongodb://localhost:27017/salon_test_configuration',
  MONGODB_AUTO_INDEX: 'true',
};

describe('startup configuration', () => {
  it('parses numeric settings and disables automatic indexes in production', () => {
    expect(validateEnvironment(valid)).toMatchObject({
      API_PORT: 4000,
      MONGODB_AUTO_INDEX: true,
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: 10_000,
    });
    expect(
      validateEnvironment({ ...valid, NODE_ENV: 'production' })
        .MONGODB_AUTO_INDEX,
    ).toBe(false);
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
