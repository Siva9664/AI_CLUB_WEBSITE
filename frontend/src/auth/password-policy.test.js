import { describe, expect, it } from 'vitest';
import { passwordProblems } from './password-policy';

describe('password rule', () => {
  it('only requires 8 to 128 characters', () => {
    expect(passwordProblems('abcdefg')).toEqual(['Use at least 8 characters.']);
    expect(passwordProblems('abcdefgh')).toEqual([]);
    expect(passwordProblems('12345678')).toEqual([]);
    expect(passwordProblems('x'.repeat(129))).toEqual(['Use at most 128 characters.']);
  });
});
