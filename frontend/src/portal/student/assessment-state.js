// Pure helpers for the student assessment views (unit tested).

/** The Assessments nav item / dashboard section appear only for an eligible, currently relevant assessment. */
export function hasEligibleAssessment(items) {
  return (Array.isArray(items) ? items : []).some((item) => item.active_attempt_id || item.availability === 'open' || item.availability === 'upcoming');
}

export function assessmentStatus(item) {
  if (item.active_attempt_id) return { label: 'In progress', tone: 'warning' };
  if (item.availability === 'upcoming') return { label: 'Upcoming', tone: 'violet' };
  if (item.availability === 'open' && item.can_start) return { label: 'Open', tone: 'success' };
  if (item.attempts_used > 0) return { label: 'Attempted', tone: 'cyan' };
  return { label: 'Closed', tone: 'neutral' };
}

/** Upcoming deadlines (open or upcoming assessments with a closing time), soonest first. */
export function upcomingDeadlines(items, now = Date.now()) {
  return (Array.isArray(items) ? items : [])
    .filter((item) => item.closes_at && Date.parse(item.closes_at) > now && item.availability !== 'closed')
    .sort((a, b) => Date.parse(a.closes_at) - Date.parse(b.closes_at));
}

/** Remaining whole seconds using the SERVER clock: offset = serverNow − clientNowAtReceipt. */
export function remainingSeconds(deadline, offsetMs, clientNow = Date.now()) {
  if (!deadline) return null;
  const end = Date.parse(deadline);
  if (Number.isNaN(end)) return null;
  return Math.max(0, Math.ceil((end - (clientNow + offsetMs)) / 1000));
}

export function clockOffset(serverNow, clientNowAtReceipt = Date.now()) {
  const server = Date.parse(serverNow);
  return Number.isNaN(server) ? 0 : server - clientNowAtReceipt;
}

export function formatCountdown(seconds) {
  if (seconds === null || seconds === undefined) return '--:--';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** Only obtained / max are ever shown to students — never keys, percentages or ranks. */
export function marksText(result) {
  if (!result || result.visible !== true || typeof result.obtained !== 'number' || typeof result.max !== 'number') return null;
  return `${result.obtained} / ${result.max}`;
}

export function isAnswered(type, response) {
  if (!response) return false;
  if (type === 'mcq_multi') return Array.isArray(response.option_ids) && response.option_ids.length > 0;
  if (type === 'mcq_single' || type === 'true_false') return Boolean(response.option_id);
  if (type === 'coding') return Boolean(response.code && response.code.trim());
  return Boolean(response.text && response.text.trim());
}
