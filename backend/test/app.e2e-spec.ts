import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppController } from './../src/app.controller';
import { AppService } from './../src/app.service';

interface HealthResponse {
  status: 'ok' | 'error';
  service: string;
  database: 'connected' | 'disconnected';
  timestamp: string;
}

describe('Health endpoint (e2e)', () => {
  let app: INestApplication<App>;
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

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: getConnectionToken(),
          useValue: mockConnection,
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  it('returns HTTP 200 when MongoDB is connected (covers: AC-4)', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    const body = response.body as HealthResponse;

    expect(body).toEqual({
      status: 'ok',
      service: 'salon-api',
      database: 'connected',
      timestamp: body.timestamp,
    });
    expect(body.timestamp).toEqual(expect.any(String));
  });

  it('returns HTTP 503 when MongoDB is unavailable (covers: AC-4)', async () => {
    mockConnection.readyState = 0;

    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(503);

    const body = response.body as HealthResponse;

    expect(body).toEqual({
      status: 'error',
      service: 'salon-api',
      database: 'disconnected',
      timestamp: body.timestamp,
    });
    expect(body.timestamp).toEqual(expect.any(String));
  });

  afterEach(async () => {
    await app.close();
  });
});
