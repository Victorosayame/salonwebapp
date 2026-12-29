import { DepositPolicy, DepositAmountType } from '../core/core.enums';
import { authError } from '../auth/auth.errors';
import type { Business } from '../businesses/business.schema';
import type { CatalogueServiceRecord } from '../services/service.schema';
import { validDeposit } from '../services/service.schema';
import {
  businessLocalDate,
  effectiveWorkingWindows,
  localClockInstants,
  type StaffHours,
} from '../scheduling/working-time';
import { deriveTiming, money } from './appointment.domain';

export interface AvailabilityLine {
  serviceId: string;
  name: string;
  priceKobo: number;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  depositPolicy: {
    mode: string;
    source: 'BUSINESS' | 'SERVICE';
    amountType: string | null;
    amountValue: number | null;
    amountKobo: number;
  };
}
export interface AvailabilityCandidate {
  id: string;
  displayName: string;
  sortOrder: number;
  schedule: StaffHours;
  lines: AvailabilityLine[];
}
export interface OccupiedInterval {
  staffProfileId: string;
  start: number;
  end: number;
}
export const availabilityTooLarge = () =>
  authError(
    503,
    'AVAILABILITY_CAPACITY_EXCEEDED',
    'Choose a smaller date range or a specific professional.',
  );

export function resolveAvailabilityLine(
  service: CatalogueServiceRecord,
  durationMinutes: number,
  business: Business,
): AvailabilityLine {
  const inherited = service.depositPolicy.mode === 'INHERIT';
  const raw = inherited
    ? {
        mode: business.depositSettings.defaultPolicy,
        amountType: business.depositSettings.amountType,
        amountValue: business.depositSettings.amountValue,
      }
    : service.depositPolicy;
  if (!money(service.priceKobo) || !validDeposit(raw, service.priceKobo))
    throw authError(
      503,
      'AVAILABILITY_CONFIGURATION_INVALID',
      'Availability is temporarily unavailable.',
    );
  const amountKobo =
    raw.mode === DepositPolicy.None
      ? 0
      : raw.amountType === DepositAmountType.Fixed
        ? raw.amountValue!
        : Number(
            (BigInt(service.priceKobo) * BigInt(raw.amountValue!) + 5000n) /
              10000n,
          );
  if (!money(service.priceKobo) || !money(amountKobo))
    throw availabilityTooLarge();
  return {
    serviceId: service._id.toHexString(),
    name: service.name,
    priceKobo: service.priceKobo,
    durationMinutes,
    bufferBeforeMinutes: service.bufferBeforeMinutes,
    bufferAfterMinutes: service.bufferAfterMinutes,
    depositPolicy: {
      mode: raw.mode,
      amountType: raw.amountType,
      amountValue: raw.amountValue,
      source: inherited ? 'BUSINESS' : 'SERVICE',
      amountKobo,
    },
  };
}

