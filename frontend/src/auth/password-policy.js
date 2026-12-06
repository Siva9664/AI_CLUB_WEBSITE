// Mirrors backend/app/core/passwords.py (the server remains authoritative).
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export function passwordProblems(password, identifiers = []) {
  const problems = [];
  const value = String(password || '');
  if (value.length < PASSWORD_MIN) problems.push(`Use at least ${PASSWORD_MIN} characters.`);
  if (value.length > PASSWORD_MAX) problems.push(`Use at most ${PASSWORD_MAX} characters.`);
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(value)).length;
  if (classes < 3) problems.push('Mix at least three of: lowercase, uppercase, digits and symbols.');
  const lowered = value.toLowerCase();
  if (identifiers.some((item) => item && item.length >= 4 && lowered.includes(String(item).toLowerCase()))) problems.push('Do not include your name, email or member ID.');
  return problems;
}
