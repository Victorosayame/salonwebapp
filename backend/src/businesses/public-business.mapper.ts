import { BusinessDocument } from './business.schema';

export interface PublicBusinessProjection {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: 'NGN';
  contact: {
    phoneE164: string;
    email: string | null;
    whatsappE164: string | null;
    address: {
      line1: string | null;
      line2: string | null;
      city: string | null;
      state: string | null;
      countryCode: string;
    };
  };
  branding: BusinessDocument['branding'];
  serviceCategories: Array<{
    id: string;
    name: string;
    slug: string;
    sortOrder: number;
  }>;
  openingHours: BusinessDocument['openingHours'];
  bookingPolicy: BusinessDocument['bookingSettings'];
}

export function toPublicBusinessProjection(
  business: BusinessDocument,
): PublicBusinessProjection {
  return {
    id: business._id.toHexString(),
    name: business.name,
    slug: business.slug,
    timezone: business.timezone,
    currency: business.currency,
    contact: {
      phoneE164: business.contact.phoneE164,
      email: business.contact.email,
      whatsappE164: business.contact.whatsappE164,
      address: {
        line1: business.contact.address.line1,
        line2: business.contact.address.line2,
        city: business.contact.address.city,
        state: business.contact.address.state,
        countryCode: business.contact.address.countryCode,
      },
    },
    branding: {
      logoUrl: business.branding.logoUrl,
      heroImageUrl: business.branding.heroImageUrl,
      primaryColour: business.branding.primaryColour,
      accentColour: business.branding.accentColour,
      tagline: business.branding.tagline,
      description: business.branding.description,
    },
    serviceCategories: business.serviceCategories
      .filter(({ isActive }) => isActive)
      .map((category) => ({
        id: category._id.toHexString(),
        name: category.name,
        slug: category.slug,
        sortOrder: category.sortOrder,
      })),
    openingHours: business.openingHours.map(({ isoWeekday, intervals }) => ({
      isoWeekday,
      intervals: intervals.map(({ start, end }) => ({ start, end })),
    })),
    bookingPolicy: {
      confirmationMode: business.bookingSettings.confirmationMode,
      slotIntervalMinutes: business.bookingSettings.slotIntervalMinutes,
      minimumNoticeMinutes: business.bookingSettings.minimumNoticeMinutes,
      bookingHorizonDays: business.bookingSettings.bookingHorizonDays,
      cancellationNoticeMinutes:
        business.bookingSettings.cancellationNoticeMinutes,
    },
  };
}
