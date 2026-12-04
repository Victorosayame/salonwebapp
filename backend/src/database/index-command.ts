import 'reflect-metadata';
import mongoose from 'mongoose';

import { IndexDeploymentError } from './core-indexes';
import { probeTransactions } from './migration-record';
import { deployDatabaseIndexes } from './migrations';

async function main() {
  const mode = process.argv[2];
  const uri = process.env.MONGODB_INDEX_URI;
  const expectedDatabase = process.env.MONGODB_INDEX_DATABASE;

  if (mode !== 'create' && mode !== 'verify' && mode !== 'probe') {
    throw new IndexDeploymentError('Choose create, verify or probe.');
  }
  if (
    !uri ||
    !expectedDatabase ||
    ['admin', 'local', 'config', 'test'].includes(expectedDatabase)
  ) {
    throw new IndexDeploymentError(
      'Set MONGODB_INDEX_URI and MONGODB_INDEX_DATABASE for the intended database.',
    );
  }

  const connection = mongoose.createConnection(uri, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10_000,
  });
  try {
    await connection.asPromise();
    if (!connection.db || connection.db.databaseName !== expectedDatabase) {
      throw new IndexDeploymentError(
        'The URI database does not match MONGODB_INDEX_DATABASE.',
      );
    }
    if (mode === 'probe' || mode === 'create') {
      try {
        await probeTransactions(connection);
      } catch {
        throw new IndexDeploymentError(
          'MongoDB transaction readiness probe failed.',
        );
      }
    }
    if (mode === 'probe') {
      console.log('MongoDB transactional write and abort succeeded.');
      return;
    }
    const { created, verified } = await deployDatabaseIndexes(
      connection.db,
      mode,
      process.env.MONGODB_MIGRATION_ACTOR ?? 'index-deployment',
    );
    console.log(`Verified ${verified} required indexes. Created ${created}.`);
  } finally {
    await connection.close();
  }
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof IndexDeploymentError
      ? error.message
      : 'Could not complete the index command. Check the database configuration, connectivity and permissions.',
  );
  process.exitCode = 1;
});
