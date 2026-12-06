import { Body, Controller, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsEmail } from 'class-validator';
import type { Request, Response } from 'express';
import request from 'supertest';
import {
  createAuthValidationPipe,
  normalizeAuthEmail,
} from '../src/auth/auth.validation';
import { parseAuthRatePolicies } from '../src/rate-limit/rate-limit.config';
import { RateLimitService } from '../src/rate-limit/rate-limit.service';

class ExampleInput {
  @IsEmail()
  email!: string;
}

@Controller('rate-limit-fixture')
class ExampleController {
  constructor(private readonly limiter: RateLimitService) {}

  @Post()
  async run(
    @Body(createAuthValidationPipe()) body: ExampleInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.limiter.enforce(
      'login',
      req,
      res,
      normalizeAuthEmail(body.email),
    );
    return { accepted: true };
  }
}

describe('Auth foundation over HTTP (covers AC-12, AC-13)', () => {
  async function createApp(trust: string[] | false) {
    const policy = parseAuthRatePolicies(
      '{"login":{"ipLimit":1,"accountLimit":1}}',
    );
    const counts = new Map<string, number>();
    const limiter = new RateLimitService(
      {
        admit: (bucket) => {
          const key = [
            bucket.purpose,
            bucket.keyHash.toString('hex'),
            bucket.windowStartedAt.getTime(),
          ].join(':');
          const count = counts.get(key) ?? 0;
          if (count >= bucket.limit) return Promise.resolve(false);
          counts.set(key, count + 1);
          return Promise.resolve(true);
        },
      },
      new ConfigService({
        AUTH_RATE_LIMIT_POLICIES: policy,
        AUTH_RATE_LIMIT_HMAC_KEY: Buffer.alloc(32, 2),
      }),
    );
    const module = await Test.createTestingModule({
      controllers: [ExampleController],
      providers: [{ provide: RateLimitService, useValue: limiter }],
    }).compile();
    const app = module.createNestApplication<NestExpressApplication>();
    app.set('trust proxy', trust);
    app.setGlobalPrefix('api/v1');
    await app.init();
    return app;
  }

  it('ignores forwarded addresses from an untrusted peer and returns Retry-After', async () => {
    const app = await createApp(false);
    try {
      const post = (ip: string, email: string) =>
        request(app.getHttpServer())
          .post('/api/v1/rate-limit-fixture')
          .set('X-Forwarded-For', ip)
          .send({ email });
      await post('192.0.2.1', 'first@example.com').expect(201);
      const response = await post('203.0.113.2', 'second@example.com').expect(
        429,
      );
      expect(Number(response.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(60);
      expect(response.body).toMatchObject({ code: 'AUTH_RATE_LIMITED' });
    } finally {
      await app.close();
    }
  });

  it('resolves trusted ingress while enforcing an account limit across IP networks', async () => {
    const app = await createApp(['127.0.0.1/32', '::1/128']);
    try {
      const post = (ip: string, body: object) =>
        request(app.getHttpServer())
          .post('/api/v1/rate-limit-fixture')
          .set('X-Forwarded-For', ip)
          .send(body);
      await post('192.0.2.1', { email: 'owner@example.com' }).expect(201);
      await post('203.0.113.2', { email: 'OWNER@example.com' }).expect(429);
      await post('198.51.100.2', { email: 'other@example.com' }).expect(201);
      const invalid = await post('198.51.100.2', {
        email: 'other@example.com',
        password: 'canary-credential',
      }).expect(400);
      expect(invalid.text).not.toContain('canary-credential');
    } finally {
      await app.close();
    }
  });
});
