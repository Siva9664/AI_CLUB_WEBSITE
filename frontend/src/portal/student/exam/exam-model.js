// Pure helpers for the examination screen (unit tested in exam-model.test.js).
import { isAnswered } from '../assessment-state';

export const TEXT_LIMITS = Object.freeze({ short_answer: 2000, descriptive: 20000, coding: 100000 });
export const TYPE_LABEL = Object.freeze({
  mcq_single: 'Single choice', true_false: 'True or false', mcq_multi: 'Multiple choice',
  short_answer: 'Short answer', descriptive: 'Descriptive answer', coding: 'Coding (graded manually, code is not run)',
});

/** Answers keyed by question id from the server view: {response, flagged}. */
export function answersFromView(view) {
  const answers = {};
  for (const [questionId, entry] of Object.entries(view?.answers || {})) {
    answers[questionId] = { response: entry?.response ?? null, flagged: Boolean(entry?.flagged) };
  }
  return answers;
}

/** Palette state for one question: current / answered / unanswered, plus marked for review. */
export function paletteState(question, entry) {
  return { answered: isAnswered(question.type, entry?.response), marked: Boolean(entry?.flagged) };
}

export function paletteCounts(questions, answers) {
  let answered = 0;
  let marked = 0;
  for (const question of questions) {
    const state = paletteState(question, answers[question.id]);
    if (state.answered) answered += 1;
    if (state.marked) marked += 1;
  }
  return { total: questions.length, answered, unanswered: questions.length - answered, marked };
}

/** Strictly increasing client sequence numbers that survive a page reload. */
export function nextClientSeq(previous, now = Date.now()) {
  return Math.max(now, (Number(previous) || 0) + 1);
}

export function highestClientSeq(view) {
  return Object.values(view?.answers || {}).reduce((max, entry) => Math.max(max, Number(entry?.client_seq) || 0), 0);
}

/** Response objects in the shape the server validates. */
export function responseFor(type, value, language) {
  if (type === 'mcq_single' || type === 'true_false') return value ? { option_id: value } : null;
  if (type === 'mcq_multi') return Array.isArray(value) && value.length ? { option_ids: value } : null;
  if (type === 'coding') return { code: String(value ?? '').slice(0, TEXT_LIMITS.coding), language: String(language || '').slice(0, 60) };
  return { text: String(value ?? '').slice(0, TEXT_LIMITS[type] ?? 2000) };
}

export function toggleOption(selected, optionId) {
  const list = Array.isArray(selected) ? selected : [];
  return list.includes(optionId) ? list.filter((id) => id !== optionId) : [...list, optionId];
}

/**
 * Unsaved local drafts are re-applied after a reload only when they are newer
 * than what the server saved. `offsetMs` converts the client clock to server time.
 */
export function draftsToRestore(view, drafts, offsetMs = 0) {
  const restore = {};
  const questionIds = new Set((view?.questions || []).map((question) => question.id));
  for (const [questionId, draft] of Object.entries(drafts || {})) {
    if (!questionIds.has(questionId) || !draft || typeof draft.at !== 'number') continue;
    const saved = view?.answers?.[questionId]?.saved_at;
    const savedAt = saved ? Date.parse(saved) : Number.NEGATIVE_INFINITY;
    if (draft.at + offsetMs > savedAt) restore[questionId] = { response: draft.response ?? null, flagged: Boolean(draft.flagged) };
  }
  return restore;
}

/** Messages for attempt endpoints that mean the attempt is over. */
export function isAttemptOver(error) {
  return error?.status === 409 && (error.code === 'ATTEMPT_SUBMITTED' || error.code === 'DEADLINE_PASSED');
}

export function isNetworkError(error) {
  return error?.status === 0 || error?.status >= 500 || error?.status === 429;
}

export const SUBMISSION_REASON = Object.freeze({
  student: 'Submitted by you', expired: 'Submitted automatically when the time ran out', closed_by_admin: 'Submitted when the assessment was closed',
});

// Busy-server retries are shared with sign-in; re-exported here for the exam screens.
export { isRetryable, retryBusy } from '../../../lib/retry';
