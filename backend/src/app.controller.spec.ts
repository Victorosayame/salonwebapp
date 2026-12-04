import { jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;
  const ping = jest.fn<() => Promise<{ ok: number }>>();

  const mockDb = {
    admin: jest.fn(() => ({ ping })),
    collection: () => ({ insertOne: jest.fn(() => Promise.resolve()) }),
  };
  const mockConnection = {
    readyState: 1,
    db: mockDb as typeof mockDb | undefined,
    startSession: jest.fn(() =>
      Promise.resolve({
        startTransaction: jest.fn(),
        abortTransaction: jest.fn(() => Promise.resolve()),
        endSession: jest.fn(() => Promise.resolve()),
      }),
    ),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockConnection.readyState = 1;
    mockConnection.db = mockDb;
    ping.mockResolvedValue({ ok: 1 });

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: getConnectionToken(),
          useValue: mockConnection,
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
    await app.init();
  });

  describe('health', () => {
    it('returns healthy API and database information (covers: AC-1, AC-2, AC-3)', async () => {
      const result = await appController.getHealth();

      expect(result).toMatchObject({
        status: 'ok',
        service: 'salon-api',
        database: 'connected',
      });
      expect(typeof result.timestamp).toBe('string');

      expect(mockDb.admin).toHaveBeenCalled();
      expect(ping).toHaveBeenCalled();
    });

    it('reports the database as unavailable when disconnected (covers: AC-3)', async () => {
      mockConnection.readyState = 0;

      const result = appController.getHealth();

      await expect(result).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(result).rejects.toMatchObject({
        response: {
          status: 'error',
          service: 'salon-api',
          database: 'disconnected',
        },
      });

      expect(ping).not.toHaveBeenCalled();
    });

    it('reports the database as unavailable when ping fails (covers: AC-3)', async () => {
      ping.mockRejectedValue(new Error('Database unavailable'));

      const result = appController.getHealth();

      await expect(result).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(result).rejects.toMatchObject({
        response: {
          status: 'error',
          service: 'salon-api',
          database: 'disconnected',
        },
      });
    });

    it('reports a missing database handle as unavailable', async () => {
      mockConnection.db = undefined;
      await expect(appController.getHealth()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });
});
