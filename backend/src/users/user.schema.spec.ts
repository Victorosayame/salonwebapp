import mongoose from 'mongoose';

import { UserStatus } from '../core/core.enums';
import { normalizeNigerianPhone, User, UserSchema } from './user.schema';

const UserModel = mongoose.model<User>('UserSchemaUnit', UserSchema.clone());

describe('UserSchema', () => {
  it('normalizes Nigerian national input to canonical E.164 (covers: AC-11)', async () => {
    const user = new UserModel({
      displayName: 'Ada Example',
      phoneE164: '0801 234 5678',
    });

    await user.validate();

    expect(user.phoneE164).toBe('+2348012345678');
    expect(user.status).toBe(UserStatus.Active);
  });

  it('preserves the country code of international phone input (covers: AC-11)', async () => {
    const user = new UserModel({
      displayName: 'International fixture',
      phoneE164: '+1 202-555-0143',
    });

    await user.validate();

    expect(user.phoneE164).toBe('+12025550143');
  });

  it('normalizes email and keeps business authorization out of global users (covers: AC-2)', async () => {
    const user = new UserModel({
      displayName: 'Tomi Example',
      emailNormalized: ' TOMI@EXAMPLE.COM ',
    });

    await user.validate();

    expect(user.emailNormalized).toBe('tomi@example.com');
    expect(user.toObject()).not.toHaveProperty('roles');
    expect(user.toObject()).not.toHaveProperty('businessId');
  });

  it('rejects missing identity and invalid phone input (covers: AC-11)', async () => {
    const missingIdentity = new UserModel({ displayName: 'No Identity' });

    await expect(missingIdentity.validate()).rejects.toThrow(
      'At least one email address or phone number is required.',
    );
    expect(() => normalizeNigerianPhone('123')).toThrow(
      'Phone number must be a valid Nigerian or international number.',
    );
  });

  it('declares partial identity uniqueness indexes (covers: AC-9)', () => {
    expect(UserSchema.indexes()).toEqual(
      expect.arrayContaining([
        [
          { emailNormalized: 1 },
          expect.objectContaining({
            unique: true,
            name: 'user_email_unique',
            partialFilterExpression: { emailNormalized: { $type: 'string' } },
          }),
        ],
        [
          { phoneE164: 1 },
          expect.objectContaining({
            unique: true,
            name: 'user_phone_unique',
            partialFilterExpression: { phoneE164: { $type: 'string' } },
          }),
        ],
      ]),
    );
  });
});
