import mongoose, { Types } from 'mongoose';
import type { Connection } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { jest } from '@jest/globals';
import type { AuthenticatedContext } from '../auth/auth.types';
import { randomBytes } from 'node:crypto';
import { ReservationSchema } from './reservation.schema';
import {
  bookingKey,
  fingerprint,
  parseBookingKeyring,
  signBookingProof,
  verifyBookingProof,
} from './booking.crypto';
import { BookingService, normalizeBookingIntent } from './booking.service';

const Model = mongoose.model('BookingHoldUnit', ReservationSchema);
const ring = {
  currentKeyId: 'test',
  keys: new Map([['test', Buffer.alloc(32, 7)]]),
};
describe('booking intent and credential boundaries', () => {
  it('fails closed on management writes when signing configuration is absent', () => {
    const connection = { model: () => ({}) } as unknown as Connection;
    const booking = new BookingService(connection, new ConfigService({}));
    const work = jest.fn<() => Promise<void>>();
    expect(() => booking.runManagementTransaction(work, 'STATUS')).toThrow();
    expect(work).not.toHaveBeenCalled();
  });
  it('keeps public booking on the configured business and refuses a different authenticated tenant', async () => {
    const businessId = new Types.ObjectId();
    const findOne = jest
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ _id: businessId });
    const connection = {
      model: () => ({}),
      db: { collection: () => ({ findOne }) },
    } as unknown as Connection;
    const booking = new BookingService(
      connection,
      new ConfigService({
        BOOKING_KEYRING: ring,
        DEFAULT_BUSINESS_SLUG: 'fictional-public',
      }),
    );
    const actor = {
      businessId: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      membershipId: new Types.ObjectId(),
      roles: [],
    } as unknown as AuthenticatedContext;
    await expect(
      booking.hold(
        {
          serviceIds: [new Types.ObjectId().toHexString()],
          staffSelection: 'ANY',
          startAt: '2030-01-01T10:00:00+01:00',
        },
        randomBytes(24).toString('base64url'),
        actor,
      ),
    ).rejects.toMatchObject({ response: { code: 'BOOKING_FORBIDDEN' } });
    expect(findOne).toHaveBeenCalledWith(
      { slug: 'fictional-public', status: 'ACTIVE' },
      { session: undefined },
    );
    expect(findOne).toHaveBeenCalledTimes(1);
  });
  const ids = [new Types.ObjectId(), new Types.ObjectId()];
  const profile = new Types.ObjectId(),
    businessId = new Types.ObjectId();
  const startAt = new Date('2030-01-01T09:00Z');
  const row = () => ({
    businessId,
    staffProfileId: profile,
    slotStartAt: startAt,
    reservationId: 'test-hold',
    state: 'HOLD',
    isHoldAnchor: true,
    holdTokenVersion: 1,
    holdIdempotencyKey: 'digest',
    holdRequestFingerprint: 'a'.repeat(64),
    holdInputFingerprint: 'b'.repeat(64),
    expiresAt: new Date(+startAt + 300000),
    holdIntent: {
      serviceIds: ids,
      selection: 'SPECIFIC',
      requestedStaffProfileId: profile,
      startAt,
    },
  });
  it('preserves ordered ids and the distinction between SPECIFIC and ANY', async () => {
    const doc = new Model(row());
    await doc.validate();
    expect(doc.holdIntent!.serviceIds.map(String)).toEqual(ids.map(String));
    const input = {
      serviceIds: ids.map(String),
      staffSelection: 'ANY' as const,
      startAt: '2030-01-01T10:00:00+01:00',
    };
    expect(normalizeBookingIntent(input)).toMatchObject({
      serviceIds: ids.map(String),
      selection: 'ANY',
      requestedStaffProfileId: null,
      startAt,
    });
    expect(fingerprint([ids.map(String)])).not.toBe(
      fingerprint([[...ids].reverse().map(String)]),
    );
  });
  it.each(['missing', 'empty', 'oversized', 'selection', 'profile', 'field'])(
    'rejects malformed new anchors (%s)',
    async (kind) => {
      const value = row();
      if (kind === 'missing') Reflect.deleteProperty(value, 'holdIntent');
      if (kind === 'empty') value.holdIntent.serviceIds = [];
      if (kind === 'oversized')
        value.holdIntent.serviceIds = Array.from(
          { length: 17 },
          () => new Types.ObjectId(),
        );
      if (kind === 'selection') value.holdIntent.selection = 'ANY';
      if (kind === 'profile')
        value.holdIntent.requestedStaffProfileId = new Types.ObjectId();
      if (kind === 'field') Object.assign(value.holdIntent, { priceKobo: 1 });
      await expect(new Model(value).validate()).rejects.toThrow();
    },
  );
  it('prevents modification of persisted intent', async () => {
    const doc = new Model(row());
    doc.isNew = false;
    doc.holdIntent!.serviceIds.reverse();
    doc.markModified('holdIntent');
    await expect(doc.validate()).rejects.toThrow();
  });
  it('scopes private retry keys by actor, tenant and operation', () => {
    const key = randomBytes(24).toString('base64url');
    const original = bookingKey(
      key,
      businessId.toHexString(),
      'GUEST',
      'CREATE',
    );
    expect(original).toBe(
      bookingKey(key, businessId.toHexString(), 'GUEST', 'CREATE'),
    );
    for (const [business, actor, op] of [
      ['foreign', 'GUEST', 'CREATE'],
      [String(businessId), 'actor', 'CREATE'],
      [String(businessId), 'GUEST', 'HOLD'],
    ])
      expect(bookingKey(key, business, actor, op)).not.toBe(original);
    expect(() =>
      bookingKey('short', String(businessId), 'GUEST', 'CREATE'),
    ).toThrow();
  });
  it('binds purpose, tenant, subject and version and rejects tampering or expiry at equality', () => {
    const now = new Date();
    const proof = {
      purpose: 'APPOINTMENT' as const,
      businessId: String(businessId),
      subject: String(new Types.ObjectId()),
      version: 1,
      expiry: +now + 300000,
      fingerprint: null,
    };
    const token = signBookingProof(proof, ring);
    expect(verifyBookingProof(token, 'APPOINTMENT', ring, now)).toEqual(proof);
    expect(() => verifyBookingProof(token, 'HOLD', ring, now)).toThrow();
    expect(() =>
      verifyBookingProof(token + 'A', 'APPOINTMENT', ring, now),
    ).toThrow();
    expect(() =>
      verifyBookingProof(token, 'APPOINTMENT', ring, new Date(proof.expiry)),
    ).toThrow();
  });
  it('validates optional key configuration without weakening existing authentication', () => {
    expect(parseBookingKeyring('', '')).toBeNull();
    expect(() => parseBookingKeyring('missing', '{}')).toThrow();
    expect(
      parseBookingKeyring(
        'test',
        JSON.stringify({ test: Buffer.alloc(32, 7).toString('base64url') }),
      ),
    ).toEqual(ring);
  });
});
