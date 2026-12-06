// Presentation rules for the user-recovery preview (shared by the recovery components).
export const ACTIONS = ['create', 'update', 'unchanged', 'conflict', 'invalid'];

export const ACTION_META = {
  create: { label: 'Create', tone: 'success' },
  update: { label: 'Update', tone: 'cyan' },
  unchanged: { label: 'Unchanged', tone: 'neutral' },
  conflict: { label: 'Conflict', tone: 'warning' },
  invalid: { label: 'Invalid', tone: 'danger' },
};

const SENSITIVE_FIELD = /password|hash|secret|token|credential/i;

/** A row can be applied only when the backup would create or update an account. */
export function isSelectable(row) {
  return (row.action === 'create' || row.action === 'update') && Boolean(row.user_id);
}

export function formatValue(field, value) {
  if (SENSITIVE_FIELD.test(field)) return '(hidden)';
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function rowKey(row) {
  return String(row.row);
}

export function secondsUntil(iso, now = Date.now()) {
  const target = Date.parse(iso || '');
  return Number.isNaN(target) ? null : Math.floor((target - now) / 1000);
}
