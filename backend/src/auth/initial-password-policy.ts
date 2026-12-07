import { hashPassword } from './auth.crypto';
import { authError } from './auth.errors';

export function validateInitialPassword(password: string): void {
  const length = password.length > 256 ? password.length : [...password].length;
  if (length < 12 || length > 128 || /[\p{Cc}\p{Cs}]/u.test(password)) {
    throw authError(
      422,
      'PASSWORD_POLICY_FAILED',
      'Choose a password with 12 to 128 characters and no control characters.',
    );
  }
}

export function hashInitialPassword(password: string): Promise<string> {
  validateInitialPassword(password);
  return hashPassword(password);
}
