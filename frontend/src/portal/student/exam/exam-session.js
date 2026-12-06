// Autosave queue and integrity-event log for an assessment attempt.
// Plain classes (no React) so the behaviour is unit tested directly.
import { isAttemptOver, isNetworkError, nextClientSeq } from './exam-model';

/**
 * Saves answers one question at a time with strictly increasing client
 * sequence numbers. Text is debounced; network failures stay queued and are
 * retried; "attempt over" errors stop all saving.
 *   send(questionId, {response, flagged, client_seq}) → Promise
 *   onStatus(questionId, 'pending'|'saving'|'saved'|'offline'|'error', message?)
 *   onOver(error)
 */
export class AnswerSaver {
  constructor({ send, onStatus = () => {}, onOver = () => {}, seq = 0, debounceMs = 700, timers = globalThis }) {
    this.send = send;
    this.onStatus = onStatus;
    this.onOver = onOver;
    this.seq = seq;
    this.debounceMs = debounceMs;
    this.timers = timers;
    this.queued = new Map();
    this.inflight = new Map();
    this.handles = new Map();
    this.over = false;
  }

  queue(questionId, entry, delay = this.debounceMs) {
    if (this.over) return;
    this.queued.set(questionId, entry);
    this.onStatus(questionId, 'pending');
    this.#schedule(questionId, delay);
  }

  #schedule(questionId, delay) {
    const existing = this.handles.get(questionId);
    if (existing) this.timers.clearTimeout(existing);
    this.handles.set(questionId, this.timers.setTimeout(() => { this.handles.delete(questionId); this.flush(questionId); }, delay));
  }

  /** Sends the latest queued value for a question. Resolves to true when nothing is left unsaved. */
  async flush(questionId) {
    if (this.over) return false;
    if (this.inflight.has(questionId)) {
      await this.inflight.get(questionId);
      return this.queued.has(questionId) ? this.flush(questionId) : true;
    }
    const entry = this.queued.get(questionId);
    if (!entry) return true;
    this.queued.delete(questionId);
    this.seq = nextClientSeq(this.seq);
    const body = { response: entry.response ?? null, flagged: Boolean(entry.flagged), client_seq: this.seq };
    this.onStatus(questionId, 'saving');
    let ok = false;
    const request = (async () => {
      try {
        await this.send(questionId, body);
        ok = true;
        if (!this.queued.has(questionId)) this.onStatus(questionId, 'saved');
      } catch (error) {
        if (isAttemptOver(error)) {
          this.over = true;
          this.dispose();
          this.onOver(error);
        } else if (isNetworkError(error)) {
          if (!this.queued.has(questionId)) this.queued.set(questionId, entry);
          this.onStatus(questionId, 'offline', error.message);
        } else {
          this.onStatus(questionId, 'error', error.message);
        }
      }
    })();
    this.inflight.set(questionId, request);
    await request;
    this.inflight.delete(questionId);
    if (ok && this.queued.has(questionId) && !this.handles.has(questionId)) return this.flush(questionId);
    return ok && !this.queued.has(questionId);
  }

  /** Retries everything still queued (after reconnecting). */
  retry() {
    for (const questionId of [...this.queued.keys()]) {
      if (!this.handles.has(questionId) && !this.inflight.has(questionId)) this.flush(questionId);
    }
  }

  /** Saves everything now (before submitting). Resolves to the number of questions still unsaved. */
  async flushAll() {
    for (const [questionId, handle] of this.handles) { this.timers.clearTimeout(handle); this.handles.delete(questionId); }
    const ids = new Set([...this.queued.keys(), ...this.inflight.keys()]);
    await Promise.all([...ids].map((questionId) => this.flush(questionId)));
    return this.queued.size;
  }

  get unsaved() { return this.queued.size + this.inflight.size; }

  dispose() {
    for (const handle of this.handles.values()) this.timers.clearTimeout(handle);
    this.handles.clear();
  }
}

/**
 * Integrity events (tab switches, fullscreen exits, copy/paste …) are batched
 * and sent at most 20 at a time; failed batches are kept (up to `max`).
 * Events are only recorded — they never submit the attempt.
 */
export class EventLog {
  constructor({ send, max = 200, now = () => new Date() }) {
    this.send = send;
    this.max = max;
    this.now = now;
    this.items = [];
    this.sending = null;
  }

  push(type, detail = {}) {
    this.items.push({ type, occurred_at: this.now().toISOString(), detail });
    if (this.items.length > this.max) this.items.splice(0, this.items.length - this.max);
  }

  async flush() {
    if (this.sending) return this.sending;
    if (!this.items.length) return undefined;
    const batch = this.items.splice(0, 20);
    this.sending = this.send(batch)
      .catch((error) => {
        if (!isAttemptOver(error) && error?.status !== 422) this.items.unshift(...batch);
      })
      .finally(() => { this.sending = null; });
    return this.sending;
  }

  get size() { return this.items.length; }
}

const DRAFT_PREFIX = 'aiclub-exam-draft:';

export function readDrafts(attemptId, storage = globalThis.localStorage) {
  try { return JSON.parse(storage?.getItem(DRAFT_PREFIX + attemptId) || '{}') || {}; } catch { return {}; }
}

export function writeDraft(attemptId, questionId, entry, storage = globalThis.localStorage, now = Date.now()) {
  try {
    const drafts = readDrafts(attemptId, storage);
    drafts[questionId] = { response: entry.response ?? null, flagged: Boolean(entry.flagged), at: now };
    storage?.setItem(DRAFT_PREFIX + attemptId, JSON.stringify(drafts));
  } catch { /* storage full or disabled: the server copy still exists */ }
}

export function removeDraft(attemptId, questionId, storage = globalThis.localStorage) {
  try {
    const drafts = readDrafts(attemptId, storage);
    if (!(questionId in drafts)) return;
    delete drafts[questionId];
    if (Object.keys(drafts).length) storage?.setItem(DRAFT_PREFIX + attemptId, JSON.stringify(drafts));
    else storage?.removeItem(DRAFT_PREFIX + attemptId);
  } catch { /* ignore */ }
}

export function clearDrafts(attemptId, storage = globalThis.localStorage) {
  try { storage?.removeItem(DRAFT_PREFIX + attemptId); } catch { /* ignore */ }
}

/** One idempotency key per attempt so a retried submit is never applied twice. */
export function submitKey(attemptId, storage = globalThis.sessionStorage) {
  const name = `aiclub-exam-submit:${attemptId}`;
  try {
    const existing = storage?.getItem(name);
    if (existing) return existing;
    const key = globalThis.crypto?.randomUUID?.() || `${attemptId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    storage?.setItem(name, key);
    return key;
  } catch {
    return `${attemptId}-submit`;
  }
}
