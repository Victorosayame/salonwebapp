import { createHash } from 'node:crypto';

export const paymentKinds = ['DEPOSIT', 'BALANCE', 'FULL', 'REFUND'] as const;
export const paymentStatuses = [
  'PENDING',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
] as const;
export const operationStates = [
  'READY',
  'SUBMITTING',
  'AWAITING_PROVIDER',
  'UNKNOWN',
  'COMPLETE',
  'REQUIRES_REVIEW',
] as const;
export type PaymentStatus = (typeof paymentStatuses)[number];
export type OperationState = (typeof operationStates)[number];
export const kobo = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
export const positiveKobo = (n: unknown): n is number => kobo(n) && n > 0;

export function financialAssert(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new Error(message);
}
export function safeTotal(...values: number[]): number {
  financialAssert(values.every(kobo), 'Invalid integer kobo');
  const total = values.reduce((sum, n) => sum + BigInt(n), 0n);
  financialAssert(
    total <= BigInt(Number.MAX_SAFE_INTEGER),
    'Money exceeds safe bounds',
  );
  return Number(total);
}
export function financialAmounts(
  paidKobo: number,
  refundedKobo: number,
  reservedKobo = 0,
) {
  financialAssert(
    kobo(paidKobo) && kobo(refundedKobo) && kobo(reservedKobo),
    'Invalid financial counters',
  );
  financialAssert(
    safeTotal(refundedKobo, reservedKobo) <= paidKobo,
    'Refund exceeds collected amount',
  );
  return {
    paidKobo,
    refundedKobo,
    refundReservedKobo: reservedKobo,
    netRetainedKobo: paidKobo - refundedKobo,
    availableRefundKobo: paidKobo - refundedKobo - reservedKobo,
  };
}
export function assertFinancialTransition(
  from: PaymentStatus,
  to: PaymentStatus,
  verified: boolean,
) {
  financialAssert(from !== to, 'A lifecycle transition must change status');
  financialAssert(from !== 'SUCCEEDED', 'Successful evidence is permanent');
  financialAssert(
    from === 'PENDING' || to === 'SUCCEEDED',
    'Invalid financial transition',
  );
  financialAssert(
    to !== 'SUCCEEDED' || verified,
    'Success requires verified evidence',
  );
}
export function assertOperationTransition(
  from: OperationState,
  to: OperationState,
) {
  const allowed: Record<OperationState, readonly OperationState[]> = {
    READY: ['SUBMITTING', 'COMPLETE', 'REQUIRES_REVIEW'],
    SUBMITTING: ['AWAITING_PROVIDER', 'UNKNOWN', 'COMPLETE', 'REQUIRES_REVIEW'],
    AWAITING_PROVIDER: ['UNKNOWN', 'COMPLETE', 'REQUIRES_REVIEW'],
    UNKNOWN: ['AWAITING_PROVIDER', 'COMPLETE', 'REQUIRES_REVIEW'],
    COMPLETE: ['REQUIRES_REVIEW'],
    REQUIRES_REVIEW: ['AWAITING_PROVIDER', 'COMPLETE'],
  };
  financialAssert(
    from === to || allowed[from].includes(to),
    'Invalid operation transition',
  );
}
export function financialRequestKey(
  raw: string,
  businessId: string,
  actorScope: string,
  operation: string,
) {
  financialAssert(
    /^[A-Za-z0-9_-]{22,128}$/.test(raw),
    'Invalid idempotency key',
  );
  const bytes = Buffer.from(raw, 'base64url');
  financialAssert(
    bytes.length >= 16 && bytes.toString('base64url') === raw,
    'Invalid idempotency key',
  );
  return digest([businessId, actorScope, operation, raw]);
}
export function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export function pendingDepositDeadline(
  createdAt: Date,
  startAt: Date,
  requiredKobo: number,
) {
  financialAssert(
    kobo(requiredKobo) &&
      Number.isFinite(+createdAt) &&
      Number.isFinite(+startAt),
    'Invalid deposit deadline',
  );
  return requiredKobo === 0
    ? null
    : new Date(Math.min(+createdAt + 15 * 60_000, +startAt));
}
