import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMMON_PASSWORD_PROBLEM, PERSONAL_PASSWORD_PROBLEM, accountIdentifiers, passwordProblems } from './password-policy';

const account = { member_id: 'AIC-2041', roll_number: '21CS045', academic_roll_number: '711521CS045', name: 'Priya Raman', email: 'priya.r@example.test' };

describe('password rule', () => {
  it('requires 8 to 128 characters', () => {
    expect(passwordProblems('abcdefg')).toEqual(['Use at least 8 characters.']);
    expect(passwordProblems('kettle-orbit')).toEqual([]);
    expect(passwordProblems('x'.repeat(129))).toEqual(['Use at most 128 characters.']);
  });

  it('rejects passwords on the bundled common-password list, ignoring case and punctuation', () => {
    for (const listed of ['password', 'PASSWORD', '12345678', 'Qwertyuiop', 'iloveyou', 'pass-word']) {
      expect(passwordProblems(listed), listed).toEqual([COMMON_PASSWORD_PROBLEM]);
    }
  });

  it('rejects passwords equal to or containing the member ID, roll numbers, email name or name', () => {
    const identifiers = accountIdentifiers(account);
    for (const rejected of ['aic-2041', 'AIC2041-secret', 'my21cs045pass', 'x711521CS045', 'priya.r-2026!', 'PriyaRaman99', 'ramanthegreat']) {
      expect(passwordProblems(rejected, identifiers), rejected).toContain(PERSONAL_PASSWORD_PROBLEM);
    }
    expect(passwordProblems('Kettle-Orbit-9', identifiers)).toEqual([]);
    expect(passwordProblems('abcxyz-orbit', ['ab', 'Al', 'Li Wu'])).toEqual([]);
    expect(passwordProblems('kettle-orbit', accountIdentifiers({ member_id: 'X-1' }))).toEqual([]);
  });

  it('uses the same list as the server', () => {
    const client = readFileSync(resolve(process.cwd(), 'src/auth/common-passwords.txt'), 'utf8');
    const server = readFileSync(resolve(process.cwd(), '../backend/app/core/common_passwords.txt'), 'utf8');
    expect(client).toBe(server);
    expect(client.trim().split('\n')).toHaveLength(10000);
  });
});
