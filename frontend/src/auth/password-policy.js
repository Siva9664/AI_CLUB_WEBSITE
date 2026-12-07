// Mirrors backend/app/core/passwords.py (the server remains authoritative): the only rule is the length.
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export function passwordProblems(password) {
  const value = String(password || '');
  const problems = [];
  if (value.length < PASSWORD_MIN) problems.push(`Use at least ${PASSWORD_MIN} characters.`);
  if (value.length > PASSWORD_MAX) problems.push(`Use at most ${PASSWORD_MAX} characters.`);
  return problems;
}
