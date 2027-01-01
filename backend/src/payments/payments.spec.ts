import mongoose, { Types } from 'mongoose';
import { createHash } from 'node:crypto';
import { PaymentSchema } from './payment.schema';
import { PaymentProviderEventSchema } from './provider-event.schema';
import {
  assertFinancialTransition,
  assertOperationTransition,
  financialAmounts,
  financialRequestKey,
  pendingDepositDeadline,
  safeTotal,
} from './payment.domain';
import { paymentIndexManifest } from '../database/payment-indexes';
import {
  appointmentIndexManifest,
  authIndexManifest,
  coreIndexManifest,
  scheduleIndexManifest,
  spec0005IndexManifest,
  staffIndexManifest,
} from '../database/core-indexes';
import { paymentIntent } from '../../test/payment-fixture';
const Payment = mongoose.model('PaymentUnit', PaymentSchema);
const Event = mongoose.model(
  'PaymentProviderEventUnit',
  PaymentProviderEventSchema,
);
function input(change: Record<string, unknown> = {}) {
  const businessId = new Types.ObjectId();
  return {
    ...paymentIntent(businessId, new Types.ObjectId()),
    businessId,
    statusHistory: [
      {
        eventId: 'created',
        version: 1,
        status: 'PENDING',
        operationState: 'READY',
        at: new Date(),
        actorType: 'SYSTEM',
      },
    ],
    ...change,
  };
}
describe('payment persistence foundation', () => {
  it('hydrates stored immutable NGN without reapplying defaults', async () => {
    const doc = Payment.hydrate({
      ...input(),
      currency: 'NGN',
      _id: new Types.ObjectId(),
      __v: 0,
    });
    await expect(doc.validate()).resolves.toBeUndefined();
  });
  it.each([0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])(
    'rejects invalid charge amount %s',
    async (amountKobo) => {
      await expect(
        new Payment(input({ amountKobo })).validate(),
      ).rejects.toThrow();
    },
  );
  it('accepts exact safe integer kobo and rejects overflow/refund overcommit', async () => {
    const max = Number.MAX_SAFE_INTEGER;
    await expect(
      new Payment(
        input({
          amountKobo: max,
          depositSnapshot: {
            selection: 'REQUIRED',
            requiredKobo: max,
            optionalKobo: 0,
            requestedKobo: max,
            termsFingerprint: 'a'.repeat(64),
          },
        }),
      ).validate(),
    ).resolves.toBeUndefined();
    expect(safeTotal(max, 0)).toBe(max);
    expect(() => safeTotal(max, 1)).toThrow();
    expect(financialAmounts(100, 40, 60)).toMatchObject({
      netRetainedKobo: 60,
      availableRefundKobo: 0,
    });
    expect(() => financialAmounts(100, 40, 61)).toThrow();
  });
  it.each([
    { currency: 'USD' },
    { providerMode: 'DEV' },
    { merchantConfigId: null },
    { providerReference: null },
    { kind: 'BALANCE' },
    { kind: 'FULL' },
    { method: 'CASH' },
    { activeDepositAttempt: true, status: 'FAILED' },
    { status: 'SUCCEEDED', operationState: 'COMPLETE' },
    { leaseOwner: 'worker' },
    {
      depositSnapshot: {
        requiredKobo: 1,
        optionalKobo: 0,
        requestedKobo: 1,
        termsFingerprint: 'a'.repeat(64),
      },
    },
  ])('rejects invalid intent/state %j', async (change) => {
    await expect(new Payment(input(change)).validate()).rejects.toThrow();
  });
  it('validates original linkage, actor and reason on refunds', async () => {
    const valid = input({
      kind: 'REFUND',
      originalPaymentId: new Types.ObjectId(),
      providerReference: null,
      refundReference: 'b'.repeat(32),
      recordedByUserId: new Types.ObjectId(),
      reasonCode: 'CUSTOMER_REQUEST',
      depositSnapshot: null,
    });
    await expect(new Payment(valid).validate()).resolves.toBeUndefined();
    for (const change of [
      { originalPaymentId: null },
      { reasonCode: null },
      { refundReference: null },
      { recordedByUserId: null },
    ])
      await expect(
        new Payment({ ...valid, ...change }).validate(),
      ).rejects.toThrow();
  });
  it('preserves immutable intent on hydrated documents and rejects query bypass', async () => {
    const doc = Payment.hydrate({
      ...input(),
      _id: new Types.ObjectId(),
      __v: 0,
    });
    doc.amountKobo = 999;
    doc.providerReference = 'replacement';
    doc.businessId = new Types.ObjectId();
    expect(doc.amountKobo).toBe(5000);
    expect(doc.providerReference).not.toBe('replacement');
    await expect(
      Payment.updateOne({ _id: doc._id }, { $set: { amountKobo: 999 } }),
    ).rejects.toThrow('controlled financial');
    doc.statusHistory[0].eventId = 'rewrite';
    await expect(doc.validate()).rejects.toThrow('History cannot be rewritten');
  });
  it('enforces lifecycle and uncertainty rules', () => {
    expect(() =>
      assertFinancialTransition('PENDING', 'SUCCEEDED', false),
    ).toThrow();
    expect(() =>
      assertFinancialTransition('SUCCEEDED', 'FAILED', true),
    ).toThrow();
    expect(() =>
      assertFinancialTransition('FAILED', 'CANCELLED', true),
    ).toThrow();
    expect(() =>
      assertFinancialTransition('CANCELLED', 'SUCCEEDED', true),
    ).not.toThrow();
    expect(() =>
      assertOperationTransition('SUBMITTING', 'UNKNOWN'),
    ).not.toThrow();
    expect(() => assertOperationTransition('UNKNOWN', 'READY')).toThrow();
  });
  it('retains provider payment time separately from processing and arrival', async () => {
    const paid = new Date('2027-01-01T10:00Z'),
      verified = new Date('2027-01-01T10:10Z');
    const value = input({
      status: 'SUCCEEDED',
      operationState: 'COMPLETE',
      verifiedAt: verified,
      providerPaidAt: paid,
      providerTransactionId: '18446744073709551615',
      statusHistory: [
        {
          eventId: 'paid',
          version: 1,
          status: 'SUCCEEDED',
          operationState: 'COMPLETE',
          at: verified,
          actorType: 'SYSTEM',
        },
      ],
    });
    const doc = new Payment(value);
    await expect(doc.validate()).resolves.toBeUndefined();
    expect(doc.providerPaidAt).toEqual(paid);
    expect(doc.verifiedAt).toEqual(verified);
    const e = new Event({
      businessId: doc.businessId,
      provider: 'PAYSTACK',
      merchantConfigId: 'fixture',
      providerMode: 'TEST',
      dedupKey: 'a'.repeat(64),
      eventType: 'charge.success',
      receivedAt: new Date('2027-01-01T10:05Z'),
      evidence: { occurredAt: paid, amountKobo: 5000, currency: 'NGN' },
    });
    await expect(e.validate()).resolves.toBeUndefined();
    expect(e.receivedAt).not.toEqual(verified);
  });
  it('scopes digests by business, actor and operation and rejects short keys', () => {
    const raw = Buffer.alloc(24, 11).toString('base64url');
    const key = financialRequestKey(raw, 'business', 'actor', 'charge');
    for (const scope of [
      ['foreign', 'actor', 'charge'],
      ['business', 'other', 'charge'],
      ['business', 'actor', 'refund'],
    ])
      expect(
        financialRequestKey(raw, ...(scope as [string, string, string])),
      ).not.toBe(key);
    expect(() =>
      financialRequestKey('short', 'business', 'actor', 'charge'),
    ).toThrow();
  });
  it('separates required deadline from holds and optional deposits', () => {
    const created = new Date('2027-01-01T09:00Z');
    expect(
      pendingDepositDeadline(created, new Date('2027-01-01T10:00Z'), 1),
    ).toEqual(new Date('2027-01-01T09:15Z'));
    expect(
      pendingDepositDeadline(created, new Date('2027-01-01T09:05Z'), 1),
    ).toEqual(new Date('2027-01-01T09:05Z'));
    expect(pendingDepositDeadline(created, created, 0)).toBeNull();
  });
  it('adds exactly twelve indexes outside the six frozen manifests', () => {
    expect(
      paymentIndexManifest().reduce((n, m) => n + m.indexes.length, 0),
    ).toBe(12);
    expect(
      appointmentIndexManifest().reduce((n, m) => n + m.indexes.length, 0),
    ).toBe(11);
    const digests = [
      coreIndexManifest,
      authIndexManifest,
      spec0005IndexManifest,
      staffIndexManifest,
      scheduleIndexManifest,
      appointmentIndexManifest,
    ].map((fn) =>
      createHash('sha256').update(JSON.stringify(fn())).digest('hex'),
    );
    expect(digests).toEqual([
      '9650686320b0a806c28e5e165211b84e2c7ec7dc9d90c9c3cb7b3395f427c7bc',
      'e53633e982f0cef0ebaf65573d4fcdb319beb3489e6fff0300cb6d5a49d33870',
      '131d2cb5fbc89a9f5ecc887c0f11a9ec6019f4a166cb5291a13114171ffc55bd',
      '6e9ddd49e5a26d6ad116d99aebfa4be77d07c6797208eeb3f4acea41f09c2807',
      'b6b85b9e94a5e813649a19f10441ebd8431cf638038aff08d206338461768aa4',
      '542bd1e67befe78a9a8ab5f31f2ae885e7498ccf37231578e1bc48464c6f0407',
    ]);
  });
});
