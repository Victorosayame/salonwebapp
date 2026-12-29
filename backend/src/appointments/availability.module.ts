import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { AvailabilityController } from './availability.controller';
import { AvailabilityReader } from './availability.reader';
import { AvailabilityService } from './availability.service';

@Module({
  imports: [RateLimitModule],
  controllers: [AvailabilityController],
  providers: [AvailabilityReader, AvailabilityService],
})
export class AvailabilityModule {}
