import { jest } from '@jest/globals';
import type { ClientSession, Connection } from 'mongoose';
import { Types } from 'mongoose';
import { verifyPassword } from './auth.crypto';
import { issueRecoverySet, recordFactorFailure } from './auth-state';

describe('Phase 5 recovery state', () => {
  it('issues one set of ten canonical, independently salted codes (P5-05)', async () => {
    const factor = new Types.ObjectId();
    const { recoveryCodes, records } = await issueRecoverySet(
      new Types.ObjectId(),
      factor,
    );
    expect(new Set(recoveryCodes).size).toBe(10);
    expect(
      recoveryCodes.every(
        (code) => Buffer.from(code, 'base64url').length === 16,
      ),
    ).toBe(true);
    expect(new Set(records.map((row) => row.codeHash.split('$')[4])).size).toBe(
      10,
    );
    expect(new Set(records.map((row) => row.setId.toHexString())).size).toBe(1);
    expect(
      records.every(
        (row) => row.status === 'ACTIVE' && row.totpCredentialId.equals(factor),
      ),
    ).toBe(true);
    await expect(
      verifyPassword(records[0].codeHash, recoveryCodes[0]),
    ).resolves.toBe(true);
    await expect(
      verifyPassword(records[1].codeHash, recoveryCodes[0]),
    ).resolves.toBe(false);
  });

  it('prunes the exact window boundary, blocks at ten and starts fresh after expiry (P5-11)', async () => {
    const at = new Date(1_800_000_000_000);
    const factorId = new Types.ObjectId();
    const tx = {} as ClientSession;
    const state = {
      blockedUntil: null as Date | null,
      get: jest.fn(() => [
        new Date(+at - 900_000),
        ...Array.from({ length: 9 }, (_, index) => new Date(+at - index - 1)),
      ]),
    };
    const updateOne = jest.fn();
    const model = {
      findOne: () => ({
        session: () => ({ exec: () => Promise.resolve(state) }),
      }),
      updateOne,
    };
    const connection = { model: () => model } as unknown as Connection;
    await recordFactorFailure(connection, factorId, at, tx);
    expect(updateOne).toHaveBeenLastCalledWith(
      { _id: factorId, status: 'ACTIVE' },
      {
        $set: {
          recentFailureTimes: [...state.get().slice(1), at],
          failureCount: 10,
          blockedUntil: new Date(+at + 900_000),
        },
      },
      { session: tx },
    );
    state.blockedUntil = new Date(+at + 900_000);
    await recordFactorFailure(
      connection,
      factorId,
      new Date(+at + 899_999),
      tx,
    );
    expect(updateOne).toHaveBeenCalledTimes(1);
    await recordFactorFailure(connection, factorId, state.blockedUntil, tx);
    expect(updateOne).toHaveBeenLastCalledWith(
      { _id: factorId, status: 'ACTIVE' },
      {
        $set: {
          recentFailureTimes: [state.blockedUntil],
          failureCount: 1,
          blockedUntil: null,
        },
      },
      { session: tx },
    );
  });
});
