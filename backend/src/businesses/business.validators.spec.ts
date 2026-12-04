import { DepositAmountType, DepositPolicy } from '../core/core.enums';
import {
  hasUniqueCategorySlugs,
  hasValidDepositSettings,
  hasValidOpeningHours,
  isValidIanaTimezone,
  type OpeningDayValue,
} from './business.validators';

const closedWeek = (): OpeningDayValue[] =>
  Array.from({ length: 7 }, (_, index) => ({
    isoWeekday: index + 1,
    intervals: [],
  }));

describe('business value validation', () => {
  it('accepts Africa/Lagos and rejects an unknown timezone (covers: AC-1)', () => {
    expect(isValidIanaTimezone('Africa/Lagos')).toBe(true);
    expect(isValidIanaTimezone('Africa/Not-A-City')).toBe(false);
  });

  it('requires category slugs to be unique within one business (covers: AC-1)', () => {
    expect(hasUniqueCategorySlugs([{ slug: 'cuts' }, { slug: 'colour' }])).toBe(
      true,
    );
    expect(hasUniqueCategorySlugs([{ slug: 'cuts' }, { slug: 'cuts' }])).toBe(
      false,
    );
  });

  it('accepts seven nonoverlapping half open opening days (covers: AC-1)', () => {
    const week = closedWeek();
    week[0].intervals = [
      { start: '08:00', end: '12:00' },
      { start: '12:00', end: '24:00' },
    ];

    expect(hasValidOpeningHours(week)).toBe(true);
  });

  it('rejects missing weekdays, overlap, and intervals that cross midnight (covers: AC-1)', () => {
    const overlapping = closedWeek();
    overlapping[0].intervals = [
      { start: '08:00', end: '12:00' },
      { start: '11:45', end: '13:00' },
    ];
    const overnight = closedWeek();
    overnight[0].intervals = [{ start: '20:00', end: '02:00' }];

    expect(hasValidOpeningHours(closedWeek().slice(0, 6))).toBe(false);
    expect(hasValidOpeningHours(overlapping)).toBe(false);
    expect(hasValidOpeningHours(overnight)).toBe(false);
  });

  it('accepts integer kobo and basis point deposits only (covers: AC-1)', () => {
    expect(
      hasValidDepositSettings({
        defaultPolicy: DepositPolicy.Required,
        amountType: DepositAmountType.Fixed,
        amountValue: 500_00,
      }),
    ).toBe(true);
    expect(
      hasValidDepositSettings({
        defaultPolicy: DepositPolicy.Required,
        amountType: DepositAmountType.Percentage,
        amountValue: 10_001,
      }),
    ).toBe(false);
    expect(
      hasValidDepositSettings({
        defaultPolicy: DepositPolicy.Optional,
        amountType: DepositAmountType.Fixed,
        amountValue: 12.5,
      }),
    ).toBe(false);
  });
});
