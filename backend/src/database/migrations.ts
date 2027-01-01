import { createHash } from 'node:crypto';
import type { Connection } from 'mongoose';

import {
  appointmentIndexManifest,
  manageAppointmentIndexes,
  authIndexManifest,
  coreIndexManifest,
  IndexDeploymentError,
  manageCoreIndexes,
  manageAuthIndexes,
  manageMigrationIndex,
  manageSpec0005Indexes,
  spec0005IndexManifest,
  manageStaffIndexes,
  staffIndexManifest,
  manageScheduleIndexes,
  scheduleIndexManifest,
} from './core-indexes';
import { migrationCollection, type MigrationRecord } from './migration-record';
import { managePaymentIndexes, paymentIndexManifest } from './payment-indexes';

interface MigrationStore {
  find(migrationId: string): Promise<MigrationRecord | null>;
  insert(record: MigrationRecord): Promise<void>;
}

export interface Migration {
  id: string;
  checksum: string;
  apply: () => Promise<void>;
}

export function assertMigrationChecksum(
  migration: Migration,
  recorded: MigrationRecord,
): void {
  if (recorded.checksum !== migration.checksum) {
    throw new IndexDeploymentError(
      `Checksum mismatch for migration ${migration.id}. Restore its original definition before retrying.`,
    );
  }
}

export async function recordMigration(
  store: MigrationStore,
  migration: Migration,
  appliedBy: string,
): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(appliedBy)) {
    throw new IndexDeploymentError(
      'Use a safe deployment label in MONGODB_MIGRATION_ACTOR.',
    );
  }
  const recorded = await store.find(migration.id);
  if (recorded) {
    assertMigrationChecksum(migration, recorded);
    return false;
  }

  const startedAt = performance.now();
  await migration.apply();
  try {
    await store.insert({
      migrationId: migration.id,
      checksum: migration.checksum,
      appliedAt: new Date(),
      durationMs: Math.floor(performance.now() - startedAt),
      appliedBy,
    });
  } catch (error: unknown) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('code' in error) ||
      error.code !== 11000
    ) {
      throw error;
    }
    const concurrent = await store.find(migration.id);
    if (!concurrent) throw error;
    assertMigrationChecksum(migration, concurrent);
    return false;
  }
  return true;
}

