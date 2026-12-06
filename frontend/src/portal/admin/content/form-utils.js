import { fromLocalInput, toLocalInput } from '../api';

export const STATUS_TONE = { published: 'success', draft: 'neutral', scheduled: 'info', archived: 'warning', hidden: 'warning' };

export const VISIBILITY_OPTIONS = [
  { value: 'PUBLIC', label: 'Public (website only)' },
  { value: 'STUDENTS_ONLY', label: 'Students only (portal)' },
  { value: 'BOTH', label: 'Public and students' },
  { value: 'PRIVATE', label: 'Private (administrators)' },
];
export const VISIBILITY_LABEL = Object.fromEntries(VISIBILITY_OPTIONS.map((option) => [option.value, option.label]));

const EMPTY_BY_TYPE = { checkbox: false, tags: '', lines: '', image: null, links: '' };

/** Form state for a field list from an API item (or empty defaults). */
export function toForm(fields, item) {
  const form = {};
  for (const field of fields) {
    const value = item ? item[field.key] : undefined;
    if (field.type === 'datetime') form[field.key] = toLocalInput(value);
    else if (field.type === 'tags') form[field.key] = Array.isArray(value) ? value.join(', ') : '';
    else if (field.type === 'lines') form[field.key] = Array.isArray(value) ? value.join('\n') : '';
    else if (field.type === 'links') form[field.key] = Array.isArray(value) ? value.map((link) => `${link.platform}: ${link.url}`).join('\n') : '';
    else if (field.type === 'checkbox') form[field.key] = Boolean(value);
    else if (field.type === 'image') form[field.key] = value || null;
    else form[field.key] = value ?? field.default ?? EMPTY_BY_TYPE[field.type] ?? '';
  }
  return form;
}

/** API body from form state; empty optional text becomes null when the field is `nullable`. */
export function toBody(fields, form) {
  const body = {};
  for (const field of fields) {
    const value = form[field.key];
    if (field.type === 'datetime') body[field.key] = fromLocalInput(value);
    else if (field.type === 'tags') body[field.key] = String(value).split(',').map((tag) => tag.trim()).filter(Boolean);
    else if (field.type === 'lines') body[field.key] = String(value).split('\n').map((line) => line.trim()).filter(Boolean);
    else if (field.type === 'links') {
      body[field.key] = String(value).split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
        const at = line.indexOf(':');
        return { platform: line.slice(0, at).trim(), url: line.slice(at + 1).trim() };
      });
    } else if (field.type === 'checkbox' || field.type === 'image') body[field.key] = value;
    else if (typeof value === 'string') body[field.key] = field.nullable && !value.trim() ? null : value.trim();
    else body[field.key] = value;
  }
  return body;
}

export function validate(fields, form) {
  const errors = {};
  for (const field of fields) {
    const value = form[field.key];
    if (field.required && (value === '' || value === null || value === undefined || (typeof value === 'string' && !value.trim()))) errors[field.key] = `Enter ${field.label.toLowerCase()}.`;
    else if (field.type === 'links' && String(value).trim()) {
      const bad = String(value).split('\n').map((line) => line.trim()).filter(Boolean).some((line) => !/^[^:]+:\s*https:\/\/\S+$/.test(line));
      if (bad) errors[field.key] = 'Use one "Name: https://…" per line.';
    } else if (field.type === 'url' && String(value).trim() && !/^https:\/\/\S+$/.test(String(value).trim())) errors[field.key] = 'Enter a link starting with https://.';
  }
  return errors;
}

