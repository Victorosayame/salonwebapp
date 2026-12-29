import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  type HydratedDocument,
  Schema as MongooseSchema,
  Types,
} from 'mongoose';

import {
  BusinessStatus,
  ConfirmationMode,
  DepositAmountType,
  DepositPolicy,
  ManualPaymentMethod,
} from '../core/core.enums';
import {
  hasUniqueCategorySlugs,
  hasValidDepositSettings,
  hasValidOpeningHours,
  isValidIanaTimezone,
} from './business.validators';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;
const HEX_COLOUR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const URL_PATTERN = /^https:\/\/.+/;

@Schema({ _id: false, strict: 'throw' })
export class BusinessAddress {
  @Prop({ type: String, trim: true, maxlength: 160, default: null })
  line1!: string | null;

  @Prop({ type: String, trim: true, maxlength: 160, default: null })
  line2!: string | null;

  @Prop({ type: String, trim: true, maxlength: 80, default: null })
  city!: string | null;

  @Prop({ type: String, trim: true, maxlength: 80, default: null })
  state!: string | null;

  @Prop({
    trim: true,
    uppercase: true,
    minlength: 2,
    maxlength: 2,
    default: 'NG',
  })
  countryCode!: string;
}
const BusinessAddressSchema = SchemaFactory.createForClass(BusinessAddress);

@Schema({ _id: false, strict: 'throw' })
export class BusinessContact {
  @Prop({ required: true, trim: true, match: E164_PATTERN })
  phoneE164!: string;

  @Prop({
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 254,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    default: null,
  })
  email!: string | null;

  @Prop({ type: String, trim: true, match: E164_PATTERN, default: null })
  whatsappE164!: string | null;

  @Prop({ type: BusinessAddressSchema, required: true, default: () => ({}) })
  address!: BusinessAddress;
}
const BusinessContactSchema = SchemaFactory.createForClass(BusinessContact);

@Schema({ _id: false, strict: 'throw' })
export class BusinessBranding {
  @Prop({
    type: String,
    trim: true,
    match: URL_PATTERN,
    maxlength: 2048,
    default: null,
  })
  logoUrl!: string | null;

  @Prop({
    type: String,
    trim: true,
    match: URL_PATTERN,
    maxlength: 2048,
    default: null,
  })
  heroImageUrl!: string | null;

  @Prop({ trim: true, match: HEX_COLOUR_PATTERN, default: '#111111' })
  primaryColour!: string;

  @Prop({ trim: true, match: HEX_COLOUR_PATTERN, default: '#C5A46D' })
  accentColour!: string;

  @Prop({ type: String, trim: true, maxlength: 160, default: null })
  tagline!: string | null;

  @Prop({ type: String, trim: true, maxlength: 2000, default: null })
  description!: string | null;
}
const BusinessBrandingSchema = SchemaFactory.createForClass(BusinessBranding);

@Schema({ strict: 'throw' })
export class ServiceCategory {
  @Prop({ type: String, trim: true, maxlength: 500, default: '' })
  description!: string;

  @Prop({ type: Date, default: null })
  deactivatedAt!: Date | null;

  @Prop({ type: Number, default: 1, min: 1, validate: Number.isSafeInteger })
  version!: number;

  @Prop({
    type: MongooseSchema.Types.ObjectId,
    default: () => new Types.ObjectId(),
  })
  _id!: Types.ObjectId;

  @Prop({ required: true, trim: true, minlength: 2, maxlength: 80 })
  name!: string;

  @Prop({
    required: true,
    trim: true,
    lowercase: true,
    minlength: 2,
    maxlength: 80,
    match: SLUG_PATTERN,
  })
  slug!: string;

  @Prop({ required: true, min: 0, validate: Number.isInteger })
  sortOrder!: number;

  @Prop({ required: true, default: true })
  isActive!: boolean;
}
const ServiceCategorySchema = SchemaFactory.createForClass(ServiceCategory);

@Schema({ _id: false, strict: 'throw' })
export class LocalTimeInterval {
  @Prop({ required: true, trim: true })
  start!: string;

  @Prop({ required: true, trim: true })
  end!: string;
}
const LocalTimeIntervalSchema = SchemaFactory.createForClass(LocalTimeInterval);

@Schema({ _id: false, strict: 'throw' })
export class OpeningDay {
  @Prop({ required: true, min: 1, max: 7, validate: Number.isInteger })
  isoWeekday!: number;

  @Prop({ type: [LocalTimeIntervalSchema], required: true, default: [] })
  intervals!: LocalTimeInterval[];
}
const OpeningDaySchema = SchemaFactory.createForClass(OpeningDay);

@Schema({ _id: false, strict: 'throw' })
export class BusinessClosure {
  @Prop({ type: String, required: true })
  date!: string;

  @Prop({ type: [LocalTimeIntervalSchema], required: true, default: [] })
  intervals!: LocalTimeInterval[];
}

const BusinessClosureSchema = SchemaFactory.createForClass(BusinessClosure);

@Schema({ _id: false, strict: 'throw' })
export class BookingSettings {
  @Prop({
    type: String,
    required: true,
    enum: ConfirmationMode,
    default: ConfirmationMode.Manual,
  })
  confirmationMode!: ConfirmationMode;

