import { type Types } from 'mongoose';

export interface TrustedBusinessContext {
  businessId: Types.ObjectId;
}

export function trustedBusinessContext(
  businessId: Types.ObjectId,
): TrustedBusinessContext {
  return { businessId };
}
