import { DepositAmountType, DepositPolicy } from '../core/core.enums';

export interface LocalTimeIntervalValue {
  start: string;
  end: string;
}

export interface OpeningDayValue {
  isoWeekday: number;
  intervals: LocalTimeIntervalValue[];
}

export interface ServiceCategoryValue {
  slug: string;
}

export interface DepositSettingsValue {
  defaultPolicy: DepositPolicy;
  amountType?: DepositAmountType | null;
  amountValue?: number | null;
}

const LOCAL_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const LOCAL_END_TIME_PATTERN = /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;

function timeToMinutes(value: string): number {
  if (value === '24:00') {
    return 24 * 60;
  }

  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

export function isValidIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-NG', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

export function hasUniqueCategorySlugs(
  categories: ServiceCategoryValue[],
): boolean {
  return new Set(categories.map(({ slug }) => slug)).size === categories.length;
}

export function hasValidOpeningHours(days: OpeningDayValue[]): boolean {
  if (
    days.length !== 7 ||
    new Set(days.map(({ isoWeekday }) => isoWeekday)).size !== 7 ||
    days.some(({ isoWeekday }) => isoWeekday < 1 || isoWeekday > 7)
  ) {
    return false;
  }

  return days.every(({ intervals }) => {
    const ordered = [...intervals].sort(
      (left, right) => timeToMinutes(left.start) - timeToMinutes(right.start),
    );

    return ordered.every((interval, index) => {
      if (
        !LOCAL_TIME_PATTERN.test(interval.start) ||
        !LOCAL_END_TIME_PATTERN.test(interval.end)
      ) {
        return false;
      }

      const start = timeToMinutes(interval.start);
      const end = timeToMinutes(interval.end);
      const previous = ordered[index - 1];

      return start < end && (!previous || timeToMinutes(previous.end) <= start);
    });
  });
}

export function hasValidDepositSettings(
  settings: DepositSettingsValue,
): boolean {
  const { defaultPolicy, amountType, amountValue } = settings;

  if (defaultPolicy === DepositPolicy.None) {
    return amountType == null && amountValue == null;
  }

  if (
    amountType == null ||
    typeof amountValue !== 'number' ||
    !Number.isSafeInteger(amountValue)
  ) {
    return false;
  }

  if (amountType === DepositAmountType.Fixed) {
    return amountValue >= 0;
  }

  return (
    amountType === DepositAmountType.Percentage &&
    amountValue >= 1 &&
    amountValue <= 10_000
  );
}
