import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongoSchema, Types } from 'mongoose';
import type { ClientSession, Connection } from 'mongoose';
import { catalogueSlug, isImageUrl } from '../services/service.schema';

export const staffProfileStatuses = ['PENDING', 'ACTIVE', 'INACTIVE'] as const;
export const assignmentLimit = 100;
export const validDuration = (minutes: number) =>
  Number.isInteger(minutes) &&
  minutes >= 15 &&
  minutes <= 480 &&
  minutes % 15 === 0;

@Schema({ strict: 'throw', timestamps: true })
export class StaffAssignment {
  _id!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  serviceId!: Types.ObjectId;
  @Prop({ required: true, validate: validDuration })
  durationMinutes!: number;
  @Prop({ default: true })
  isActive!: boolean;
  @Prop({ type: Date, default: null })
  deactivatedAt!: Date | null;
  @Prop({ default: 1, min: 1, validate: Number.isSafeInteger })
  version!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

@Schema({
  collection: 'staffProfiles',
  strict: 'throw',
  timestamps: true,
  autoCreate: false,
  autoIndex: false,
})
export class StaffProfile {
  _id!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true, immutable: true })
  businessId!: Types.ObjectId;
  @Prop({ required: true, match: catalogueSlug, minlength: 2, maxlength: 80 })
  slug!: string;
  @Prop({ required: true, trim: true, minlength: 2, maxlength: 120 })
  displayName!: string;
  @Prop({ type: String, default: '', maxlength: 2000 })
  bio!: string;
  @Prop({
    type: [String],
    default: [],
    validate: (items: string[]) =>
      items.length <= 20 &&
      new Set(items).size === items.length &&
      items.every(
        (item) => item.length > 0 && item.length <= 80 && item.trim() === item,
      ),
  })
  specialties!: string[];
  @Prop({
    type: [SchemaFactory.createForClass(StaffAssignment)],
    default: [],
    validate: (items: StaffAssignment[]) =>
      items.length <= assignmentLimit &&
      new Set(items.map(({ serviceId }) => serviceId.toHexString())).size ===
        items.length,
  })
  serviceAssignments!: StaffAssignment[];
  @Prop({
    type: String,
    default: null,
    validate: (url: string | null) => url === null || isImageUrl(url),
  })
  imageUrl!: string | null;
  @Prop({ type: Number, default: 0, min: 0, validate: Number.isSafeInteger })
  sortOrder!: number;
  @Prop({ type: String, enum: staffProfileStatuses, default: 'PENDING' })
  status!: (typeof staffProfileStatuses)[number];
  @Prop({ type: Date, default: null })
  deactivatedAt!: Date | null;
  @Prop({ type: Number, default: 1, min: 1, validate: Number.isSafeInteger })
  version!: number;
  @Prop({ type: Number, default: 1 })
  schemaVersion!: number;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true, immutable: true })
  createdByUserId!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  updatedByUserId!: Types.ObjectId;
  createdAt!: Date;
  updatedAt!: Date;
}

export const StaffProfileSchema = SchemaFactory.createForClass(StaffProfile);
StaffProfileSchema.index(
  { businessId: 1, slug: 1 },
  { name: 'staff_business_slug_unique', unique: true },
);
StaffProfileSchema.index(
  { businessId: 1, status: 1, sortOrder: 1, _id: 1 },
  { name: 'staff_business_status_order' },
);
StaffProfileSchema.index(
  { businessId: 1, 'serviceAssignments.serviceId': 1, status: 1 },
  { name: 'staff_business_assignment_status' },
);

export async function lockPendingProfile(
  connection: Connection,
  businessId: Types.ObjectId,
  id: Types.ObjectId,
  session: ClientSession,
  activateBy?: Types.ObjectId,
) {
  const result = await connection
    .model<StaffProfile>(StaffProfile.name)
    .updateOne(
      { _id: id, businessId, status: 'PENDING' },
      activateBy
        ? {
            $set: { status: 'ACTIVE', updatedByUserId: activateBy },
            $inc: { version: 1, __v: 1 },
          }
        : { $inc: { __v: 1 } },
      { session, timestamps: Boolean(activateBy) },
    )
    .exec();
  return result.matchedCount === 1;
}
