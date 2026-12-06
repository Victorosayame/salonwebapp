import mongoose, { Types } from 'mongoose';
import {
  AuthChallengeSchema,
  EmailVerificationTokenSchema,
  TotpCredentialSchema,
} from './auth.schemas';

describe('authentication persistence contracts (covers AC-2, AC-15, AC-16)', () => {
  const model = mongoose.model(
    'AuthVerificationFixture',
    EmailVerificationTokenSchema,
  );
  const token = {
    selector: 'A'.repeat(22),
    verifierHash: Buffer.alloc(32),
    expiresAt: new Date(),
    businessId: new Types.ObjectId(),
    membershipId: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    emailNormalizedSnapshot: 'OWNER@example.com',
  };

  it('requires scoped invitation linkage and does not select proof hashes by default', async () => {
    const missingLink = new model({
      ...token,
      purpose: 'INVITATION_ACCEPTANCE',
    });
    await expect(missingLink.validate()).rejects.toThrow('Invitation linkage');
    const owner = new model({ ...token, purpose: 'OWNER_BOOTSTRAP' });
    await expect(owner.validate()).resolves.toBeUndefined();
    expect(owner.emailNormalizedSnapshot).toBe('owner@example.com');
    expect(
      EmailVerificationTokenSchema.path('verifierHash').options.select,
    ).toBe(false);
  });

  it('rejects a password-proven challenge without the scoped proof', async () => {
    const Challenge = mongoose.model(
      'AuthChallengeFixture',
      AuthChallengeSchema,
    );
    const challenge = new Challenge({
      selector: token.selector,
      verifierHash: token.verifierHash,
      expiresAt: token.expiresAt,
      maxAttempts: 5,
      type: 'SECOND_FACTOR',
    });
    await expect(challenge.validate()).rejects.toThrow('scoped identity');
  });

  it('declares separate exact partial indexes for active and pending factors', () => {
    const indexes = TotpCredentialSchema.indexes();
    for (const status of ['ACTIVE', 'PENDING']) {
      expect(indexes).toContainEqual([
        { userId: 1 },
        expect.objectContaining({
          name: `auth_totp_${status.toLowerCase()}_user_unique`,
          unique: true,
          partialFilterExpression: { status },
        }),
      ]);
    }
  });

  it('accepts the unset TOTP step and rejects a fractional step', async () => {
    const Factor = mongoose.model(
      'TotpCredentialFixture',
      TotpCredentialSchema,
    );
    const factor = new Factor({
      userId: token.userId,
      status: 'ACTIVE',
      keyId: 'primary',
      ciphertext: Buffer.alloc(20),
      iv: Buffer.alloc(12),
      authTag: Buffer.alloc(16),
    });
    await expect(factor.validate()).resolves.toBeUndefined();
    expect(factor.lastAcceptedStep).toBeNull();
    factor.lastAcceptedStep = 1.5;
    await expect(factor.validate()).rejects.toThrow('lastAcceptedStep');
  });
});
