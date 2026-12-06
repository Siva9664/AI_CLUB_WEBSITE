import { useEffect, useState } from 'react';
import { formatBytes } from './api';

export const MEMBER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
export const REGISTER_RE = /^[A-Za-z0-9][A-Za-z0-9/-]*$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const STATUS_TONE = { active: 'success', inactive: 'neutral', suspended: 'danger' };
export const STATUS_OPTIONS = [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'suspended', label: 'Suspended' }];

/** Debounces a fast-changing value (search boxes). */
export function useDebounced(value, delay = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** Saves text through the browser as a file download. */
export function downloadText(text, filename, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function validateStudent(form, { creating }) {
  const errors = {};
  const memberId = form.member_id.trim();
  const register = form.academic_roll_number.trim();
  if (memberId.length < 3) errors.member_id = 'Enter a member ID of at least 3 characters.';
  else if (!MEMBER_ID_RE.test(memberId)) errors.member_id = "Use letters, digits, '.', '_', '/' and '-' only.";
  if (register.length < 3) errors.academic_roll_number = 'Enter a register number of at least 3 characters.';
  else if (!REGISTER_RE.test(register)) errors.academic_roll_number = "Use letters, digits, '/' and '-' only.";
  if (form.name.trim().length < 2) errors.name = 'Enter the full name.';
  if (form.email.trim() && !EMAIL_RE.test(form.email.trim())) errors.email = 'Enter a valid email address.';
  if (form.academic_year && !(Number(form.academic_year) >= 1 && Number(form.academic_year) <= 6)) errors.academic_year = 'Choose a year from 1 to 6.';
  if (creating && form.send_email && !form.email.trim()) errors.email = 'An email address is needed to send the sign-in details.';
  return errors;
}

export function validateStaff(form, { creating }) {
  const errors = {};
  const memberId = form.member_id.trim();
  if (memberId.length < 3) errors.member_id = 'Enter a member ID of at least 3 characters.';
  else if (!MEMBER_ID_RE.test(memberId)) errors.member_id = "Use letters, digits, '.', '_', '/' and '-' only.";
  if (form.name.trim().length < 2) errors.name = 'Enter the full name.';
  if (!EMAIL_RE.test(form.email.trim())) errors.email = 'Enter a valid email address.';
  if (form.role_key.trim().length < 3) errors.role_key = 'Choose a role.';
  if (creating && form.send_email && !EMAIL_RE.test(form.email.trim())) errors.email = 'An email address is needed to send the sign-in details.';
  return errors;
}

const KEY_RE = /^[a-z][a-z0-9_]{2,40}$/;

export function validateRole(form, { creating }) {
  const errors = {};
  if (creating && !KEY_RE.test(form.key)) errors.key = 'Use 3 to 41 lowercase letters, digits or underscores, starting with a letter.';
  if (form.name.trim().length < 2) errors.name = 'Enter a role name of at least 2 characters.';
  return errors;
}

const GROUPS = [
  ['General', /^(site\.(name|description|timezone|copyright)|club\.|institution\.)/],
  ['Branding', /^branding\./],
  ['Contact', /^(contact\.|site\.url)/],
  ['Social', /^social\./],
  ['SEO', /^seo\./],
  ['Navigation and footer', /^(navigation\.|footer\.)/],
];
export const LONG = /(description|address|\.text|Description)$/;
export function groupFor(key) {
  return GROUPS.find(([, pattern]) => pattern.test(key))?.[0] || 'Behaviour';
}

/** Parses the editable text of a setting into the value the API expects; throws a user-facing message. */
export function parseDraft(setting, text) {
  if (setting.type === 'array') {
    let parsed;
    try { parsed = JSON.parse(text || '[]'); } catch { throw new Error('Enter valid JSON, for example [{"label":"About","to":"/about"}].'); }
    if (!Array.isArray(parsed)) throw new Error('This setting must be a JSON list.');
    return parsed;
  }
  return text;
}

export const EXTENSIONS = { image: ['.jpg', '.jpeg', '.jfif', '.png', '.webp'], video: ['.mp4', '.m4v', '.webm'], document: ['.pdf', '.docx', '.xlsx'] };
export const DEFAULT_LIMITS = { image: 10 * 1024 * 1024, document: 25 * 1024 * 1024, video: 200 * 1024 * 1024 };
/** Returns a user-facing message when the file cannot be uploaded, otherwise an empty string. */
export function validateUpload(file, limits = DEFAULT_LIMITS) {
  if (!file) return 'Choose a file to upload.';
  const dot = file.name.lastIndexOf('.');
  const extension = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  const kind = Object.keys(EXTENSIONS).find((key) => EXTENSIONS[key].includes(extension));
  if (!kind) return 'This file type is not accepted. Use JPEG, PNG, WebP, MP4, WebM, PDF, DOCX or XLSX.';
  if (file.size === 0) return 'The file is empty.';
  const limit = limits[kind] || DEFAULT_LIMITS[kind];
  if (file.size > limit) return `This ${kind} is ${formatBytes(file.size)}. The limit for ${kind}s is ${formatBytes(limit)}.`;
  return '';
}

