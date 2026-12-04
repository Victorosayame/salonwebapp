import { jest } from '@jest/globals';
import { type Connection } from 'mongoose';

import { runTransactionWithRetry } from './transaction';

describe('runTransactionWithRetry', () => {
  it('supports transactional commands that return void', async () => {
    const work = jest.fn(() => Promise.resolve());
    const endSession = jest.fn(() => Promise.resolve());
    const connection = {
      startSession: jest.fn(() =>
        Promise.resolve({
          withTransaction: (callback: () => Promise<void>) => callback(),
          endSession,
        }),
      ),
    } as unknown as Connection;

    await expect(
      runTransactionWithRetry(connection, work),
    ).resolves.toBeUndefined();
    expect(work).toHaveBeenCalledTimes(1);
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it('propagates an uncertain result without replaying the transaction', async () => {
    const error = new Error('Commit outcome unknown');
    const endSession = jest.fn(() => Promise.resolve());
    const connection = {
      startSession: jest.fn(() =>
        Promise.resolve({
          withTransaction: () => Promise.reject(error),
          endSession,
        }),
      ),
    } as unknown as Connection;

    await expect(
      runTransactionWithRetry(connection, () => Promise.resolve('committed')),
    ).rejects.toBe(error);
    expect(endSession).toHaveBeenCalledTimes(1);
  });
});
