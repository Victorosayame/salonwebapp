import { verifyPassword } from './auth.crypto';
import {
  hashInitialPassword,
  validateInitialPassword,
} from './initial-password-policy';

describe('initial password policy', () => {
  it.each(['a'.repeat(12), '🙂'.repeat(128), '  mixed case!  '])(
    'accepts valid local input',
    (value) => {
      expect(() => validateInitialPassword(value)).not.toThrow();
    },
  );

  it.each([
    'a'.repeat(11),
    '🙂'.repeat(129),
    'test-password\n',
    'test-password\uD800',
  ])('rejects invalid local input', (value) => {
    expect(() => validateInitialPassword(value)).toThrow();
  });

  it('hashes the original value as Argon2id', async () => {
    const input = '  Fixture phrase !  ';
    const digest = await hashInitialPassword(input);
    expect(digest).toMatch(/^\$argon2id\$/);
    await expect(verifyPassword(digest, input)).resolves.toBe(true);
    await expect(verifyPassword(digest, input.trim())).resolves.toBe(false);
  });
});
