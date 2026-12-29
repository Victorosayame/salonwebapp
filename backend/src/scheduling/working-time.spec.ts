import {
  businessLocalDate,
  effectiveWorkingWindows,
  localClockInstants,
  minuteWindows,
  serviceFitsWindow,
  validDateRules,
  validStaffRules,
  validWeek,
} from './working-time';
import type { ClockInterval, StaffHours } from './working-time';

const at = (start: string, end: string) => ({ start, end });
const week = (monday: ClockInterval[] = []) =>
  Array.from({ length: 7 }, (_, i) => ({
    isoWeekday: i + 1,
    intervals: i === 0 ? monday : [],
  }));
const monday = '2026-12-28';
const business = {
  openingHours: week([at('09:00', '12:00'), at('13:00', '17:00')]),
  closures: [],
};
const staff: StaffHours = {
  weeklyRules: week([at('08:00', '16:00')]),
  breaks: week([at('10:00', '10:30')]),
  exceptions: [],
  effectiveFromLocalDate: monday,
};

describe('schedule domain (AC-06, AC-08, AC-09)', () => {
  it('accepts ISO weekdays, closed days, adjacent intervals, and midnight as an end', () => {
    expect(validWeek(week([at('00:00', '01:00'), at('01:00', '24:00')]))).toBe(
      true,
    );
    expect(validWeek(week())).toBe(true);
    expect(validWeek(week().slice(1))).toBe(false);
    expect(validWeek(week().map((day) => ({ ...day, isoWeekday: 0 })))).toBe(
      false,
    );
  });

  it.each([
    [at('09:00', '10:01')],
    [at('10:00', '09:00')],
    [at('23:00', '01:00')],
    [at('24:00', '24:00')],
    [at('10:00', '10:00')],
    [at('09:00', '12:00'), at('11:45', '12:30')],
  ])('rejects invalid intervals %j', (...input) => {
    expect(minuteWindows(input)).toBeUndefined();
  });

  it('intersects multiple windows and subtracts breaks, closures and absences together', () => {
    const days = {
      ...business,
      closures: [
        {
          date: monday,
          intervals: [at('09:45', '10:15'), at('14:00', '14:45')],
        },
      ],
    };
    const exceptions: StaffHours['exceptions'] = [
      { date: monday, kind: 'TIME_OFF', intervals: [at('14:30', '15:00')] },
    ];
    expect(
      effectiveWorkingWindows(days, { ...staff, exceptions }, monday),
    ).toEqual([
      { start: 540, end: 585 },
      { start: 630, end: 720 },
      { start: 780, end: 840 },
      { start: 900, end: 960 },
    ]);
  });

  it('excludes full closures, leave days, missing schedules, and dates before setup', () => {
    expect(
      effectiveWorkingWindows(
        { ...business, closures: [{ date: monday, intervals: [] }] },
        staff,
        monday,
      ),
    ).toEqual([]);
    expect(
      effectiveWorkingWindows(
        business,
        {
          ...staff,
          exceptions: [{ date: monday, kind: 'DAY_OFF', intervals: [] }],
        },
        monday,
      ),
    ).toEqual([]);
    expect(effectiveWorkingWindows(business, null, monday)).toEqual([]);
    expect(effectiveWorkingWindows(business, staff, '2026-12-21')).toEqual([]);
    expect(effectiveWorkingWindows(business, staff, '2026-12-29')).toEqual([]);
  });

  it('rejects impossible dates, duplicate exceptions and breaks outside the weekly staff schedule', () => {
    expect(validDateRules([{ date: '2026-02-29', intervals: [] }])).toBe(false);
    expect(
      validDateRules([
        { date: monday, intervals: [] },
        { date: monday, intervals: [] },
      ]),
    ).toBe(false);
    expect(
      validStaffRules(staff.weeklyRules, week([at('16:00', '16:15')]), []),
    ).toBe(false);
  });

  it('clips custom hours to the business opening hours', () => {
    expect(
      effectiveWorkingWindows(
        business,
        {
          ...staff,
          exceptions: [
            {
              date: monday,
              kind: 'CUSTOM_HOURS',
              intervals: [at('07:00', '09:30')],
            },
          ],
        },
        monday,
      ),
    ).toEqual([{ start: 540, end: 570 }]);
  });

  it('checks actual staff duration and both buffers within one continuous interval', () => {
    const windows = effectiveWorkingWindows(business, staff, monday);
    expect(
      serviceFitsWindow(windows, monday, 'Africa/Lagos', 555, 30, 15, 15),
    ).toBe(true);
    expect(
      serviceFitsWindow(windows, monday, 'Africa/Lagos', 555, 45, 15, 15),
    ).toBe(false);
    expect(serviceFitsWindow(windows, monday, 'Africa/Lagos', 600, 15)).toBe(
      false,
    );
  });

  it('handles business local dates and UTC across midnight', () => {
    expect(
      businessLocalDate(new Date('2026-12-27T23:10:00Z'), 'Africa/Lagos'),
    ).toBe(monday);
    expect(localClockInstants(monday, 0, 'Africa/Lagos')).toEqual([
      Date.parse('2026-12-27T23:00:00Z'),
    ]);
    expect(localClockInstants(monday, 1440, 'Africa/Lagos')).toEqual([
      Date.parse('2026-12-28T23:00:00Z'),
    ]);
    expect(
      serviceFitsWindow(
        [{ start: 1425, end: 1440 }],
        monday,
        'Africa/Lagos',
        1425,
        15,
      ),
    ).toBe(true);
  });

  it('fails closed at missing or repeated wall times', () => {
    const zone = 'America/New_York';
    expect(localClockInstants('2026-03-08', 150, zone)).toEqual([]);
    expect(localClockInstants('2026-11-01', 90, zone)).toEqual([
      Date.parse('2026-11-01T05:30:00Z'),
      Date.parse('2026-11-01T06:30:00Z'),
    ]);
    expect(
      serviceFitsWindow([{ start: 0, end: 240 }], '2026-03-08', zone, 90, 120),
    ).toBe(false);
    expect(
      serviceFitsWindow([{ start: 0, end: 240 }], '2026-11-01', zone, 60, 30),
    ).toBe(false);
  });
});
