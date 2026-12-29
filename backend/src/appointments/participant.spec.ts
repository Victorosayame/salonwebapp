import { jest } from '@jest/globals';
import { Types, type Connection, type ClientSession } from 'mongoose';
import { AppointmentRepository } from './appointment.repository';

describe('appointment tenant boundary', () => {
  it('rejects foreign references and uses the trusted tenant on every lookup', async () => {
    const findOne = jest.fn<() => Promise<unknown>>().mockResolvedValue(null);
    const countDocuments = jest
      .fn<() => Promise<number>>()
      .mockResolvedValue(0);
    const connection = {
      model: jest.fn(),
      db: { collection: jest.fn(() => ({ findOne, countDocuments })) },
    } as unknown as Connection;
    const repository = new AppointmentRepository(connection);
    const businessId = new Types.ObjectId();
    const session = { inTransaction: () => true } as ClientSession;
    await expect(
      repository.assertParticipants(
        businessId,
        new Types.ObjectId(),
        [new Types.ObjectId()],
        null,
        session,
      ),
    ).rejects.toThrow('Invalid tenant participants');
    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({ businessId }),
      { session },
    );
    expect(countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ businessId }),
      { session },
    );
  });
});
