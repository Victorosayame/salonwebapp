import { jest } from '@jest/globals';
import type { Connection } from 'mongoose';
import { authIndexManifest, coreIndexManifest } from './core-indexes';
import { migrationCollection, type MigrationRecord } from './migration-record';
import { deployDatabaseIndexes, recordMigration } from './migrations';

function setup() {
  let record: MigrationRecord | null = null;
  const store = {
    find: jest.fn(() => Promise.resolve(record)),
    insert: jest.fn((next: MigrationRecord) => {
      record = next;
      return Promise.resolve();
    }),
  };
  const migration = {
    id: '0001-core-indexes',
    checksum: 'a'.repeat(64),
    apply: jest.fn(() => Promise.resolve()),
  };
  return { store, migration };
}

describe('recorded index migrations', () => {
  it('records a successful migration once and skips reapplying an identical checksum', async () => {
    const { store, migration } = setup();
    await expect(
      recordMigration(store, migration, 'release-runner'),
    ).resolves.toBe(true);
    await expect(
      recordMigration(store, migration, 'release-runner'),
    ).resolves.toBe(false);
    expect(migration.apply).toHaveBeenCalledTimes(1);
    expect(store.insert).toHaveBeenCalledTimes(1);
    const record = await store.find();
    expect(record).toMatchObject({
      migrationId: migration.id,
      checksum: migration.checksum,
      appliedBy: 'release-runner',
    });
    expect(record?.appliedAt).toBeInstanceOf(Date);
    expect(Number.isSafeInteger(record?.durationMs)).toBe(true);
  });

  it('rejects a changed checksum before replaying an applied migration', async () => {
    const { store, migration } = setup();
    await recordMigration(store, migration, 'release-runner');
    await expect(
      recordMigration(
        store,
        { ...migration, checksum: 'b'.repeat(64) },
        'release-runner',
      ),
    ).rejects.toThrow('Checksum mismatch');
    expect(migration.apply).toHaveBeenCalledTimes(1);
  });

  it('does not record a failed migration', async () => {
    const { store, migration } = setup();
    migration.apply.mockRejectedValue(new Error('index conflict'));
    await expect(
      recordMigration(store, migration, 'release-runner'),
    ).rejects.toThrow('index conflict');
    expect(store.insert).not.toHaveBeenCalled();
  });

  it('deploys the auth manifest separately and verifies an idempotent replay (AC-15, AC-16)', async () => {
    const records = new Map<string, MigrationRecord>();
    const indexes = new Map<string, Record<string, unknown>[]>();
    const db = {
      collection: (collection: string) => ({
        findOne: ({ migrationId }: { migrationId: string }) =>
          Promise.resolve(records.get(migrationId) ?? null),
        insertOne: (record: MigrationRecord) => {
          if (collection !== migrationCollection)
            throw new Error('Unexpected write.');
          records.set(record.migrationId, record);
          return Promise.resolve();
        },
        indexes: () => Promise.resolve(indexes.get(collection) ?? []),
        createIndex: (
          keys: Array<[string, number]>,
          options: Record<string, unknown>,
        ) => {
          indexes.set(collection, [
            ...(indexes.get(collection) ?? []),
            {
              ...options,
              key: Object.fromEntries(keys),
            },
          ]);
          return Promise.resolve();
        },
      }),
    } as unknown as NonNullable<Connection['db']>;
    const first = await deployDatabaseIndexes(db, 'create', 'phase-one-test');
    expect(first.created).toBe(
      1 +
        [...coreIndexManifest(), ...authIndexManifest()].reduce(
          (count, item) => count + item.indexes.length,
          0,
        ),
    );
    const snapshot = [...records];
    expect(snapshot.map(([id]) => id)).toEqual([
      '0001-core-indexes',
      '0002-auth-indexes',
    ]);
    const expected = { created: 0, verified: first.created };
    await expect(
      deployDatabaseIndexes(db, 'verify', 'phase-one-test'),
    ).resolves.toEqual(expected);
    await expect(
      deployDatabaseIndexes(db, 'create', 'phase-one-test'),
    ).resolves.toEqual(expected);
    expect([...records]).toEqual(snapshot);
  });
});
