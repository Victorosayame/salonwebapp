import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { BookingService } from './booking.service';
import {
  AssistedBookingController,
  BookingRateGuard,
  OptionalBookingSessionGuard,
  PublicBookingController,
} from './booking.controller';
@Module({
  imports: [AuthModule, RateLimitModule],
  controllers: [PublicBookingController, AssistedBookingController],
  providers: [BookingService, BookingRateGuard, OptionalBookingSessionGuard],
})
export class BookingModule {}