export async function deployDatabaseIndexes(
  db: NonNullable<Connection['db']>,
  mode: 'create' | 'verify',
  appliedBy: string,
  scope:
    | 'all'
    | 'auth-baseline'
    | 'catalogue-baseline'
    | 'staff-baseline'
    | 'schedule-baseline'
    | 'appointment-baseline' = 'all',
) {
  const records = db.collection<MigrationRecord>(migrationCollection);
  let created = 0;
  const coreMigration: Migration = {
    id: '0001-core-indexes',
    checksum: createHash('sha256')
      .update(JSON.stringify(coreIndexManifest()))
      .digest('hex'),
    apply: async () => {
      created += (await manageMigrationIndex(db, 'create')).created;
      created += (await manageCoreIndexes(db, 'create')).created;
    },
  };
  const authMigration: Migration = {
    id: '0002-auth-indexes',
    checksum: createHash('sha256')
      .update(JSON.stringify(authIndexManifest()))
      .digest('hex'),
    apply: async () => {
      created += (await manageAuthIndexes(db, 'create')).created;
    },
  };
  const store: MigrationStore = {
    find: (migrationId) => records.findOne({ migrationId }),
    insert: async (record) => {
      await records.insertOne(record);
    },
  };
  for (const migration of [coreMigration, authMigration]) {
    const recorded = await store.find(migration.id);
    if (recorded) assertMigrationChecksum(migration, recorded);
    else if (mode === 'verify') {
      throw new IndexDeploymentError(
        `Missing migration record: ${migration.id}.`,
      );
    } else await recordMigration(store, migration, appliedBy);
  }
  const ledger = await manageMigrationIndex(db, 'verify');
  const core = await manageCoreIndexes(db, 'verify');
  const auth = await manageAuthIndexes(db, 'verify');
  const baseline = ledger.verified + core.verified + auth.verified;
  if (scope === 'auth-baseline') return { created, verified: baseline };

  const catalogueMigration: Migration = {
    id: '0003-services-staff-schedules',
    checksum: createHash('sha256')
      .update(JSON.stringify(spec0005IndexManifest()))
      .digest('hex'),
    apply: async () => {
      created += (await manageSpec0005Indexes(db, 'create')).created;
    },
  };
  const catalogueRecord = await store.find(catalogueMigration.id);
  if (catalogueRecord)
    assertMigrationChecksum(catalogueMigration, catalogueRecord);
  else if (mode === 'verify')
    throw new IndexDeploymentError(
      `Missing migration record: ${catalogueMigration.id}.`,
    );
  else await recordMigration(store, catalogueMigration, appliedBy);
  const catalogue = await manageSpec0005Indexes(db, 'verify');
  const catalogueBaseline = baseline + catalogue.verified;
  if (scope === 'catalogue-baseline')
    return { created, verified: catalogueBaseline };

  const staffMigration: Migration = {
    id: '0004-staff-profiles',
    checksum: createHash('sha256')
      .update(JSON.stringify(staffIndexManifest()))
      .digest('hex'),
    apply: async () => {
      created += (await manageStaffIndexes(db, 'create')).created;
    },
  };
  const staffRecord = await store.find(staffMigration.id);
  if (staffRecord) assertMigrationChecksum(staffMigration, staffRecord);
  else if (mode === 'verify')
    throw new IndexDeploymentError(
      `Missing migration record: ${staffMigration.id}.`,
    );
  else await recordMigration(store, staffMigration, appliedBy);
  const staff = await manageStaffIndexes(db, 'verify');
  const staffBaseline = catalogueBaseline + staff.verified;
  if (scope === 'staff-baseline') return { created, verified: staffBaseline };
  const scheduleMigration: Migration = {
    id: '0005-staff-schedules',
    checksum: createHash('sha256')
      .update(JSON.stringify(scheduleIndexManifest()))
      .digest('hex'),
    apply: async () => {
      created += (await manageScheduleIndexes(db, 'create')).created;
    },
  };
  const scheduleRecord = await store.find(scheduleMigration.id);
  if (scheduleRecord)
    assertMigrationChecksum(scheduleMigration, scheduleRecord);
  else if (mode === 'verify')
    throw new IndexDeploymentError(
      `Missing migration record: ${scheduleMigration.id}.`,
    );
  else await recordMigration(store, scheduleMigration, appliedBy);
  const schedules = await manageScheduleIndexes(db, 'verify');

  const scheduleBaseline = staffBaseline + schedules.verified;
  if (scope === 'schedule-baseline')
    return { created, verified: scheduleBaseline };
  const appointmentMigration: Migration = {
    id: '0006-appointment-slot-indexes',
    checksum: createHash('sha256')
      .update(JSON.stringify(appointmentIndexManifest()))
      .digest('hex'),
    apply: async () => {
      created += (await manageAppointmentIndexes(db, 'create')).created;
    },
  };
  const appointmentRecord = await store.find(appointmentMigration.id);
  if (appointmentRecord)
    assertMigrationChecksum(appointmentMigration, appointmentRecord);
  else if (mode === 'verify')
    throw new IndexDeploymentError(
      'Missing migration record: ' + appointmentMigration.id,
    );
  else await recordMigration(store, appointmentMigration, appliedBy);
  const appointments = await manageAppointmentIndexes(db, 'verify');
  const appointmentBaseline = scheduleBaseline + appointments.verified;
  if (scope === 'appointment-baseline')
    return { created, verified: appointmentBaseline };
  const paymentMigration: Migration = {
    id: '0007-payments-provider-events',
    checksum: createHash('sha256')
      .update(JSON.stringify(paymentIndexManifest()))
      .digest('hex'),
    apply: async () => {
      created += (await managePaymentIndexes(db, 'create')).created;
    },
  };
  const paymentRecord = await store.find(paymentMigration.id);
  if (paymentRecord) assertMigrationChecksum(paymentMigration, paymentRecord);
  else if (mode === 'verify')
    throw new IndexDeploymentError(
      'Missing migration record: ' + paymentMigration.id,
    );
  else await recordMigration(store, paymentMigration, appliedBy);
  const payments = await managePaymentIndexes(db, 'verify');
  return { created, verified: appointmentBaseline + payments.verified };
}
