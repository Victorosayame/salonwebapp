import { DepositAmountType, DepositPolicy } from '../core/core.enums';
import { isBuffer, isImageUrl, validDeposit } from './service.schema';

describe('catalogue rules (AC-01)', () => {
  it.each([0, 15, 60])('accepts aligned buffer %s', (value) => {
    expect(isBuffer(value)).toBe(true);
  });

  it.each([-15, 1, 15.5, Infinity])('rejects invalid buffer %s', (value) => {
    expect(isBuffer(value)).toBe(false);
  });

  it.each([
    'http://salon.example/a',
    'https://user@salon.example/a',
    'https://salon.example/a b',
  ])('rejects unsafe image reference %s', (url) =>
    expect(isImageUrl(url)).toBe(false),
  );

  it('checks fixed and percentage deposits against their distinct bounds', () => {
    const fixed = {
      mode: DepositPolicy.Optional,
      amountType: DepositAmountType.Fixed,
    };
    expect(validDeposit({ ...fixed, amountValue: 4500 }, 4500)).toBe(true);
    expect(validDeposit({ ...fixed, amountValue: 4501 }, 4500)).toBe(false);
    expect(validDeposit({ ...fixed, amountValue: 0.5 }, 4500)).toBe(false);
    const percent = { ...fixed, amountType: DepositAmountType.Percentage };
    expect(validDeposit({ ...percent, amountValue: 10000 }, 4500)).toBe(true);
    expect(validDeposit({ ...percent, amountValue: 10001 }, 4500)).toBe(false);
    expect(validDeposit({ ...percent, amountValue: 0 }, 4500)).toBe(false);
    expect(
      validDeposit({ mode: 'INHERIT', amountType: null, amountValue: null }, 0),
    ).toBe(true);
  });
});
