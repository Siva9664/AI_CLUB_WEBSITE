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

const RETRYABLE = new Set([0, 429, 502, 503, 504]);

/** A busy or briefly unreachable server: 503 SERVER_BUSY, 429 from the proxy, gateway errors, no connection. */
export function isRetryable(error) {
  return RETRYABLE.has(error?.status);
}

/**
 * Runs `request` again while the server is busy, waiting Retry-After (or 1, 2, 4 … s) with ±25 % jitter so a
 * whole exam hall does not retry in step. Only for requests that are safe to repeat: answer saves (ordered by
 * client_seq), submit (Idempotency-Key), loading the attempt and starting (which resumes an existing attempt).
 * A 429 that asks for a longer wait than `maxWaitMs` (a real rate limit) is returned at once.
 */
export async function retryBusy(request, { attempts = 4, baseMs = 1000, maxWaitMs = 8000, onWait,
  sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), random = Math.random } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      const hinted = error?.retryAfter ? error.retryAfter * 1000 : baseMs * 2 ** (attempt - 1);
      if (attempt >= attempts || !isRetryable(error) || hinted > maxWaitMs) throw error;
      const wait = Math.round(hinted * (0.75 + random() * 0.5));
      onWait?.(wait, attempt, error);
      await sleep(wait);
    }
  }
}
