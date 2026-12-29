import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongoSchema, Types } from 'mongoose';
import type { StaffException, WeeklyDay } from './working-time';

@Schema({ _id: false, strict: 'throw' })
class Interval {
  @Prop({ type: String, required: true })
  start!: string;
  @Prop({ type: String, required: true })
  end!: string;
}
const interval = SchemaFactory.createForClass(Interval);

@Schema({ _id: false, strict: 'throw' })
class WeekDay {
  @Prop({ type: Number, required: true })
  isoWeekday!: number;
  @Prop({ type: [interval], required: true, default: [] })
  intervals!: Interval[];
}
const weekDay = SchemaFactory.createForClass(WeekDay);

@Schema({ _id: false, strict: 'throw' })
class Exception {
  @Prop({ type: String, required: true })
  date!: string;
  @Prop({
    type: String,
    required: true,
    enum: ['DAY_OFF', 'CUSTOM_HOURS', 'TIME_OFF'],
  })
  kind!: StaffException['kind'];
  @Prop({ type: [interval], required: true, default: [] })
  intervals!: Interval[];
  @Prop({ type: String, maxlength: 240 })
  reason?: string;
}
const exception = SchemaFactory.createForClass(Exception);

@Schema({
  collection: 'staffSchedules',
  strict: 'throw',
  timestamps: true,
  autoCreate: false,
  autoIndex: false,
})
export class StaffSchedule {
  _id!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true, immutable: true })
  businessId!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true, immutable: true })
  staffProfileId!: Types.ObjectId;
  @Prop({ type: String, required: true })
  timezone!: string;
  @Prop({ type: [weekDay], required: true })
  weeklyRules!: WeeklyDay[];
  @Prop({ type: [weekDay], required: true })
  breaks!: WeeklyDay[];
  @Prop({ type: [exception], required: true, default: [] })
  exceptions!: StaffException[];
  @Prop({ type: String, required: true })
  effectiveFromLocalDate!: string;
  @Prop({ type: Number, default: 1, min: 1, validate: Number.isSafeInteger })
  version!: number;
  @Prop({ type: Number, default: 0, min: 0, validate: Number.isSafeInteger })
  reservationFence!: number;
  @Prop({ type: Number, default: 1 })
  schemaVersion!: number;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true, immutable: true })
  createdByUserId!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  updatedByUserId!: Types.ObjectId;
  createdAt!: Date;
  updatedAt!: Date;
}
export const StaffScheduleSchema = SchemaFactory.createForClass(StaffSchedule);
StaffScheduleSchema.index(
  { businessId: 1, staffProfileId: 1 },
  { name: 'schedule_business_staff_unique', unique: true },
);