export function calculateAvailability(
  business: Business,
  dates: string[],
  candidates: AvailabilityCandidate[],
  occupied: OccupiedInterval[],
  now: Date,
) {
  const today = businessLocalDate(now, business.timezone);
  const horizon = new Date(
    Date.parse(today + 'T00:00:00Z') +
      (business.bookingSettings.bookingHorizonDays - 1) * 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const minimum =
    now.getTime() + business.bookingSettings.minimumNoticeMinutes * 60000;
  const roster = [...candidates].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id),
  );
  const byStaff = new Map<string, OccupiedInterval[]>();
  for (const interval of occupied) {
    const rows = byStaff.get(interval.staffProfileId) ?? [];
    rows.push(interval);
    byStaff.set(interval.staffProfileId, rows);
  }
  const mergedBlocks = (id: string) => {
    const merged: { start: number; end: number }[] = [];
    for (const row of (byStaff.get(id) ?? []).sort(
      (a, b) => a.start - b.start,
    )) {
      const previous = merged.at(-1);
      if (previous && row.start <= previous.end)
        previous.end = Math.max(previous.end, row.end);
      else merged.push({ start: row.start, end: row.end });
    }
    return merged;
  };
  const prepared = roster.flatMap((candidate) => {
    const totalMinutes =
      candidate.lines.reduce(
        (total, line, index) =>
          total +
          line.durationMinutes +
          (index
            ? Math.max(
                candidate.lines[index - 1].bufferAfterMinutes,
                line.bufferBeforeMinutes,
              )
            : line.bufferBeforeMinutes),
        0,
      ) + candidate.lines.at(-1)!.bufferAfterMinutes;
    if (totalMinutes > 1440) return [];
    return [
      {
        candidate,
        timing: deriveTiming(new Date('2000-01-01T00:00:00Z'), candidate.lines),
        blocks: mergedBlocks(candidate.id),
      },
    ];
  });
  const slots: {
    startAt: string;
    endAt: string;
    occupiedStartAt: string;
    occupiedEndAt: string;
    localDate: string;
    localTime: string;
    staff: { id: string; displayName: string };
    services: AvailabilityLine[];
    subtotalKobo: number;
    depositRequiredKobo: number;
  }[] = [];
  let work = 0;
  for (const date of dates) {
    if (date < today || date > horizon || !prepared.length) continue;
    const grid = Array.from({ length: 97 }, (_, i) => {
      const values = localClockInstants(date, i * 15, business.timezone);
      return values.length === 1 && values[0] % 900000 === 0
        ? values[0]
        : undefined;
    });
    const windows = prepared.map(({ candidate }) =>
      effectiveWorkingWindows(business, candidate.schedule, date),
    );
    for (let quarter = 0; quarter < 96; quarter++) {
      const start = grid[quarter];
      if (start === undefined || start < minimum) continue;
      for (let i = 0; i < prepared.length; i++) {
        if (++work > 100000) throw availabilityTooLarge();
        const { candidate, timing, blocks } = prepared[i];
        const before = candidate.lines[0].bufferBeforeMinutes;
        const duration =
          (timing.endAt.getTime() - Date.parse('2000-01-01T00:00:00Z')) / 60000;
        const after =
          candidate.lines[candidate.lines.length - 1].bufferAfterMinutes;
        const first = quarter - before / 15,
          last = quarter + (duration + after) / 15;
        if (
          first < 0 ||
          last > 96 ||
          !windows[i].some((w) => w.start <= first * 15 && last * 15 <= w.end)
        )
          continue;
        if (
          grid
            .slice(first, last + 1)
            .some(
              (instant, offset) =>
                instant === undefined ||
                instant !== start + (first + offset - quarter) * 900000,
            )
        )
          continue;
        const occupiedStart = start - before * 60000,
          occupiedEnd = start + (duration + after) * 60000;
        let low = 0,
          high = blocks.length;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (blocks[middle].end <= occupiedStart) low = middle + 1;
          else high = middle;
        }
        if (blocks[low]?.start < occupiedEnd) continue;
        const subtotalKobo = candidate.lines.reduce(
          (n, line) => n + line.priceKobo,
          0,
        );
        const depositRequiredKobo = candidate.lines.reduce(
          (n, line) =>
            n +
            (line.depositPolicy.mode === 'REQUIRED'
              ? line.depositPolicy.amountKobo
              : 0),
          0,
        );
        if (!money(subtotalKobo) || !money(depositRequiredKobo))
          throw availabilityTooLarge();
        slots.push({
          startAt: new Date(start).toISOString(),
          endAt: new Date(start + duration * 60000).toISOString(),
          occupiedStartAt: new Date(occupiedStart).toISOString(),
          occupiedEndAt: new Date(occupiedEnd).toISOString(),
          localDate: date,
          localTime:
            String(Math.floor(quarter / 4)).padStart(2, '0') +
            ':' +
            String((quarter % 4) * 15).padStart(2, '0'),
          staff: { id: candidate.id, displayName: candidate.displayName },
          services: candidate.lines,
          subtotalKobo,
          depositRequiredKobo,
        });
        break;
      }
    }
  }
  return {
    advisory: true as const,
    generatedAt: now.toISOString(),
    timezone: business.timezone,
    currency: 'NGN' as const,
    slots,
  };
}
