export type ClockInterval = { start: string; end: string };
export type WeeklyDay = { isoWeekday: number; intervals: ClockInterval[] };
export type DateIntervals = { date: string; intervals: ClockInterval[] };
export type StaffException = DateIntervals & {
  kind: 'DAY_OFF' | 'CUSTOM_HOURS' | 'TIME_OFF';
  reason?: string;
};
export type MinuteWindow = { start: number; end: number };
export const scheduleGrid = 15;
export const dailyIntervalLimit = 48;
export const dateExceptionLimit = 366;
export const utcDay = 86_400_000;
const minuteMs = 60_000;

export function localDateStamp(date: string): number | undefined {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return;
  const stamp = Date.parse(date + 'T00:00:00.000Z');
  if (
    Number.isFinite(stamp) &&
    new Date(stamp).toISOString().slice(0, 10) === date
  )
    return stamp;
}

function minutes(text: string, end: boolean) {
  if (end && text === '24:00') return 1440;
  if (!/^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/.test(text)) return NaN;
  return Number(text.slice(0, 2)) * 60 + Number(text.slice(3));
}

export function minuteWindows(
  intervals: ClockInterval[],
): MinuteWindow[] | undefined {
  if (!Array.isArray(intervals) || intervals.length > dailyIntervalLimit)
    return;
  const windows = intervals
    .map((item) => ({
      start: minutes(item.start, false),
      end: minutes(item.end, true),
    }))
    .sort((a, b) => a.start - b.start);
  if (
    !windows.every(
      (window, index) =>
        window.start < window.end &&
        (index === 0 || windows[index - 1].end <= window.start),
    )
  )
    return;
  return windows;
}

export function validWeek(days: WeeklyDay[]): boolean {
  return (
    Array.isArray(days) &&
    days.length === 7 &&
    new Set(days.map(({ isoWeekday }) => isoWeekday)).size === 7 &&
    days.every(
      ({ isoWeekday, intervals }) =>
        Number.isInteger(isoWeekday) &&
        isoWeekday >= 1 &&
        isoWeekday <= 7 &&
        minuteWindows(intervals) !== undefined,
    )
  );
}

export function validDateRules(rules: DateIntervals[]): boolean {
  return (
    Array.isArray(rules) &&
    rules.length <= dateExceptionLimit &&
    new Set(rules.map(({ date }) => date)).size === rules.length &&
    rules.every(
      ({ date, intervals }) =>
        localDateStamp(date) !== undefined &&
        minuteWindows(intervals) !== undefined,
    )
  );
}

export function validStaffRules(
  week: WeeklyDay[],
  breaks: WeeklyDay[],
  exceptions: StaffException[],
) {
  return (
    validWeek(week) &&
    validWeek(breaks) &&
    validDateRules(exceptions) &&
    breaks.every(({ isoWeekday, intervals }) => {
      const working = merge(
        minuteWindows(
          week.find((day) => day.isoWeekday === isoWeekday)!.intervals,
        )!,
      );
      return minuteWindows(intervals)!.every((pause) =>
        working.some(
          (window) => window.start <= pause.start && window.end >= pause.end,
        ),
      );
    }) &&
    exceptions.every(({ kind, intervals }) =>
      kind === 'DAY_OFF'
        ? intervals.length === 0
        : (kind === 'CUSTOM_HOURS' || kind === 'TIME_OFF') &&
          intervals.length > 0,
    )
  );
}

function merge(windows: MinuteWindow[]): MinuteWindow[] {
  const result: MinuteWindow[] = [];
  for (const window of [...windows].sort((a, b) => a.start - b.start)) {
    const last = result.at(-1);
    if (last && window.start <= last.end)
      last.end = Math.max(last.end, window.end);
    else result.push({ ...window });
  }
  return result;
}

function intersect(
  left: MinuteWindow[],
  right: MinuteWindow[],
): MinuteWindow[] {
  return merge(
    left.flatMap((a) =>
      right
        .map((b) => ({
          start: Math.max(a.start, b.start),
          end: Math.min(a.end, b.end),
        }))
        .filter((window) => window.start < window.end),
    ),
  );
}

