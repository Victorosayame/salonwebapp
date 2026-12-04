import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { type HydratedDocument, type Types } from 'mongoose';

import { UserStatus } from '../core/core.enums';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;
const ARGON2ID_PATTERN = /^\$argon2id\$/;

export function normalizeNigerianPhone(value: string): string {
  const phone = parsePhoneNumberFromString(value, {
    defaultCountry: 'NG',
    extract: false,
  });

  if (!phone?.isValid()) {
    throw new Error(
      'Phone number must be a valid Nigerian or international number.',
    );
  }

  return phone.number;
}

@Schema({
  collection: 'users',
  strict: 'throw',
  timestamps: true,
  autoCreate: false,
})
export class User {
  _id!: Types.ObjectId;

  @Prop({ required: true, trim: true, minlength: 2, maxlength: 120 })
  displayName!: string;

  @Prop({
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 254,
    match: EMAIL_PATTERN,
    default: null,
  })
  emailNormalized!: string | null;

  @Prop({ type: String, trim: true, match: E164_PATTERN, default: null })
  phoneE164!: string | null;

  @Prop({ type: String, match: ARGON2ID_PATTERN, default: null, select: false })
  passwordHash!: string | null;

  @Prop({
    type: String,
    required: true,
    enum: UserStatus,
    default: UserStatus.Active,
  })
  status!: UserStatus;

  @Prop({ type: Date, default: null })
  emailVerifiedAt!: Date | null;

  @Prop({ type: Date, default: null })
  phoneVerifiedAt!: Date | null;

  @Prop({ type: Date, default: null })
  lastLoginAt!: Date | null;

  @Prop({ required: true, min: 1, validate: Number.isInteger, default: 1 })
  schemaVersion!: number;

  createdAt!: Date;
  updatedAt!: Date;
}

export type UserDocument = HydratedDocument<User>;
export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.pre('validate', function normalizeIdentity() {
  if (typeof this.emailNormalized === 'string') {
    this.emailNormalized = this.emailNormalized.trim().toLowerCase();
  }

  if (typeof this.phoneE164 === 'string') {
    this.phoneE164 = normalizeNigerianPhone(this.phoneE164);
  }

  if (!this.emailNormalized && !this.phoneE164) {
    this.invalidate(
      'emailNormalized',
      'At least one email address or phone number is required.',
    );
  }
});

UserSchema.index(
  { emailNormalized: 1 },
  {
    unique: true,
    name: 'user_email_unique',
    partialFilterExpression: { emailNormalized: { $type: 'string' } },
  },
);
UserSchema.index(
  { phoneE164: 1 },
  {
    unique: true,
    name: 'user_phone_unique',
    partialFilterExpression: { phoneE164: { $type: 'string' } },
  },
);
UserSchema.index(
  { status: 1, createdAt: -1 },
  { name: 'user_status_created_at' },
);
