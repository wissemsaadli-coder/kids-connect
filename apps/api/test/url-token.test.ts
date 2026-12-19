import { describe, expect, it } from 'vitest';
import { signUrlToken, verifyUrlToken } from '../src/lib/crypto.js';

describe('signed URL tokens', () => {
  it('accepts only the exact signature', () => {
    for (let i = 0; i < 64; i++) {
      const token = signUrlToken(`id${i}`, 60);
      expect(verifyUrlToken(token)).toBe(`id${i}`);
      // Swapping the last character for its neighbour changes only unused bits sometimes.
      const last = token.at(-1)!;
      const other = last === 'A' ? 'B' : last === 'B' ? 'A' : last === 'Q' ? 'R' : 'A';
      expect(verifyUrlToken(token.slice(0, -1) + other)).toBeUndefined();
    }
  });

  it('refuses expired tokens', () => {
    const token = signUrlToken('x', 1, Date.now() - 10_000);
    expect(verifyUrlToken(token)).toBeUndefined();
  });
});
