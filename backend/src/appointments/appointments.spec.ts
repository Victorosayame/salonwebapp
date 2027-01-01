import mongoose, { Types } from 'mongoose';
import { canTransition, initialStatus, statuses } from './appointment.domain';
import { AppointmentSchema } from './appointment.schema';
import { ReservationSchema } from './reservation.schema';
import { appointmentIndexManifest } from '../database/core-indexes';

const Appointment = mongoose.model('AppointmentUnit', AppointmentSchema);
const Reservation = mongoose.model('ReservationUnit', ReservationSchema);
import { fixture } from '../../test/appointment-fixture';
function input() {
  const value = fixture();
  Reflect.deleteProperty(value, 'slots');
  return value;
}
describe('appointment foundation', () => {
  it('requires current deposit satisfaction when starting even if it was paid historically', () => {
    const start = new Date('2027-01-05T09:00Z');
    expect(
      canTransition('CONFIRMED', 'IN_PROGRESS', start, start, 'STAFF', false),
    ).toBe(false);
    expect(
      canTransition('CONFIRMED', 'IN_PROGRESS', start, start, 'STAFF', true),
    ).toBe(true);
  });
  it('declares exactly eleven named managed indexes', () => {
    expect(
      appointmentIndexManifest().reduce((n, m) => n + m.indexes.length, 0),
    ).toBe(11);
  });
  it('derives a complete ordered sequence including shared buffers', () => {
    const f = fixture();
    expect(f.endAt.toISOString()).toBe('2027-01-05T10:15:00.000Z');
    expect(f.slots).toHaveLength(7);
  });
  it('validates snapshots and integer totals', async () => {
    await expect(new Appointment(input()).validate()).resolves.toBeUndefined();
    for (const change of [
      { subtotalKobo: 1.5 },
      { currency: 'USD' },
      { endAt: new Date() },
      { depositRequiredKobo: 1 },
    ])
      await expect(
        new Appointment({ ...input(), ...change }).validate(),
      ).rejects.toThrow();
  });
  it('rejects reordered lines and fractional durations', async () => {
    const f = input();
    f.services[0].sequence = 2;
    await expect(new Appointment(f).validate()).rejects.toThrow();
    f.services[0].sequence = 0;
    f.services[0].durationMinutes = 15.5;
    await expect(new Appointment(f).validate()).rejects.toThrow();
  });
  it('keeps terminal states terminal and enforces no show grace', () => {
    for (const from of ['COMPLETED', 'CANCELLED', 'NO_SHOW'] as const)
      for (const to of statuses)
        expect(
          canTransition(from, to, new Date(), new Date(), 'OWNER', true),
        ).toBe(false);
    const start = new Date('2027-01-05T09:00Z');
    expect(
      canTransition(
        'CONFIRMED',
        'NO_SHOW',
        new Date(+start + 899999),
        start,
        'OWNER',
        true,
      ),
    ).toBe(false);
    expect(
      canTransition(
        'CONFIRMED',
        'NO_SHOW',
        new Date(+start + 900000),
        start,
        'OWNER',
        true,
      ),
    ).toBe(true);
    expect(
      canTransition(
        'PENDING_PAYMENT',
        'PENDING',
        new Date(),
        start,
        'OWNER',
        false,
      ),
    ).toBe(false);
    expect(initialStatus('AUTOMATIC', 1)).toBe('PENDING_PAYMENT');
    expect(initialStatus('MANUAL', 0)).toBe('PENDING');
  });
  it('rejects appointment owned expiration and incomplete holds', async () => {
    const base = {
      businessId: new Types.ObjectId(),
      staffProfileId: new Types.ObjectId(),
      slotStartAt: new Date('2027-01-05T09:00Z'),
      reservationId: 'demo',
    };
    await expect(
      new Reservation({
        ...base,
        state: 'BOOKED',
        appointmentId: new Types.ObjectId(),
      }).validate(),
    ).resolves.toBeUndefined();
    await expect(
      new Reservation({
        ...base,
        state: 'BOOKED',
        appointmentId: new Types.ObjectId(),
        expiresAt: new Date(),
      }).validate(),
    ).rejects.toThrow();
    await expect(
      new Reservation({ ...base, state: 'HOLD' }).validate(),
    ).rejects.toThrow();
  });
});
