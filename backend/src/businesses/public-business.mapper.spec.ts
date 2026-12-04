import { Types } from 'mongoose';

import { toPublicBusinessProjection } from './public-business.mapper';
import { BusinessDocument } from './business.schema';

describe('toPublicBusinessProjection', () => {
  it('returns only approved public business fields (covers: AC-5)', () => {
    const business = {
      _id: new Types.ObjectId(),
      name: 'Demo Grooming Studio',
      slug: 'demo-grooming-studio',
      timezone: 'Africa/Lagos',
      currency: 'NGN',
      contact: {
        phoneE164: '+2348012345678',
        email: 'hello@example.test',
        whatsappE164: '+2348012345678',
        address: {
          line1: '1 Demo Street',
          line2: null,
          city: 'Lagos',
          state: 'Lagos',
          countryCode: 'NG',
        },
      },
      branding: { primaryColour: '#111111' },
      serviceCategories: [
        {
          _id: new Types.ObjectId(),
          name: 'Haircuts',
          slug: 'haircuts',
          sortOrder: 1,
          isActive: true,
        },
        {
          _id: new Types.ObjectId(),
          name: 'Hidden',
          slug: 'hidden',
          sortOrder: 2,
          isActive: false,
        },
      ],
      openingHours: [],
      bookingSettings: { slotIntervalMinutes: 15 },
      notificationSettings: { senderConfigurationKey: 'private-sender' },
      depositSettings: { amountValue: 50_000 },
      ownerChangeVersion: 7,
      createdByUserId: new Types.ObjectId(),
    } as unknown as BusinessDocument;

    const projection = toPublicBusinessProjection(business);

    expect(projection.serviceCategories).toHaveLength(1);
    expect(projection).not.toHaveProperty('notificationSettings');
    expect(projection).not.toHaveProperty('depositSettings');
    expect(projection).not.toHaveProperty('ownerChangeVersion');
    expect(projection).not.toHaveProperty('createdByUserId');
  });
});
