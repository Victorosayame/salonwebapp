import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';

import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { authModels } from './auth.schemas';

@Module({
  imports: [MongooseModule.forFeature(authModels), RateLimitModule],
})
export class AuthModule {}
