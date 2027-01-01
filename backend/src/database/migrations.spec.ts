import { jest } from '@jest/globals';
import type { Connection } from 'mongoose';
import {
  authIndexManifest,
  coreIndexManifest,
  spec0005IndexManifest,
} from './core-indexes';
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

  it('adds the catalogue manifest after the immutable auth baseline and replays it (AC-13)', async () => {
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
    const baseline = await deployDatabaseIndexes(
      db,
      'create',
      'phase-one-test',
      'auth-baseline',
    );
    expect(baseline.created).toBe(
      1 +
        [...coreIndexManifest(), ...authIndexManifest()].reduce(
          (count, item) => count + item.indexes.length,
          0,
        ),
    );
    expect(baseline.verified).toBe(39);
    const first = await deployDatabaseIndexes(
      db,
      'create',
      'phase-one-test',
      'catalogue-baseline',
    );
    expect(spec0005IndexManifest()[0].indexes).toHaveLength(3);
    expect(first).toEqual({ created: 3, verified: 42 });
    const snapshot = [...records];
    expect(snapshot.map(([id]) => id)).toEqual([
      '0001-core-indexes',
      '0002-auth-indexes',
      '0003-services-staff-schedules',
    ]);
    expect(snapshot.slice(0, 2).map(([, record]) => record.checksum)).toEqual([
      '9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc',
      'e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870',
    ]);
    const expected = { created: 0, verified: first.verified };
    await expect(
      deployDatabaseIndexes(
        db,
        'verify',
        'phase-one-test',
        'catalogue-baseline',
      ),
    ).resolves.toEqual(expected);
    await expect(
      deployDatabaseIndexes(
        db,
        'create',
        'phase-one-test',
        'catalogue-baseline',
      ),
    ).resolves.toEqual(expected);
    expect([...records]).toEqual(snapshot);
    expect(snapshot[2][1].checksum).toBe(
      '131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd',
    );
    await expect(
      deployDatabaseIndexes(db, 'create', 'staff-test', 'staff-baseline'),
    ).resolves.toEqual({ created: 3, verified: 45 });
    expect([...records].slice(0, 3)).toEqual(snapshot);
    await expect(
      deployDatabaseIndexes(db, 'create', 'staff-test', 'staff-baseline'),
    ).resolves.toEqual({ created: 0, verified: 45 });
    const staffSnapshot = [...records];
    expect(staffSnapshot[3][1].checksum).toBe(
      '6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807',
    );
    await expect(
      deployDatabaseIndexes(db, 'create', 'schedule-test', 'schedule-baseline'),
    ).resolves.toEqual({ created: 1, verified: 46 });
    expect([...records].slice(0, 4)).toEqual(staffSnapshot);
    await expect(
      deployDatabaseIndexes(db, 'create', 'schedule-test', 'schedule-baseline'),
    ).resolves.toEqual({ created: 0, verified: 46 });
    const originalFive = [...records];
    await expect(
      deployDatabaseIndexes(
        db,
        'create',
        'appointment-test',
        'appointment-baseline',
      ),
    ).resolves.toEqual({ created: 11, verified: 57 });
    expect([...records].slice(0, 5)).toEqual(originalFive);
    await expect(
      deployDatabaseIndexes(
        db,
        'create',
        'appointment-replay',
        'appointment-baseline',
      ),
    ).resolves.toEqual({ created: 0, verified: 57 });
    expect(records.size).toBe(6);
    const originalSix = [...records];
    await expect(
      deployDatabaseIndexes(db, 'create', 'payment-test'),
    ).resolves.toEqual({ created: 12, verified: 69 });
    expect([...records].slice(0, 6)).toEqual(originalSix);
    expect(records.size).toBe(7);
    await expect(
      deployDatabaseIndexes(db, 'create', 'payment-replay'),
    ).resolves.toEqual({ created: 0, verified: 69 });
    await expect(
      deployDatabaseIndexes(db, 'verify', 'payment-verify'),
    ).resolves.toEqual({ created: 0, verified: 69 });
    const catalogue = records.get('0003-services-staff-schedules')!;
    records.set(catalogue.migrationId, {
      ...catalogue,
      checksum: '0'.repeat(64),
    });
    await expect(
      deployDatabaseIndexes(db, 'create', 'phase-one-test'),
    ).rejects.toThrow('Checksum mismatch');
  });
});
