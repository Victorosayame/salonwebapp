import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuthModule } from '../auth/auth.module';
import { StaffModule } from '../staff/staff.module';
import { SchedulingController } from './scheduling.controller';
import { SchedulingService } from './scheduling.service';
import { StaffSchedule, StaffScheduleSchema } from './staff-schedule.schema';

@Module({
  imports: [
    AuthModule,
    StaffModule,
    MongooseModule.forFeature([
      { name: StaffSchedule.name, schema: StaffScheduleSchema },
    ]),
  ],
  controllers: [SchedulingController],
  providers: [SchedulingService],
  exports: [SchedulingService],
})
export class SchedulingModule {}
