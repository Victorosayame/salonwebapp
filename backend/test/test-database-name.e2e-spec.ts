import { isolatedTestDatabaseName } from './test-database-name';
import { rootAtlasUri } from './root-atlas-test-target';

describe('persistence integration database selection', () => {
  it('accepts a dedicated local or Atlas database named for the run', () => {
    expect(
      isolatedTestDatabaseName(
        'mongodb://localhost/salon_test_local?replicaSet=rs0',
      ),
    ).toBe('salon_test_local');
    expect(
      isolatedTestDatabaseName(
        'mongodb+srv://cluster.example.test/salon_test_atlas01',
      ),
    ).toBe('salon_test_atlas01');
  });

  it.each([
    'mongodb://localhost',
    'mongodb://localhost/salon',
    'mongodb://localhost/salon_test',
    'mongodb://localhost/?authSource=salon_test_run',
    'mongodb://localhost/salon_test_run/another',
  ])('rejects an unapproved or ambiguous database path', (uri) => {
    expect(() => isolatedTestDatabaseName(uri)).toThrow(
      'explicit MongoDB test database',
    );
  });
});

describe('root Atlas integration configuration', () => {
  it('preserves the URI, authenticated database and connection options', () => {
    const uri =
      'mongodb+srv://test:p%40ss@cluster.example.test/development?authSource=custom&retryWrites=true&w=majority';
    expect(rootAtlasUri(`MONGODB_URI="${uri}"`)).toBe(uri);
  });

  it.each([
    '',
    'MONGODB_URI=mongodb://localhost/development',
    'MONGODB_URI=mongodb+srv://cluster.example.test/salon_test_001',
  ])(
    'rejects missing, non-Atlas or colliding source configuration',
    (config) => {
      expect(() => rootAtlasUri(config)).toThrow('Root .env must contain');
    },
  );
});
