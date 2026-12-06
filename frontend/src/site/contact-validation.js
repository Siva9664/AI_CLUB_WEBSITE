// Client-side checks mirroring POST /api/v1/public/contact
// ({name, email, phone?, subject, message, website?}). The server re-validates.
export const CONTACT_LIMITS = Object.freeze({
  name: [2, 120],
  email: [3, 254],
  phone: [7, 20],
  subject: [3, 200],
  message: [10, 5000],
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+?[0-9][0-9\s-]{5,18}[0-9]$/;

export function normalizeContact(values) {
  return {
    name: String(values.name || '').trim(),
    email: String(values.email || '').trim(),
    phone: String(values.phone || '').trim(),
    subject: String(values.subject || '').trim(),
    message: String(values.message || '').trim(),
    website: String(values.website || ''),
  };
}

export function validateContact(values) {
  const v = normalizeContact(values);
  const errors = {};
  const length = (key, label) => {
    const [min, max] = CONTACT_LIMITS[key];
    if (v[key].length < min) errors[key] = `${label} must be at least ${min} characters.`;
    else if (v[key].length > max) errors[key] = `${label} must be at most ${max} characters.`;
  };
  if (!v.name) errors.name = 'Enter your name.'; else length('name', 'Name');
  if (!v.email) errors.email = 'Enter your email address.';
  else if (v.email.length > CONTACT_LIMITS.email[1] || !EMAIL.test(v.email)) errors.email = 'Enter a valid email address, like name@example.com.';
  if (v.phone && !PHONE.test(v.phone)) errors.phone = 'Enter a valid phone number (digits, spaces, dashes and an optional leading +).';
  if (!v.subject) errors.subject = 'Enter a subject.'; else length('subject', 'Subject');
  if (!v.message) errors.message = 'Enter your message.'; else length('message', 'Message');
  return errors;
}

/** Payload for the API: optional phone omitted when blank, honeypot always included. */
export function contactPayload(values) {
  const v = normalizeContact(values);
  const payload = { name: v.name, email: v.email, subject: v.subject, message: v.message, website: v.website };
  if (v.phone) payload.phone = v.phone;
  return payload;
}

/** Maps API validation issues ({location:[...,'field'], message}) onto form fields. */
export function issuesToErrors(issues) {
  const errors = {};
  for (const issue of Array.isArray(issues) ? issues : []) {
    const field = [...(issue.location || issue.loc || [])].reverse().find((part) => ['name', 'email', 'phone', 'subject', 'message'].includes(part));
    if (field && !errors[field]) errors[field] = issue.message || 'Check this field.';
  }
  return errors;
}
