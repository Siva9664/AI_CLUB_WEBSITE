import { safeRedirect } from './apiV1';

/** Internal links only; anything else is shown without a link. */
export function notificationLink(link) {
  const safe = safeRedirect(link, '');
  return safe && !safe.startsWith('/api/') ? safe : null;
}
