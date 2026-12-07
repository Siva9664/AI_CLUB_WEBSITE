// Mirrors backend/app/core/passwords.py (the server remains authoritative). The common-password list is the same
// file as backend/app/core/common_passwords.txt (a test keeps them identical). Only the two password pages import
// this module, and both are lazy routes, so the list is never part of the entry bundle.
import commonList from './common-passwords.txt?raw';

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
const IDENTIFIER_MIN_CONTAINED = 4;
export const COMMON_PASSWORD_PROBLEM = 'This password is too common. Choose one that is harder to guess.';
export const PERSONAL_PASSWORD_PROBLEM = 'Do not use your member ID, roll number, email name or name in the password.';

let common;
function commonPasswords() {
  common ??= new Set(commonList.split('\n').filter(Boolean));
  return common;
}

const compact = (value) => value.toLowerCase().replace(/[^0-9a-z]/g, '');

/** Member ID, roll numbers, the name and the part of the email before the @, from a session or account object. */
export function accountIdentifiers(account = {}) {
  const email = String(account.email || '').split('@')[0];
  return [account.member_id, account.roll_number, account.academic_roll_number, account.name, email].map((value) => String(value || ''));
}

function identifierForms(identifier) {
  const lowered = String(identifier || '').trim().toLowerCase();
  const forms = new Set([lowered, compact(lowered)]);
  for (const part of lowered.split(/[^0-9a-z]+/)) if (part.length >= IDENTIFIER_MIN_CONTAINED) forms.add(part);
  forms.delete('');
  return forms;
}

export function passwordProblems(password, identifiers = []) {
  const value = String(password || '');
  const problems = [];
  if (value.length < PASSWORD_MIN) problems.push(`Use at least ${PASSWORD_MIN} characters.`);
  if (value.length > PASSWORD_MAX) problems.push(`Use at most ${PASSWORD_MAX} characters.`);
  const lowered = value.toLowerCase();
  const list = commonPasswords();
  if (list.has(lowered) || list.has(compact(lowered))) problems.push(COMMON_PASSWORD_PROBLEM);
  const candidates = [lowered, compact(lowered)];
  const personal = identifiers.some((identifier) => [...identifierForms(identifier)].some((form) => candidates.some((candidate) => form === candidate || (form.length >= IDENTIFIER_MIN_CONTAINED && candidate.includes(form)))));
  if (personal) problems.push(PERSONAL_PASSWORD_PROBLEM);
  return problems;
}
