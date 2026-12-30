import mongoose, { Types } from 'mongoose';
import {
  appointmentVersion,
  enforceAppointmentNotice,
} from './appointment-management.service';
import { AppointmentSchema } from './appointment.schema';
import { canTransition, statuses } from './appointment.domain';
import { fixture } from '../../test/appointment-fixture';

const Appointment = mongoose.model('ManagementUnit', AppointmentSchema);
describe('appointment management rules', () => {
  it('accepts only exact strong appointment versions', () => {
    expect(appointmentVersion('"appointment-2"')).toBe(2);
    for (const value of [
      undefined,
      '*',
      '2',
      'W/"appointment-2"',
      '"appointment-0"',
      '"appointment-02"',
      '"appointment-2", "appointment-3"',
    ])
      expect(() => appointmentVersion(value)).toThrow();
  });
  it('allows equality at notice and requires an explicit exception below it', () => {
    const now = new Date('2027-01-05T09:00Z');
    expect(() =>
      enforceAppointmentNotice(new Date(+now + 60 * 60000), now, 60, false),
    ).not.toThrow();
    expect(() =>
      enforceAppointmentNotice(new Date(+now + 60 * 60000 - 1), now, 60, false),
    ).toThrow();
    expect(() => enforceAppointmentNotice(now, now, 60, true)).not.toThrow();
  });
  it('checks every lifecycle state and role without granting staff administrative transitions', () => {
    const now = new Date('2027-01-05T10:00Z'),
      start = new Date('2027-01-05T09:00Z');
    const allowed = new Set([
      'PENDING:CONFIRMED',
      'PENDING:CANCELLED',
      'PENDING_PAYMENT:PENDING',
      'PENDING_PAYMENT:CONFIRMED',
      'PENDING_PAYMENT:CANCELLED',
      'CONFIRMED:IN_PROGRESS',
      'CONFIRMED:CANCELLED',
      'CONFIRMED:NO_SHOW',
      'IN_PROGRESS:COMPLETED',
      'IN_PROGRESS:CANCELLED',
    ]);
    for (const from of statuses)
      for (const to of statuses) {
        expect(canTransition(from, to, now, start, 'OWNER', true)).toBe(
          allowed.has(`${from}:${to}`),
        );
        expect(canTransition(from, to, now, start, 'MANAGER', true)).toBe(
          allowed.has(`${from}:${to}`),
        );
        expect(canTransition(from, to, now, start, 'STAFF', true)).toBe(
          allowed.has(`${from}:${to}`) &&
            ['IN_PROGRESS', 'COMPLETED'].includes(to),
        );
        expect(canTransition(from, to, now, start, 'RECEPTIONIST', true)).toBe(
          false,
        );
      }
  });
  it('requires new completion evidence and rejects unrelated professional attribution', async () => {
    const f = fixture();
    Reflect.deleteProperty(f, 'slots');
    const record = new Appointment(f);
    record.status = 'COMPLETED';
    record.statusHistory[0].status = 'COMPLETED';
    await expect(record.validate()).rejects.toThrow('participant');
    record.statusHistory[0].completionParticipants = {
      staffProfileId: new Types.ObjectId(),
      staffUserId: new Types.ObjectId(),
      staffMembershipId: new Types.ObjectId(),
    };
    await expect(record.validate()).rejects.toThrow('participants');
    record.statusHistory[0].completionParticipants.staffProfileId =
      record.staffProfileId;
    await expect(record.validate()).resolves.toBeUndefined();
  });
  it('rejects changes to stored historical participants and prior staff names', async () => {
    const f = fixture();
    Reflect.deleteProperty(f, 'slots');
    const record = Appointment.hydrate(
      new Appointment({ ...f, currency: 'NGN' }).toObject(),
    );
    record.statusHistory[0].actorId = new Types.ObjectId();
    await expect(record.validate()).rejects.toThrow('immutable');
  });
  it('reads legacy completion without inventing missing participant proof', async () => {
    const f = fixture();
    Reflect.deleteProperty(f, 'slots');
    const legacy = Appointment.hydrate(
      new Appointment({
        ...f,
        currency: 'NGN',
        status: 'COMPLETED',
        statusHistory: f.statusHistory.map((e) => ({
          ...e,
          status: 'COMPLETED',
        })),
      }).toObject(),
    );
    expect(legacy.statusHistory[0].completionParticipants).toBeNull();
    await expect(legacy.validate()).resolves.toBeUndefined();
  });
  it('rejects generic updates to immutable lifecycle history before reaching a database', async () => {
    await expect(
      Appointment.updateOne(
        { _id: new Types.ObjectId() },
        {
          $set: {
            'statusHistory.0.completionParticipants.staffUserId':
              new Types.ObjectId(),
          },
        },
      ).exec(),
    ).rejects.toThrow('History is immutable');
  });
});
