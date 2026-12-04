import mongoose, { type Connection } from 'mongoose';

export const migrationCollection = 'databaseMigrations';

export interface MigrationRecord {
  migrationId: string;
  checksum: string;
  appliedAt: Date;
  durationMs: number;
  appliedBy: string;
}

export const MigrationRecordSchema = new mongoose.Schema<MigrationRecord>(
  {
    migrationId: { type: String, required: true },
    checksum: { type: String, required: true },
    appliedAt: { type: Date, required: true },
    durationMs: { type: Number, required: true },
    appliedBy: { type: String, required: true },
  },
  { collection: migrationCollection },
);

MigrationRecordSchema.index(
  { migrationId: 1 },
  { name: 'database_migration_id_unique', unique: true },
);

export async function probeTransactions(connection: Connection): Promise<void> {
  const { db } = connection;
  if (!db) throw new Error('Database unavailable.');
  const session = await connection.startSession();
  try {
    session.startTransaction();
    await db.collection<MigrationRecord>(migrationCollection).insertOne(
      {
        migrationId: `probe-${new mongoose.Types.ObjectId().toHexString()}`,
        checksum: '0'.repeat(64),
        appliedAt: new Date(),
        durationMs: 0,
        appliedBy: 'transaction-probe',
      },
      { session, timeoutMS: 5_000 },
    );
    await session.abortTransaction();
  } finally {
    await session.endSession();
  }
}