function subtract(windows: MinuteWindow[], cuts: MinuteWindow[]) {
  return merge(cuts).reduce(
    (current, cut) =>
      current.flatMap((window) => {
        if (cut.start >= window.end || cut.end <= window.start) return [window];
        return [
          { start: window.start, end: Math.min(window.end, cut.start) },
          { start: Math.max(window.start, cut.end), end: window.end },
        ].filter((piece) => piece.start < piece.end);
      }),
    windows,
  );
}

type BusinessHours = { openingHours: WeeklyDay[]; closures: DateIntervals[] };
export type StaffHours = {
  weeklyRules: WeeklyDay[];
  breaks: WeeklyDay[];
  exceptions: StaffException[];
  effectiveFromLocalDate: string;
};

export function effectiveWorkingWindows(
  business: BusinessHours,
  staff: StaffHours | null,
  date: string,
) {
  const stamp = localDateStamp(date);
  if (
    stamp === undefined ||
    !staff ||
    localDateStamp(staff.effectiveFromLocalDate) === undefined ||
    date < staff.effectiveFromLocalDate ||
    !validWeek(business.openingHours) ||
    !validDateRules(business.closures) ||
    !validStaffRules(staff.weeklyRules, staff.breaks, staff.exceptions)
  )
    return [];
  const isoWeekday = new Date(stamp).getUTCDay() || 7;
  const onDay = (week: WeeklyDay[]) =>
    minuteWindows(
      week.find((day) => day.isoWeekday === isoWeekday)!.intervals,
    )!;
  const closure = business.closures.find((rule) => rule.date === date);
  const exception = staff.exceptions.find((rule) => rule.date === date);
  if (closure?.intervals.length === 0 || exception?.kind === 'DAY_OFF')
    return [];
  const working =
    exception?.kind === 'CUSTOM_HOURS'
      ? minuteWindows(exception.intervals)!
      : onDay(staff.weeklyRules);
  return subtract(intersect(onDay(business.openingHours), working), [
    ...onDay(staff.breaks),
    ...(closure ? minuteWindows(closure.intervals)! : []),
    ...(exception?.kind === 'TIME_OFF'
      ? minuteWindows(exception.intervals)!
      : []),
  ]);
}

function formatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    calendar: 'iso8601',
    numberingSystem: 'latn',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

function wallIso(format: Intl.DateTimeFormat, instant: number) {
  const parts = new Map(
    format.formatToParts(instant).map(({ type, value }) => [type, value]),
  );
  return `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}T${parts.get('hour')}:${parts.get('minute')}:${parts.get('second')}Z`;
}

export function businessLocalDate(now: Date, timeZone: string) {
  return wallIso(formatter(timeZone), now.getTime()).slice(0, 10);
}

// Test both sides of an offset transition, then round trip every candidate.
export function localClockInstants(
  date: string,
  minute: number,
  zone: string,
): number[] {
  const stamp = localDateStamp(date);
  if (
    stamp === undefined ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 1440
  )
    return [];
  let format: Intl.DateTimeFormat;
  try {
    format = formatter(zone);
  } catch {
    return [];
  }
  const wall = stamp + minute * minuteMs;
  const offsets = new Set<number>();
  for (const shift of [-36, -12, 0, 12, 36]) {
    const instant = wall + shift * 3_600_000;
    offsets.add(Date.parse(wallIso(format, instant)) - instant);
  }
  return [...offsets]
    .map((offset) => wall - offset)
    .filter((instant) => Date.parse(wallIso(format, instant)) === wall)
    .sort((a, b) => a - b);
}

export function serviceFitsWindow(
  windows: MinuteWindow[],
  date: string,
  zone: string,
  start: number,
  duration: number,
  before = 0,
  after = 0,
) {
  if (
    ![start, duration, before, after].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n % scheduleGrid === 0,
    ) ||
    duration === 0
  )
    return false;
  const first = start - before;
  const last = start + duration + after;
  if (!windows.some((window) => window.start <= first && last <= window.end))
    return false;
  let previous: number | undefined;
  for (let minute = first; minute <= last; minute += scheduleGrid) {
    const [instant, ambiguous] = localClockInstants(date, minute, zone);
    if (
      instant === undefined ||
      ambiguous !== undefined ||
      instant % (scheduleGrid * minuteMs) !== 0 ||
      (previous !== undefined && instant - previous !== scheduleGrid * minuteMs)
    )
      return false;
    previous = instant;
  }
  return true;
}
