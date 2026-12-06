// Form rules for the Notifications/Email administration page.

const SCOPE_LABEL = { all_students: 'All students', staff: 'All staff', everyone: 'Everyone', users: 'Selected accounts' };
export const SCOPES = [
  { value: 'all_students', label: 'All students' },
  { value: 'students', label: 'Selected students (department, year, batch, section or group)' },
  { value: 'staff', label: 'All staff' },
  { value: 'everyone', label: 'Everyone' },
];
export const FILTERS = [
  { key: 'departments', label: 'Departments', hint: 'For example: CSE, AI&DS' },
  { key: 'academic_years', label: 'Academic years', hint: 'Numbers 1 to 6, for example: 2, 3' },
  { key: 'batches', label: 'Batches', hint: 'For example: 2023-2027' },
  { key: 'sections', label: 'Sections', hint: 'For example: A, B' },
  { key: 'groups', label: 'Groups', hint: 'Student group or team names' },
];
export const EMPTY_FORM = { title: '', body: '', link: '/notifications', scope: 'all_students', send_email: false,
  departments: '', academic_years: '', batches: '', sections: '', groups: '' };

const splitList = (text) => text.split(',').map((value) => value.trim()).filter(Boolean);

/** Audience object accepted by the API (see backend/app/services/notifications/audience.py). */
export function buildAudience(form) {
  const audience = { scope: form.scope };
  if (form.scope !== 'students') return audience;
  for (const { key } of FILTERS) {
    const values = splitList(form[key] || '');
    if (!values.length) continue;
    audience[key] = key === 'academic_years' ? values.map(Number) : values;
  }
  return audience;
}

export function validateNotification(form) {
  const errors = {};
  if (form.title.trim().length < 3) errors.title = 'Enter a title of at least 3 characters.';
  if (!form.body.trim()) errors.body = 'Enter the message.';
  const link = form.link.trim();
  if (link && (!link.startsWith('/') || link.startsWith('//') || /\s|\\/.test(link))) errors.link = 'Use a path on this website, starting with "/".';
  if (form.scope === 'students') {
    if (!FILTERS.some(({ key }) => splitList(form[key] || '').length)) errors.filters = 'Enter at least one department, year, batch, section or group.';
    const years = splitList(form.academic_years || '');
    if (years.some((value) => !/^[1-6]$/.test(value))) errors.academic_years = 'Academic years must be numbers from 1 to 6.';
  }
  return errors;
}

export function describeAudience(audience) {
  if (!audience) return '';
  if (audience.scope !== 'students') return SCOPE_LABEL[audience.scope] || audience.scope;
  const parts = FILTERS.filter(({ key }) => audience[key]?.length).map(({ key, label }) => `${label.toLowerCase()}: ${audience[key].join(', ')}`);
  return `Students (${parts.join('; ')})`;
}
