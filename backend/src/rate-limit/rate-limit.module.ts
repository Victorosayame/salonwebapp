import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { MongoRateLimitStore } from './mongo-rate-limit.store';
import { rateLimitModel, RateLimitSchema } from './rate-limit.schema';
import { RateLimitService } from './rate-limit.service';
import { RATE_LIMIT_STORE } from './rate-limit.store';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: rateLimitModel, schema: RateLimitSchema },
    ]),
  ],
  providers: [
    { provide: RATE_LIMIT_STORE, useClass: MongoRateLimitStore },
    RateLimitService,
  ],
  exports: [RateLimitService],
})
export class RateLimitModule {}
