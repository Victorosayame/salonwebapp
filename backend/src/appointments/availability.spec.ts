import { Types } from 'mongoose';
import { availabilityFixture } from '../../test/availability-fixture';
import {
  calculateAvailability,
  resolveAvailabilityLine,
  type OccupiedInterval,
} from './availability.domain';
import { availabilityDates } from './availability.dto';
import type { CatalogueServiceRecord } from '../services/service.schema';

describe('availability calculation', () => {
  it('skips a sequence longer than one day for one candidate while retaining other ANY candidates', () => {
    const f = availabilityFixture();
    const slow = structuredClone(f.candidate);
    slow.sortOrder = -1;
    slow.id = new Types.ObjectId().toHexString();
    slow.lines = Array.from({ length: 5 }, () => ({
      ...slow.lines[0],
      durationMinutes: 480,
    }));
    expect(
      calculateAvailability(f.business, [f.date], [slow], [], f.now).slots,
    ).toEqual([]);
    expect(
      calculateAvailability(
        f.business,
        [f.date],
        [slow, f.candidate],
        [],
        f.now,
      ).slots[0].staff.id,
    ).toBe(f.candidate.id);
  });
  const calculate = (
    setup: ReturnType<typeof availabilityFixture>,
    occupied: OccupiedInterval[] = [],
  ) =>
    calculateAvailability(
      setup.business,
      [setup.date],
      [setup.candidate],
      occupied,
      setup.now,
    );
  it('returns specific real staff, UTC times and fixed prices', () => {
    const f = availabilityFixture();
    const result = calculate(f);
    expect(result.slots[0]).toMatchObject({
      startAt: '2027-01-05T08:00:00.000Z',
      endAt: '2027-01-05T08:30:00.000Z',
      localTime: '09:00',
      staff: { id: f.candidate.id },
      subtotalKobo: 10000,
    });
    expect(result.slots.at(-1)?.localTime).toBe('16:30');
  });
  it('orders ANY by sortOrder then id and resolves each duration independently', () => {
    const f = availabilityFixture();
    const short = structuredClone(f.candidate);
    short.id = '000000000000000000000001';
    short.lines[0].durationMinutes = 15;
    f.candidate.id = '000000000000000000000002';
    const result = calculateAvailability(
      f.business,
      [f.date],
      [f.candidate, short],
      [],
      f.now,
    );
    expect(result.slots[0].staff.id).toBe(short.id);
    expect(result.slots.at(-1)?.localTime).toBe('16:45');
    const withBlock = calculateAvailability(
      f.business,
      [f.date],
      [f.candidate, short],
      [
        {
          staffProfileId: short.id,
          start: Date.parse('2027-01-05T08:00Z'),
          end: Date.parse('2027-01-05T08:15Z'),
        },
      ],
      f.now,
    );
    expect(withBlock.slots[0].staff.id).toBe(f.candidate.id);
  });
  it('evaluates ordered sequence, shared buffers and the entire occupied span', () => {
    const f = availabilityFixture();
    f.candidate.lines[0].bufferBeforeMinutes = 15;
    f.candidate.lines[0].bufferAfterMinutes = 30;
    f.candidate.lines.push({
      ...f.candidate.lines[0],
      durationMinutes: 45,
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 15,
    });
    const first = calculate(f).slots[0];
    expect(first.localTime).toBe('09:15');
    expect(first.endAt).toBe('2027-01-05T10:00:00.000Z');
    expect(first.occupiedEndAt).toBe('2027-01-05T10:15:00.000Z');
    expect(first.subtotalKobo).toBe(20000);
  });
  it('respects breaks, partial closures and time off', () => {
    const f = availabilityFixture();
    f.candidate.schedule.breaks[1].intervals = [
      { start: '10:00', end: '11:00' },
    ];
    f.business.closures = [
      { date: f.date, intervals: [{ start: '12:00', end: '13:00' }] },
    ];
    f.candidate.schedule.exceptions = [
      {
        date: f.date,
        kind: 'TIME_OFF',
        intervals: [{ start: '14:00', end: '15:00' }],
      },
    ];
    const slots = calculate(f).slots;
    expect(
      slots.some((s) =>
        ['09:45', '10:00', '12:00', '14:00'].includes(s.localTime),
      ),
    ).toBe(false);
    expect(slots.some((s) => s.localTime === '11:00')).toBe(true);
  });
  it('intersects staff hours and rejects a closed or absent day', () => {
    const f = availabilityFixture();
    f.candidate.schedule.weeklyRules[1].intervals = [
      { start: '11:00', end: '12:00' },
    ];
    expect(calculate(f).slots[0].localTime).toBe('11:00');
    f.candidate.schedule.exceptions = [
      { date: f.date, kind: 'DAY_OFF', intervals: [] },
    ];
    expect(calculate(f).slots).toEqual([]);
    f.candidate.schedule.exceptions = [];
    f.business.closures = [{ date: f.date, intervals: [] }];
    expect(calculate(f).slots).toEqual([]);
  });
  it('excludes overlapping occupied intervals and allows adjacent boundaries', () => {
    const f = availabilityFixture();
    const slots = calculate(f, [
      {
        staffProfileId: f.candidate.id,
        start: Date.parse('2027-01-05T08:30Z'),
        end: Date.parse('2027-01-05T09:00Z'),
      },
    ]).slots;
    expect(slots[0].localTime).toBe('09:00');
    expect(slots[1].localTime).toBe('10:00');
  });
  it('applies server notice at equality and horizon by local dates', () => {
    const f = availabilityFixture();
    f.business.bookingSettings.minimumNoticeMinutes = 90;
    expect(calculate(f).slots[0].localTime).toBe('09:30');
    f.business.bookingSettings.bookingHorizonDays = 1;
    expect(
      calculateAvailability(
        f.business,
        ['2027-01-06'],
        [f.candidate],
        [],
        f.now,
      ).slots,
    ).toEqual([]);
  });
  it('uses Lagos midnight rather than the UTC date and returns no past starts', () => {
    const f = availabilityFixture();
    f.now = new Date('2027-01-04T23:30Z');
    f.business.bookingSettings.bookingHorizonDays = 1;
    expect(calculate(f).slots.length).toBeGreaterThan(0);
    expect(
      calculateAvailability(
        f.business,
        ['2027-01-04'],
        [f.candidate],
        [],
        f.now,
      ).slots,
    ).toEqual([]);
  });
  it('fails closed at repeated local clock times', () => {
    const f = availabilityFixture();
    f.business.timezone = 'America/New_York';
    f.date = '2027-11-07';
    f.now = new Date('2027-11-07T00:00Z');
    f.business.openingHours[6].intervals = [{ start: '00:00', end: '04:00' }];
    f.candidate.schedule.weeklyRules[6].intervals = [
      { start: '00:00', end: '04:00' },
    ];
    const slots = calculate(f).slots;
    expect(slots.some((s) => s.localTime === '01:30')).toBe(false);
    expect(slots.some((s) => s.localTime === '02:00')).toBe(true);
  });
  it('resolves service override and business deposits with integer rounding', () => {
    const f = availabilityFixture();
    const service = {
      _id: new Types.ObjectId(),
      name: 'Demo',
      priceKobo: 10001,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      depositPolicy: {
        mode: 'REQUIRED',
        amountType: 'PERCENTAGE',
        amountValue: 5000,
      },
    } as CatalogueServiceRecord;
    expect(
      resolveAvailabilityLine(service, 45, f.business).depositPolicy.amountKobo,
    ).toBe(5001);
    service.depositPolicy.mode = 'INHERIT';
    expect(
      resolveAvailabilityLine(service, 15, f.business).depositPolicy,
    ).toMatchObject({ mode: 'NONE', source: 'BUSINESS', amountKobo: 0 });
  });
  it('bounds dates and enforces exactly one professional choice', () => {
    const base = {
      serviceIds: [new Types.ObjectId().toHexString()],
      fromDate: '2027-01-01',
      toDate: '2027-01-31',
      staffSelection: 'ANY' as const,
    };
    expect(availabilityDates(base)).toHaveLength(31);
    for (const change of [
      { toDate: '2027-02-01' },
      { fromDate: '2027-02-30' },
      { staffProfileId: new Types.ObjectId().toHexString() },
    ])
      expect(() => availabilityDates({ ...base, ...change })).toThrow();
  });
});
