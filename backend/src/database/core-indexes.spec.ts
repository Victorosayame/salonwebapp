import { jest } from '@jest/globals';
import type { Connection } from 'mongoose';

import {
  indexDifferences,
  indexFailure,
  manageCoreIndexes,
  manageAuthIndexes,
} from './core-indexes';

describe('controlled index deployment', () => {
  const expected = {
    name: 'membership_business_staff_unique',
    key: { businessId: 1, staffProfileId: 1 },
    unique: true,
    partialFilterExpression: { staffProfileId: { $type: 'objectId' } },
  };

  it('checks key order, uniqueness and partial filter options', () => {
    expect(indexDifferences(expected, { ...expected })).toEqual([]);
    expect(
      indexDifferences(expected, {
        ...expected,
        key: { staffProfileId: 1, businessId: 1 },
        unique: false,
        partialFilterExpression: { staffProfileId: { $type: 'string' } },
      }),
    ).toEqual(['ordered keys', 'unique', 'partial filter']);
  });

  it('treats an absent collection as missing and verifies without writing', async () => {
    const createIndex = jest.fn();
    const db = {
      collection: () => ({
        indexes: () =>
          Promise.reject(
            Object.assign(new Error('Namespace not found'), { code: 26 }),
          ),
        createIndex,
      }),
    } as unknown as NonNullable<Connection['db']>;

    await expect(manageCoreIndexes(db, 'verify')).rejects.toThrow(
      'Missing indexes',
    );
    expect(createIndex).not.toHaveBeenCalled();
  });

  it('rejects a known conflict before creating any missing index', async () => {
    const createIndex = jest.fn();
    const db = {
      collection: (name: string) => ({
        indexes: () =>
          Promise.resolve(
            name === 'memberships' ? [{ ...expected, unique: false }] : [],
          ),
        createIndex,
      }),
    } as unknown as NonNullable<Connection['db']>;

    await expect(manageCoreIndexes(db, 'create')).rejects.toThrow(
      expected.name,
    );
    expect(createIndex).not.toHaveBeenCalled();
  });

  it('describes duplicate data without exposing the database error text', () => {
    const error = indexFailure(
      { code: 11000, message: 'duplicate key for private@example.test' },
      'users.user_email_unique',
    );
    expect(error.message).toContain('Duplicate data');
    expect(error.message).toContain('users.user_email_unique');
    expect(error.message).not.toContain('private@example.test');
  });

  it('recognizes an exact named partial sibling and reports only the other index missing (AC-15)', async () => {
    const db = {
      collection: (name: string) => ({
        indexes: () =>
          Promise.resolve(
            name === 'totpCredentials'
              ? [
                  {
                    name: 'auth_totp_pending_user_unique',
                    key: { userId: 1 },
                    unique: true,
                    partialFilterExpression: { status: 'PENDING' },
                  },
                ]
              : [],
          ),
      }),
    } as unknown as NonNullable<Connection['db']>;
    await expect(manageAuthIndexes(db, 'verify')).rejects.toThrow(
      /Missing indexes:.*auth_totp_active_user_unique/,
    );
  });
});
