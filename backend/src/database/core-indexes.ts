import { AppointmentSchema } from '../appointments/appointment.schema';
import { ReservationSchema } from '../appointments/reservation.schema';
import { isDeepStrictEqual } from 'node:util';
import type { Connection, Schema } from 'mongoose';

import { BusinessSchema } from '../businesses/business.schema';
import { MembershipSchema } from '../memberships/membership.schema';
import { UserSchema } from '../users/user.schema';
import { MigrationRecordSchema } from './migration-record';
import { authModels } from '../auth/auth.schemas';
import { RateLimitSchema } from '../rate-limit/rate-limit.schema';
import { CatalogueServiceSchema } from '../services/service.schema';
import { StaffProfileSchema } from '../staff/staff-profile.schema';
import { StaffScheduleSchema } from '../scheduling/staff-schedule.schema';

type Database = NonNullable<Connection['db']>;
type IndexMode = 'create' | 'verify';
type IndexKeys = Record<string, unknown>;

interface IndexDefinition {
  name?: string;
  key: IndexKeys;
  unique?: boolean;
  partialFilterExpression?: unknown;
  sparse?: boolean;
  hidden?: boolean;
  expireAfterSeconds?: number;
  collation?: unknown;
}

const schemas = [BusinessSchema, UserSchema, MembershipSchema];
const authSchemas = [
  ...authModels.map(({ schema }) => schema),
  RateLimitSchema,
];

export class IndexDeploymentError extends Error {}

export function declaredIndexes(schema: Schema) {
  return schema.indexes().map(([key, options]) => {
    if (!options.name) {
      throw new IndexDeploymentError(
        'Every managed index needs an explicit name.',
      );
    }
    const orderedKeys = Object.entries(key).map(
      ([field, direction]): [string, 1 | -1] => {
        if (direction !== 1 && direction !== -1) {
          throw new IndexDeploymentError(
            `Unsupported index key direction for ${options.name}.`,
          );
        }
        return [field, direction];
      },
    );
    return {
      key,
      orderedKeys,
      options: { ...options, unique: Boolean(options.unique) },
      name: options.name,
    };
  });
}

type PendingIndex = ReturnType<typeof declaredIndexes>[number] & {
  collection: ReturnType<Database['collection']>;
  target: string;
};

type ServerIndexes = Awaited<
  ReturnType<ReturnType<Database['collection']>['indexes']>
>;

function sameKeys(left: IndexKeys, right: IndexKeys): boolean {
  return isDeepStrictEqual(Object.entries(left), Object.entries(right));
}

export function indexDifferences(
  expected: IndexDefinition,
  actual: IndexDefinition,
): string[] {
  return [
    expected.name !== actual.name && 'name',
    !sameKeys(expected.key, actual.key) && 'ordered keys',
    Boolean(expected.unique) !== Boolean(actual.unique) && 'unique',
    !isDeepStrictEqual(
      expected.partialFilterExpression,
      actual.partialFilterExpression,
    ) && 'partial filter',
    Boolean(expected.sparse) !== Boolean(actual.sparse) && 'sparse',
    Boolean(expected.hidden) !== Boolean(actual.hidden) && 'hidden',
    expected.expireAfterSeconds !== actual.expireAfterSeconds && 'expiry',
    !isDeepStrictEqual(expected.collation, actual.collation) && 'collation',
  ].filter((value): value is string => typeof value === 'string');
}

function errorCode(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'number' ? error.code : undefined;
  }
}

export function indexFailure(
  error: unknown,
  target: string,
): IndexDeploymentError {
  switch (errorCode(error)) {
    case 11000:
      return new IndexDeploymentError(
        `Duplicate data prevents creating ${target}. Review and resolve conflicting records before retrying.`,
      );
    case 85:
    case 86:
      return new IndexDeploymentError(
        `Conflicting index definition for ${target}. Review existing indexes before retrying.`,
      );
    default:
      return new IndexDeploymentError(
        `MongoDB index operation failed for ${target} (code ${errorCode(error) ?? 'unavailable'}). Check connectivity and permissions.`,
      );
  }
}

