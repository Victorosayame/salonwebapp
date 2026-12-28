import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongoSchema, Types } from 'mongoose';
import { DepositAmountType, DepositPolicy } from '../core/core.enums';

export const serviceDepositModes = [
  'INHERIT',
  ...Object.values(DepositPolicy),
] as const;
export const catalogueSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const isBuffer = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value % 15 === 0;

export function isImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      value.length <= 2048 &&
      /^https:\/\//i.test(value) &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      !/\s/.test(value)
    );
  } catch {
    return false;
  }
}

@Schema({ _id: false, strict: 'throw' })
export class ServiceDeposit {
  @Prop({ type: String, enum: serviceDepositModes, required: true })
  mode!: (typeof serviceDepositModes)[number];

  @Prop({ type: String, enum: DepositAmountType, default: null })
  amountType!: DepositAmountType | null;

  @Prop({ type: Number, default: null })
  amountValue!: number | null;
}

export function validDeposit(
  policy: ServiceDeposit,
  priceKobo: number,
): boolean {
  const { mode, amountType, amountValue } = policy;
  if (mode === 'INHERIT' || mode === DepositPolicy.None)
    return amountType === null && amountValue === null;
  if (amountValue === null || !Number.isSafeInteger(amountValue)) return false;
  return amountType === DepositAmountType.Fixed
    ? amountValue >= 0 && amountValue <= priceKobo
    : amountType === DepositAmountType.Percentage &&
        amountValue >= 1 &&
        amountValue <= 10000;
}

@Schema({
  collection: 'services',
  strict: 'throw',
  timestamps: true,
  autoCreate: false,
  autoIndex: false,
  versionKey: false,
})
export class CatalogueServiceRecord {
  _id!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true, immutable: true })
  businessId!: Types.ObjectId;
  @Prop({ type: MongoSchema.Types.ObjectId, required: true })
  categoryId!: Types.ObjectId;
  @Prop({ required: true, trim: true, minlength: 2, maxlength: 120 })
  name!: string;
  @Prop({ required: true, match: catalogueSlug, minlength: 2, maxlength: 80 })
  slug!: string;
  @Prop({ type: String, default: '', maxlength: 2000 })
  description!: string;
  @Prop({ required: true, min: 0, validate: Number.isSafeInteger })
  priceKobo!: number;
  @Prop({ type: Number, default: 0, validate: isBuffer })
  bufferBeforeMinutes!: number;
  @Prop({ type: Number, default: 0, validate: isBuffer })
  bufferAfterMinutes!: number;
  @Prop({
    type: [String],
    default: [],
    validate: (urls: string[]) =>
      urls.length <= 8 &&
      new Set(urls).size === urls.length &&
      urls.every(isImageUrl),
  })
  imageUrls!: string[];
  @Prop({ type: SchemaFactory.createForClass(ServiceDeposit), required: true })
  depositPolicy!: ServiceDeposit;
  @Prop({ type: Number, default: 0, min: 0, validate: Number.isSafeInteger })
  sortOrder!: number;
  @Prop({ type: Boolean, default: true })
  isActive!: boolean;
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

export type CatalogueServiceDocument = HydratedDocument<CatalogueServiceRecord>;
export const CatalogueServiceSchema = SchemaFactory.createForClass(
  CatalogueServiceRecord,
);
CatalogueServiceSchema.pre('validate', function () {
  if (this.depositPolicy && !validDeposit(this.depositPolicy, this.priceKobo))
    this.invalidate('depositPolicy', 'Invalid service deposit.');
});
CatalogueServiceSchema.index(
  { businessId: 1, slug: 1 },
  { name: 'service_business_slug_unique', unique: true },
);
CatalogueServiceSchema.index(
  { businessId: 1, isActive: 1, categoryId: 1, sortOrder: 1, _id: 1 },
  { name: 'service_business_active_category_order' },
);
CatalogueServiceSchema.index(
  { businessId: 1, updatedAt: -1, _id: -1 },
  { name: 'service_business_updated' },
);
