// Shared helpers for the administration screens (all calls go to /api/v1).
import { API_BASE, ApiError } from '../../lib/apiV1';

/** Query string from an object; empty, null and undefined values are skipped. */
export function query(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === '' || value === null || value === undefined) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

function filenameFrom(response, fallback) {
  const header = response.headers.get('Content-Disposition') || '';
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
  if (!match) return fallback;
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

/** Downloads a file from /api/v1 (cookie session) and saves it through the browser. */
export async function downloadFile(path, fallbackName = 'download') {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { credentials: 'include', cache: 'no-store' });
  } catch {
    throw new ApiError('Unable to reach the server. Check your connection and try again.', { status: 0 });
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(typeof data?.error === 'string' ? data.error : 'The file could not be downloaded.', { status: response.status, code: data?.code });
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filenameFrom(response, fallbackName);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Message plus per-field issues from an API error. */
export function errorText(error) {
  if (!error) return '';
  const issues = Array.isArray(error.issues) ? error.issues.filter((item) => typeof item === 'string') : [];
  return issues.length ? `${error.message} ${issues.join(' ')}` : error.message || 'The request could not be completed.';
}

export const TYPE_LABELS = Object.freeze({
  mcq_single: 'Single choice', mcq_multi: 'Multiple choice', true_false: 'True / false',
  short_answer: 'Short answer', descriptive: 'Descriptive', coding: 'Coding',
});
export const DIFFICULTY_TONE = Object.freeze({ easy: 'success', medium: 'warning', hard: 'danger' });
export const QUESTION_TYPES = Object.keys(TYPE_LABELS);

/** ISO timestamp to the value of a datetime-local input (browser local time). */
export function toLocalInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}
