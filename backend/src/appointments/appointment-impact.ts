import type { ClientSession, Connection, Types } from 'mongoose';
import type { Business } from '../businesses/business.schema';
import type { StaffSchedule } from '../scheduling/staff-schedule.schema';
import {
  businessLocalDate,
  effectiveWorkingWindows,
  localClockInstants,
} from '../scheduling/working-time';
import { authError } from '../auth/auth.errors';

const conflict = () =>
  authError(
    409,
    'SCHEDULE_HAS_FUTURE_APPOINTMENTS',
    'Resolve affected appointments before changing working time or deactivating this professional.',
  );
export async function assertAppointmentImpact(
  connection: Connection,
  business: Business,
  session: ClientSession,
  profileId?: Types.ObjectId,
  replacement?: StaffSchedule,
  deactivate = false,
) {
  interface Span {
    staffProfileId: Types.ObjectId;
    occupiedStartAt: Date;
    occupiedEndAt: Date;
  }
  const rows = await connection
    .db!.collection<Span>('appointments')
    .find(
      {
        businessId: business._id,
        ...(profileId ? { staffProfileId: profileId } : {}),
        status: {
          $in: ['PENDING', 'PENDING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS'],
        },
        occupiedEndAt: { $gt: new Date() },
      },
      {
        session,
        projection: { staffProfileId: 1, occupiedStartAt: 1, occupiedEndAt: 1 },
      },
    )
    .limit(10001)
    .toArray();
  if (rows.length > 10000 || (deactivate && rows.length)) throw conflict();
  if (!rows.length) return;
  const schedules = replacement
    ? [replacement]
    : await connection
        .db!.collection<StaffSchedule>('staffSchedules')
        .find(
          {
            businessId: business._id,
            staffProfileId: { $in: rows.map((r) => r.staffProfileId) },
          },
          { session },
        )
        .toArray();
  for (const row of rows) {
    const schedule = schedules.find((s) =>
      s.staffProfileId.equals(row.staffProfileId),
    );
    if (!schedule || schedule.timezone !== business.timezone) throw conflict();
    const date = businessLocalDate(row.occupiedStartAt, business.timezone);
    const valid = effectiveWorkingWindows(business, schedule, date).some(
      (window) => {
        const first = localClockInstants(date, window.start, business.timezone),
          last = localClockInstants(date, window.end, business.timezone);
        return (
          first.length === 1 &&
          last.length === 1 &&
          row.occupiedStartAt.getTime() >= first[0] &&
          row.occupiedEndAt.getTime() <= last[0]
        );
      },
    );
    if (!valid) throw conflict();
  }
}
