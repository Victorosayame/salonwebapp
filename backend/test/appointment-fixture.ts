import { Types } from 'mongoose';
import { deriveTiming } from '../src/appointments/appointment.domain';
export function fixture(businessId = new Types.ObjectId()) {
  const startAt = new Date('2027-01-05T09:00:00Z');
  const services = [0, 1].map((sequence) => ({
    serviceId: new Types.ObjectId(),
    staffServiceAssignmentId: new Types.ObjectId(),
    sequence,
    name: 'Fictional service',
    categoryName: 'Demo',
    priceKobo: 10000,
    durationMinutes: 30,
    bufferBeforeMinutes: 15,
    bufferAfterMinutes: 15,
    depositPolicy: {
      mode: 'NONE' as const,
      source: 'BUSINESS' as const,
      amountType: null,
      amountValue: null,
      amountKobo: 0,
    },
  }));
  return {
    businessId,
    reference: new Types.ObjectId().toHexString(),
    source: 'ONLINE' as const,
    idempotencyKey: new Types.ObjectId().toHexString(),
    idempotencyFingerprint: 'fixture-fingerprint',
    customerSnapshot: { name: 'Demo guest', phoneE164: '+2348012345678' },
    guestAccessVersion: 1,
    guestAccessExpiresAt: new Date('2027-02-05'),
    staffProfileId: new Types.ObjectId(),
    staffSnapshot: { displayName: 'Demo staff' },
    services,
    startAt,
    ...deriveTiming(startAt, services),
    timezone: 'Africa/Lagos',
    status: 'PENDING' as const,
    confirmationModeSnapshot: 'MANUAL' as const,
    subtotalKobo: 20000,
    depositRequiredKobo: 0,
    depositPolicySnapshot: { mode: 'NONE' as const, requiredKobo: 0 },
    statusHistory: [
      {
        eventId: 'created',
        version: 1,
        status: 'PENDING' as const,
        at: startAt,
        actorType: 'GUEST' as const,
      },
    ],
  };
}
