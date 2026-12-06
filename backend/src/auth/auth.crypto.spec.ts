import { createHash } from 'node:crypto';
import {
  createOpaqueToken,
  createTotpSecret,
  decryptTotpSecret,
  deriveCsrfToken,
  encryptTotpSecret,
  equalDigest,
  generateTotp,
  hashPassword,
  matchTotpStep,
  parseOpaqueToken,
  passwordNeedsRehash,
  verifyPassword,
} from './auth.crypto';
import { readAuthCookie } from './auth.validation';

describe('authentication cryptography (covers AC-2, AC-4)', () => {
  it('hashes with Argon2id and unique salts', async () => {
    const password = 'fictional test password';
    const first = await hashPassword(password);
    expect(first).toMatch(/^\$argon2id\$/);
    expect(await hashPassword(password)).not.toBe(first);
    await expect(verifyPassword(first, password)).resolves.toBe(true);
    await expect(verifyPassword(first, 'different')).resolves.toBe(false);
    expect(passwordNeedsRehash(first)).toBe(false);
  });

  it('encodes canonical opaque tokens and hashes only the verifier', () => {
    const issued = createOpaqueToken();
    const [, verifier] = issued.token.split('.');
    expect(
      issued.verifierHash.equals(
        createHash('sha256').update(verifier).digest(),
      ),
    ).toBe(true);
    expect(parseOpaqueToken(issued.token)).toEqual({
      selector: issued.selector,
      verifierHash: issued.verifierHash,
    });
    expect(parseOpaqueToken(issued.token + '=')).toBeNull();
    expect(
      equalDigest(issued.verifierHash, createOpaqueToken().verifierHash),
    ).toBe(false);
  });

  it('parses a single canonical auth cookie and rejects ambiguous values', () => {
    const credential = createOpaqueToken();
    expect(
      readAuthCookie(`session=${credential.token}`, 'session'),
    ).toMatchObject({ selector: credential.selector });
    expect(
      readAuthCookie(
        `session=${credential.token}; session=${credential.token}`,
        'session',
      ),
    ).toBeNull();
  });

  it('binds CSRF tokens to the exact cookie credential and context', () => {
    const first = createOpaqueToken().token;
    const second = createOpaqueToken().token;
    const key = Buffer.alloc(32, 7);
    const session = deriveCsrfToken('session', first, key);
    expect(session).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(deriveCsrfToken('session', first, key)).toBe(session);
    expect(deriveCsrfToken('challenge', first, key)).not.toBe(session);
    expect(deriveCsrfToken('session', second, key)).not.toBe(session);
  });

  it('matches the RFC 6238 SHA1 vector truncated to six digits and admits only current or previous steps', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const at = new Date(59_000);
    await expect(generateTotp(secret, at)).resolves.toBe('287082');
    await expect(matchTotpStep(secret, '287082', at)).resolves.toBe(1);
    await expect(
      matchTotpStep(secret, '287082', new Date(60_000)),
    ).resolves.toBe(1);
    await expect(
      matchTotpStep(secret, '287082', new Date(29_000)),
    ).resolves.toBeNull();
    await expect(
      matchTotpStep(secret, '287082', new Date(90_000)),
    ).resolves.toBeNull();
    expect(createTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('encrypts and authenticates a 160 bit secret with identity binding and retained keys', () => {
    const retained = Buffer.alloc(32, 11);
    const keyring = { currentKeyId: 'old', keys: new Map([['old', retained]]) };
    const secret = Buffer.alloc(20, 93);
    const message = encryptTotpSecret(secret, 'identity-1', keyring);
    expect(
      encryptTotpSecret(secret, 'identity-1', keyring).iv.equals(message.iv),
    ).toBe(false);
    const rotated = {
      currentKeyId: 'next',
      keys: new Map([
        ['old', retained],
        ['next', Buffer.alloc(32, 12)],
      ]),
    };
    expect(decryptTotpSecret(message, 'identity-1', rotated)).toEqual(secret);
    expect(() => decryptTotpSecret(message, 'identity-2', rotated)).toThrow();
    expect(() =>
      decryptTotpSecret(
        { ...message, authTag: Buffer.alloc(16) },
        'identity-1',
        rotated,
      ),
    ).toThrow();
  });
});
