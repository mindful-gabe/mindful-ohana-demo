import { describe, expect, it } from 'vitest';
// @ts-expect-error mjs
import { hashPin, parsePinHash, verifyPin } from '../server/secure.mjs';

describe('v1.13.2 letter PINs (Gabe t300u)', () => {
  it('first-4-letters PIN verifies case-insensitively; digit PINs unchanged; junk rejected', () => {
    const h = parsePinHash(hashPin('kama'));
    expect(verifyPin('kama', h)).toBe(true);
    expect(verifyPin('KAMA', h)).toBe(true);
    expect(verifyPin('kamx', h)).toBe(false);
    expect(verifyPin('ka', h)).toBe(false);
    const d = parsePinHash(hashPin('2468'));
    expect(verifyPin('2468', d)).toBe(true);
    expect(() => hashPin('ab!d')).toThrow();
  });
});
