import { Schema, type Connection } from 'mongoose';
import { PaymentSchema } from '../payments/payment.schema';
import { PaymentProviderEventSchema } from '../payments/provider-event.schema';
import { declaredIndexes, manageIndexes } from './core-indexes';

// Deliberately separate from AppointmentSchema.indexes(): migration 0006 is immutable.
const depositExpiryIndexes = new Schema(
  {},
  { collection: 'appointments', autoCreate: false, autoIndex: false },
);
depositExpiryIndexes.index(
  {
    businessId: 1,
    status: 1,
    depositReconcileAfter: 1,
    depositExpiresAt: 1,
    depositLeaseExpiresAt: 1,
  },
  {
    name: 'appointment_deposit_expiry_due',
    partialFilterExpression: { depositExpiresAt: { $type: 'date' } },
  },
);
const schemas = [
  PaymentSchema,
  PaymentProviderEventSchema,
  depositExpiryIndexes,
];
export function paymentIndexManifest() {
  return schemas.map((schema) => ({
    collection: schema.get('collection'),
    indexes: declaredIndexes(schema),
  }));
}
export function managePaymentIndexes(
  db: NonNullable<Connection['db']>,
  mode: 'create' | 'verify',
) {
  return manageIndexes(db, mode, schemas);
}