async function inspectIndexes(db: Database, selectedSchemas: Schema[]) {
  const missing: PendingIndex[] = [];
  const conflicts: string[] = [];
  let verified = 0;

  for (const schema of selectedSchemas) {
    const collectionName = schema.get('collection') as string;
    const collection = db.collection(collectionName);
    const indexes: ServerIndexes = await collection
      .indexes()
      .catch((error: unknown): ServerIndexes => {
        if (errorCode(error) === 26) return [];
        throw indexFailure(error, collectionName);
      });

    const declared = declaredIndexes(schema);
    for (const expected of declared) {
      const { key, options, name } = expected;
      const target = `${collectionName}.${name}`;
      const actual =
        indexes.find((index) => index.name === name) ??
        indexes.find(
          (index) =>
            sameKeys(key, index.key) &&
            !declared.some(
              (sibling) =>
                sibling.name !== name &&
                sibling.name === index.name &&
                indexDifferences(
                  { ...sibling.options, key: sibling.key, name: sibling.name },
                  index,
                ).length === 0,
            ),
        );

      if (!actual) {
        missing.push({ ...expected, collection, target });
        continue;
      }
      const differences = indexDifferences({ ...options, key, name }, actual);
      if (differences.length) {
        conflicts.push(
          `${target} conflicts with an existing index (${differences.join(', ')}).`,
        );
      } else {
        verified += 1;
      }
    }
  }
  return { missing, conflicts, verified };
}

export async function manageIndexes(
  db: Database,
  mode: IndexMode,
  selectedSchemas: Schema[],
): Promise<{ created: number; verified: number }> {
  const current = await inspectIndexes(db, selectedSchemas);
  if (current.conflicts.length) {
    throw new IndexDeploymentError(current.conflicts.join('\n'));
  }

  if (mode === 'verify' || current.missing.length === 0) {
    if (current.missing.length) {
      throw new IndexDeploymentError(
        `Missing indexes: ${current.missing.map(({ target }) => target).join(', ')}.`,
      );
    }
    return { created: 0, verified: current.verified };
  }

  for (const { collection, orderedKeys, options, target } of current.missing) {
    try {
      await collection.createIndex(orderedKeys, options);
    } catch (error) {
      throw indexFailure(error, target);
    }
  }

  const { verified } = await manageIndexes(db, 'verify', selectedSchemas);
  return { created: current.missing.length, verified };
}

export function manageCoreIndexes(db: Database, mode: IndexMode) {
  return manageIndexes(db, mode, schemas);
}

export function manageAuthIndexes(db: Database, mode: IndexMode) {
  return manageIndexes(db, mode, authSchemas);
}

export function manageMigrationIndex(db: Database, mode: IndexMode) {
  return manageIndexes(db, mode, [MigrationRecordSchema]);
}

export function coreIndexManifest() {
  return schemas.map((schema) => ({
    collection: schema.get('collection'),
    indexes: declaredIndexes(schema),
  }));
}

export function authIndexManifest() {
  return authSchemas.map((schema) => ({
    collection: schema.get('collection'),
    indexes: declaredIndexes(schema),
  }));
}

export function manageSpec0005Indexes(db: Database, mode: IndexMode) {
  return manageIndexes(db, mode, [CatalogueServiceSchema]);
}

export function spec0005IndexManifest() {
  return [
    {
      collection: CatalogueServiceSchema.get('collection'),
      indexes: declaredIndexes(CatalogueServiceSchema),
    },
  ];
}

export function manageStaffIndexes(db: Database, mode: IndexMode) {
  return manageIndexes(db, mode, [StaffProfileSchema]);
}

export function staffIndexManifest() {
  return [
    {
      collection: StaffProfileSchema.get('collection'),
      indexes: declaredIndexes(StaffProfileSchema),
    },
  ];
}

export function manageScheduleIndexes(db: Database, mode: IndexMode) {
  return manageIndexes(db, mode, [StaffScheduleSchema]);
}

export function scheduleIndexManifest() {
  return [
    {
      collection: StaffScheduleSchema.get('collection'),
      indexes: declaredIndexes(StaffScheduleSchema),
    },
  ];
}

export function appointmentIndexManifest() {
  return [AppointmentSchema, ReservationSchema].map((schema) => ({
    collection: schema.get('collection'),
    indexes: declaredIndexes(schema),
  }));
}
export function manageAppointmentIndexes(db: Database, mode: IndexMode) {
  return manageIndexes(db, mode, [AppointmentSchema, ReservationSchema]);
}