  @Prop({ type: Number, required: true, min: 15, max: 15, default: 15 })
  slotIntervalMinutes!: 15;

  @Prop({ required: true, min: 0, validate: Number.isInteger, default: 0 })
  minimumNoticeMinutes!: number;

  @Prop({
    required: true,
    min: 1,
    max: 365,
    validate: Number.isInteger,
    default: 30,
  })
  bookingHorizonDays!: number;

  @Prop({ required: true, min: 0, validate: Number.isInteger, default: 0 })
  cancellationNoticeMinutes!: number;
}
const BookingSettingsSchema = SchemaFactory.createForClass(BookingSettings);

@Schema({ _id: false, strict: 'throw' })
export class DepositSettings {
  @Prop({
    type: String,
    required: true,
    enum: DepositPolicy,
    default: DepositPolicy.None,
  })
  defaultPolicy!: DepositPolicy;

  @Prop({ type: String, enum: Object.values(DepositAmountType), default: null })
  amountType!: DepositAmountType | null;

  @Prop({
    type: Number,
    default: null,
    validate: (value: number | null) =>
      value == null || Number.isSafeInteger(value),
  })
  amountValue!: number | null;

  @Prop({ type: [String], enum: ManualPaymentMethod, default: [] })
  allowedManualMethods!: ManualPaymentMethod[];
}
const DepositSettingsSchema = SchemaFactory.createForClass(DepositSettings);

@Schema({ _id: false, strict: 'throw' })
export class NotificationSettings {
  @Prop({ required: true, default: false })
  emailEnabled!: boolean;

  @Prop({ required: true, default: true })
  whatsappClickToChatEnabled!: boolean;

  @Prop({ type: String, trim: true, maxlength: 120, default: null })
  senderConfigurationKey!: string | null;
}
const NotificationSettingsSchema =
  SchemaFactory.createForClass(NotificationSettings);

@Schema({
  collection: 'businesses',
  strict: 'throw',
  timestamps: true,
  autoCreate: false,
})
export class Business {
  _id!: Types.ObjectId;

  @Prop({ required: true, trim: true, minlength: 2, maxlength: 120 })
  name!: string;

  @Prop({
    required: true,
    trim: true,
    lowercase: true,
    minlength: 2,
    maxlength: 80,
    match: SLUG_PATTERN,
  })
  slug!: string;

  @Prop({
    type: String,
    required: true,
    enum: BusinessStatus,
    default: BusinessStatus.Active,
  })
  status!: BusinessStatus;

  @Prop({ required: true, min: 0, validate: Number.isInteger, default: 0 })
  ownerChangeVersion!: number;

  @Prop({ type: Number, default: 0, min: 0, validate: Number.isSafeInteger })
  catalogueWriteVersion!: number;

  @Prop({
    required: true,
    default: 'Africa/Lagos',
    validate: isValidIanaTimezone,
  })
  timezone!: string;

  @Prop({ type: String, required: true, enum: ['NGN'], default: 'NGN' })
  currency!: 'NGN';

  @Prop({ type: BusinessContactSchema, required: true })
  contact!: BusinessContact;

  @Prop({ type: BusinessBrandingSchema, required: true, default: () => ({}) })
  branding!: BusinessBranding;

  @Prop({
    type: [ServiceCategorySchema],
    required: true,
    default: [],
    validate: {
      validator: hasUniqueCategorySlugs,
      message: 'Category slugs must be unique.',
    },
  })
  serviceCategories!: ServiceCategory[];

  @Prop({
    type: [OpeningDaySchema],
    required: true,
    validate: {
      validator: hasValidOpeningHours,
      message: 'Opening hours must contain seven valid nonoverlapping days.',
    },
  })
  openingHours!: OpeningDay[];

  @Prop({ type: [BusinessClosureSchema], default: [] })
  closures!: BusinessClosure[];

  @Prop({ type: Number, default: 0, min: 0, validate: Number.isSafeInteger })
  hoursVersion!: number;

  @Prop({ type: BookingSettingsSchema, required: true, default: () => ({}) })
  bookingSettings!: BookingSettings;

  @Prop({
    type: DepositSettingsSchema,
    required: true,
    default: () => ({}),
    validate: {
      validator: hasValidDepositSettings,
      message: 'Deposit settings are inconsistent.',
    },
  })
  depositSettings!: DepositSettings;

  @Prop({
    type: NotificationSettingsSchema,
    required: true,
    default: () => ({}),
  })
  notificationSettings!: NotificationSettings;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  createdByUserId!: Types.ObjectId | null;

  @Prop({ type: MongooseSchema.Types.ObjectId, default: null })
  updatedByUserId!: Types.ObjectId | null;

  @Prop({ required: true, min: 1, validate: Number.isInteger, default: 1 })
  schemaVersion!: number;

  createdAt!: Date;
  updatedAt!: Date;
}

export type BusinessDocument = HydratedDocument<Business>;
export const BusinessSchema = SchemaFactory.createForClass(Business);

BusinessSchema.index(
  { slug: 1 },
  { unique: true, name: 'business_slug_unique' },
);
BusinessSchema.index({ status: 1 }, { name: 'business_status' });
