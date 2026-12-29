import { Types } from 'mongoose';
import type { Business } from '../src/businesses/business.schema';
import type { AvailabilityCandidate } from '../src/appointments/availability.domain';

export function availabilityFixture() {
  const week = Array.from({ length: 7 }, (_, i) => ({
    isoWeekday: i + 1,
    intervals: [{ start: '09:00', end: '17:00' }],
  }));
  const business = {
    _id: new Types.ObjectId(),
    timezone: 'Africa/Lagos',
    openingHours: week,
    closures: [],
    bookingSettings: { minimumNoticeMinutes: 0, bookingHorizonDays: 30 },
    depositSettings: {
      defaultPolicy: 'NONE',
      amountType: null,
      amountValue: null,
    },
  } as unknown as Business;
  const candidate: AvailabilityCandidate = {
    id: new Types.ObjectId().toHexString(),
    displayName: 'Fictional professional',
    sortOrder: 0,
    schedule: {
      weeklyRules: structuredClone(week),
      breaks: week.map((d) => ({ isoWeekday: d.isoWeekday, intervals: [] })),
      exceptions: [],
      effectiveFromLocalDate: '2026-01-01',
    },
    lines: [
      {
        serviceId: new Types.ObjectId().toHexString(),
        name: 'Fictional service',
        priceKobo: 10000,
        durationMinutes: 30,
        bufferBeforeMinutes: 0,
        bufferAfterMinutes: 0,
        depositPolicy: {
          mode: 'NONE',
          source: 'BUSINESS',
          amountType: null,
          amountValue: null,
          amountKobo: 0,
        },
      },
    ],
  };
  return {
    business,
    candidate,
    now: new Date('2027-01-05T07:00:00Z'),
    date: '2027-01-05',
  };
}
