import { randomBytes } from 'node:crypto';
import { Types } from 'mongoose';
import { digest, financialRequestKey } from '../src/payments/payment.domain';
import type { PaymentIntent } from '../src/payments/payment.repository';

export function paymentIntent(
  businessId: Types.ObjectId,
  appointmentId: Types.ObjectId,
  change: Partial<PaymentIntent> = {},
): PaymentIntent {
  return {
    appointmentId,
    kind: 'DEPOSIT',
    amountKobo: 5000,
    method: 'PAYSTACK',
    provider: 'PAYSTACK',
    merchantConfigId: 'fixture-merchant',
    providerMode: 'TEST',
    providerReference: randomBytes(16).toString('hex'),
    idempotencyKey: financialRequestKey(
      randomBytes(24).toString('base64url'),
      String(businessId),
      String(appointmentId),
      'DEPOSIT',
    ),
    idempotencyFingerprint: digest([
      'DEPOSIT',
      String(appointmentId),
      5000,
      'PAYSTACK',
      'fixture-merchant',
      'TEST',
    ]),
    depositSnapshot: {
      selection: 'REQUIRED',
      requiredKobo: 5000,
      optionalKobo: 0,
      requestedKobo: 5000,
      termsFingerprint: digest(['fixture']),
    },
    ...change,
  };
}
