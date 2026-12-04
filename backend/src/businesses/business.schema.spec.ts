import mongoose from 'mongoose';

import { BusinessStatus } from '../core/core.enums';
import { Business, BusinessSchema } from './business.schema';

const BusinessModel = mongoose.model<Business>(
  'BusinessSchemaUnit',
  BusinessSchema.clone(),
);

const openingHours = Array.from({ length: 7 }, (_, index) => ({
  isoWeekday: index + 1,
  intervals: [],
}));

describe('BusinessSchema', () => {
  it('applies the Nigeria focused persistence defaults (covers: AC-1)', async () => {
    const business = new BusinessModel({
      name: 'Demo Grooming Studio',
      slug: 'demo-grooming-studio',
      contact: { phoneE164: '+2348012345678', address: {} },
      openingHours,
    });

    await business.validate();

    expect(business).toMatchObject({
      status: BusinessStatus.Active,
      timezone: 'Africa/Lagos',
      currency: 'NGN',
      ownerChangeVersion: 0,
      bookingSettings: { slotIntervalMinutes: 15 },
    });
  });

  it('declares stable business indexes for deployment verification (covers: AC-9)', () => {
    expect(BusinessSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { slug: 1 },
          expect.objectContaining({
            unique: true,
            name: 'business_slug_unique',
          }),
        ],
        [{ status: 1 }, expect.objectContaining({ name: 'business_status' })],
      ]),
    );
  });
});
