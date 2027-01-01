export const statuses = [
  'PENDING',
  'PENDING_PAYMENT',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;
export type AppointmentStatus = (typeof statuses)[number];
const transitions: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  PENDING_PAYMENT: ['PENDING', 'CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['IN_PROGRESS', 'CANCELLED', 'NO_SHOW'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};
export function canTransition(
  from: AppointmentStatus,
  to: AppointmentStatus,
  now: Date,
  start: Date,
  role: string,
  depositSatisfied: boolean,
): boolean {
  if (!transitions[from].includes(to)) return false;
  if (
    role !== 'OWNER' &&
    role !== 'MANAGER' &&
    !(role === 'STAFF' && ['IN_PROGRESS', 'COMPLETED'].includes(to))
  )
    return false;
  if (
    (to === 'CONFIRMED' ||
      to === 'IN_PROGRESS' ||
      (from === 'PENDING_PAYMENT' && to === 'PENDING')) &&
    !depositSatisfied
  )
    return false;
  if (to === 'NO_SHOW' && now.getTime() < start.getTime() + 15 * 60000)
    return false;
  if (to === 'IN_PROGRESS' && now < start) return false;
  return true;
}
export function initialStatus(
  mode: 'MANUAL' | 'AUTOMATIC',
  requiredKobo: number,
): AppointmentStatus {
  return requiredKobo > 0
    ? 'PENDING_PAYMENT'
    : mode === 'MANUAL'
      ? 'PENDING'
      : 'CONFIRMED';
}
export const money = (value: number) =>
  Number.isSafeInteger(value) && value >= 0;
export const grid = (value: number) => money(value) && value % 15 === 0;
export interface TimingLine {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
}
export function deriveTiming(start: Date, lines: readonly TimingLine[]) {
  if (
    !lines.length ||
    !Number.isFinite(start.getTime()) ||
    start.getTime() % 900000 ||
    lines.some(
      (l) =>
        !grid(l.durationMinutes) ||
        l.durationMinutes < 15 ||
        l.durationMinutes > 480 ||
        !grid(l.bufferBeforeMinutes) ||
        !grid(l.bufferAfterMinutes),
    )
  )
    throw new Error('Invalid appointment timing');
  let minutes = 0;
  lines.forEach((l, i) => {
    minutes +=
      l.durationMinutes +
      (i
        ? Math.max(lines[i - 1].bufferAfterMinutes, l.bufferBeforeMinutes)
        : 0);
  });
  const endAt = new Date(start.getTime() + minutes * 60000);
  const occupiedStartAt = new Date(
    start.getTime() - lines[0].bufferBeforeMinutes * 60000,
  );
  const occupiedEndAt = new Date(
    endAt.getTime() + lines[lines.length - 1].bufferAfterMinutes * 60000,
  );
  if (
    !Number.isFinite(occupiedEndAt.getTime()) ||
    occupiedEndAt.getTime() - occupiedStartAt.getTime() > 86400000
  )
    throw new Error('Invalid occupied interval');
  const slots: Date[] = [];
  for (
    let t = occupiedStartAt.getTime();
    t < occupiedEndAt.getTime();
    t += 900000
  )
    slots.push(new Date(t));
  return { endAt, occupiedStartAt, occupiedEndAt, slots };
}
