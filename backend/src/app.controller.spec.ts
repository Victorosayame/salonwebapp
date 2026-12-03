import { jest } from '@jest/globals';
import { ServiceUnavailableException } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';

describe('AppController', () => {
  let appController: AppController;
  const ping = jest.fn<() => Promise<{ ok: number }>>();

  const mockConnection = {
    readyState: 1,
    db: {
      admin: jest.fn(() => ({ ping })),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockConnection.readyState = 1;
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

      expect(mockConnection.db.admin).toHaveBeenCalled();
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
  });
});
