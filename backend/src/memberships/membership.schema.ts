import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  type HydratedDocument,
  Schema as MongooseSchema,
  Types,
} from 'mongoose';

import { MembershipRole, MembershipStatus } from '../core/core.enums';

@Schema({ _id: false, strict: 'throw' })
export class MembershipHistoryEntry {
  @Prop({
    type: MongooseSchema.Types.ObjectId,
    required: true,
    default: () => new Types.ObjectId(),
  })
  eventId!: Types.ObjectId;

  @Prop({ type: [String], enum: MembershipRole, required: true })
  previousRoles!: MembershipRole[];

  @Prop({ type: String, required: true, enum: MembershipStatus })
  previousStatus!: MembershipStatus;

  @Prop({ type: [String], enum: MembershipRole, required: true })
  nextRoles!: MembershipRole[];

  @Prop({ type: String, required: true, enum: MembershipStatus })
  nextStatus!: MembershipStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  actorUserId!: Types.ObjectId;

  @Prop({ required: true, trim: true, minlength: 2, maxlength: 80 })
  reasonCode!: string;

  @Prop({ required: true, default: () => new Date() })
  occurredAt!: Date;
}
export const MembershipHistoryEntrySchema = SchemaFactory.createForClass(
  MembershipHistoryEntry,
);

@Schema({
  collection: 'memberships',
  strict: 'throw',
  timestamps: true,
  autoCreate: false,
})
export class Membership {
  _id!: Types.ObjectId;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    required: true,
    ref: 'Business',
  })
  businessId!: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, ref: 'User' })
  userId!: Types.ObjectId;

  @Prop({
    type: [String],
    enum: MembershipRole,
    required: true,
    validate: {
      validator: (roles: MembershipRole[]) =>
        roles.length > 0 && new Set(roles).size === roles.length,
      message: 'Membership roles must contain unique values.',
    },
  })
  roles!: MembershipRole[];

  @Prop({
    type: String,
    required: true,
    enum: MembershipStatus,
    default: MembershipStatus.Invited,
  })
  status!: MembershipStatus;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  staffProfileId!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  invitedByUserId!: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  activatedAt!: Date | null;

  @Prop({ type: Date, default: null })
  revokedAt!: Date | null;

  @Prop({ type: [MembershipHistoryEntrySchema], required: true, default: [] })
  history!: MembershipHistoryEntry[];

  @Prop({ required: true, min: 1, validate: Number.isInteger, default: 1 })
  schemaVersion!: number;

  createdAt!: Date;
  updatedAt!: Date;
}

export type MembershipDocument = HydratedDocument<Membership>;
export const MembershipSchema = SchemaFactory.createForClass(Membership);

MembershipSchema.pre('validate', function validateLifecycleDates() {
  if (this.status === MembershipStatus.Active && !this.activatedAt) {
    this.invalidate(
      'activatedAt',
      'An active membership requires activatedAt.',
    );
  }

  if (this.status === MembershipStatus.Revoked && !this.revokedAt) {
    this.invalidate('revokedAt', 'A revoked membership requires revokedAt.');
  }
});

MembershipSchema.index(
  { businessId: 1, userId: 1 },
  { unique: true, name: 'membership_business_user_unique' },
);
MembershipSchema.index(
  { businessId: 1, status: 1, roles: 1 },
  { name: 'membership_business_status_roles' },
);
MembershipSchema.index(
  { businessId: 1, staffProfileId: 1 },
  {
    unique: true,
    name: 'membership_business_staff_unique',
    partialFilterExpression: { staffProfileId: { $type: 'objectId' } },
  },
);
