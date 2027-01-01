export type Initialization =
  | { kind: 'READY'; reference: string; checkoutUrl: string }
  | { kind: 'UNKNOWN' }
  | { kind: 'FAILED'; code: string };
export type Verification =
  | {
      kind: 'SUCCESS';
      reference: string;
      transactionId: string;
      amountKobo: number;
      currency: string;
      providerMode: 'TEST' | 'LIVE';
      paidAt: Date;
    }
  | {
      kind: 'PENDING' | 'FAILED' | 'REVERSED';
      reference: string;
      providerMode: 'TEST' | 'LIVE';
    }
  | { kind: 'UNKNOWN' };
export interface DepositInitialization {
  reference: string;
  email: string;
  amountKobo: number;
  currency: 'NGN';
}
export abstract class PaymentProvider {
  abstract readonly enabled: boolean;
  abstract initialize(input: DepositInitialization): Promise<Initialization>;
  abstract verify(reference: string): Promise<Verification>;
}
export class DisabledPaymentProvider extends PaymentProvider {
  readonly enabled = false;
  initialize(): Promise<Initialization> {
    return Promise.resolve({ kind: 'UNKNOWN' });
  }
  verify(): Promise<Verification> {
    return Promise.resolve({ kind: 'UNKNOWN' });
  }
}
