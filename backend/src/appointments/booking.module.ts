import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { RateLimitModule } from '../rate-limit/rate-limit.module';
import { BookingService } from './booking.service';
import { AppointmentManagementService } from './appointment-management.service';
import { AppointmentManagementController } from './appointment-management.controller';
import {
  AssistedBookingController,
  BookingRateGuard,
  OptionalBookingSessionGuard,
  PublicBookingController,
} from './booking.controller';
@Module({
  imports: [AuthModule, RateLimitModule],
  controllers: [
    PublicBookingController,
    AssistedBookingController,
    AppointmentManagementController,
  ],
  providers: [
    BookingService,
    BookingRateGuard,
    OptionalBookingSessionGuard,
    AppointmentManagementService,
  ],
})
export class BookingModule {}
