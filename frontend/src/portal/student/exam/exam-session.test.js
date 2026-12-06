import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../lib/apiV1';
import { draftsToRestore, nextClientSeq, paletteCounts, responseFor } from './exam-model';
import { AnswerSaver, EventLog, readDrafts, removeDraft, submitKey, writeDraft } from './exam-session';

describe('AnswerSaver', () => {
  beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => vi.useRealTimers());

  it('debounces typing into one save with a strictly increasing client sequence', async () => {
    const sent = [];
    const saver = new AnswerSaver({ seq: 5, send: async (id, body) => { sent.push([id, body]); } });
    saver.queue('q1', { response: { text: 'h' } });
    saver.queue('q1', { response: { text: 'he' } });
    saver.queue('q1', { response: { text: 'hello' } });
    await vi.advanceTimersByTimeAsync(800);
    expect(sent).toEqual([['q1', { response: { text: 'hello' }, flagged: false, client_seq: 1_000_700 }]]);
    saver.queue('q1', { response: { text: 'hello!' }, flagged: true }, 0);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent[1][1].client_seq).toBeGreaterThan(sent[0][1].client_seq);
    expect(sent[1][1].flagged).toBe(true);
  });

  it('keeps answers queued while offline and retries them', async () => {
    const statuses = [];
    let fail = true;
    const sent = [];
    const saver = new AnswerSaver({
      send: async (id, body) => { if (fail) throw new ApiError('offline', { status: 0 }); sent.push(body); },
      onStatus: (id, status) => statuses.push(status),
    });
    saver.queue('q1', { response: { option_id: 'a' } }, 0);
    await vi.advanceTimersByTimeAsync(1);
    expect(statuses).toEqual(['pending', 'saving', 'offline']);
    expect(saver.unsaved).toBe(1);
    fail = false;
    saver.retry();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toHaveLength(1);
    expect(statuses.at(-1)).toBe('saved');
    expect(saver.unsaved).toBe(0);
  });

  it('stops saving once the server says the attempt is over', async () => {
    const onOver = vi.fn();
    const send = vi.fn(async () => { throw new ApiError('Time is up.', { status: 409, code: 'DEADLINE_PASSED' }); });
    const saver = new AnswerSaver({ send, onOver });
    saver.queue('q1', { response: { text: 'x' } }, 0);
    await vi.advanceTimersByTimeAsync(1);
    expect(onOver).toHaveBeenCalledWith(expect.objectContaining({ code: 'DEADLINE_PASSED' }));
    saver.queue('q2', { response: { text: 'y' } }, 0);
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports validation errors without retrying', async () => {
    const statuses = [];
    const saver = new AnswerSaver({ send: async () => { throw new ApiError('Answers are limited to 2000 characters.', { status: 422 }); }, onStatus: (id, status, message) => statuses.push([status, message]) });
    saver.queue('q1', { response: { text: 'x' } }, 0);
    await vi.advanceTimersByTimeAsync(1);
    expect(statuses.at(-1)).toEqual(['error', 'Answers are limited to 2000 characters.']);
    expect(saver.unsaved).toBe(0);
  });

  it('flushAll saves pending answers immediately and reports what is still unsaved', async () => {
    const sent = [];
    const saver = new AnswerSaver({ send: async (id) => { if (id === 'bad') throw new ApiError('x', { status: 503 }); sent.push(id); } });
    saver.queue('q1', { response: { text: 'a' } });
    saver.queue('bad', { response: { text: 'b' } });
    await expect(saver.flushAll()).resolves.toBe(1);
    expect(sent).toEqual(['q1']);
  });
});

describe('EventLog', () => {
  it('batches at most 20 events and keeps a failed batch for later', async () => {
    const batches = [];
    let fail = true;
    const log = new EventLog({ send: async (events) => { if (fail) throw new ApiError('offline', { status: 0 }); batches.push(events); }, now: () => new Date('2026-03-01T10:00:00Z') });
    for (let index = 0; index < 25; index += 1) log.push('tab_switch');
    await log.flush();
    expect(log.size).toBe(25);
    fail = false;
    await log.flush();
    await log.flush();
    expect(batches.map((batch) => batch.length)).toEqual([20, 5]);
    expect(batches[0][0]).toEqual({ type: 'tab_switch', occurred_at: '2026-03-01T10:00:00.000Z', detail: {} });
  });
});

describe('local drafts and resume', () => {
  it('stores, restores newer drafts only and clears saved ones', () => {
    writeDraft('a1', 'q1', { response: { text: 'local' }, flagged: true }, localStorage, 2_000);
    writeDraft('a1', 'q2', { response: { text: 'old' } }, localStorage, 1_000);
    const view = { questions: [{ id: 'q1' }, { id: 'q2' }], answers: { q2: { saved_at: new Date(1_500).toISOString() } } };
    expect(draftsToRestore(view, readDrafts('a1'), 0)).toEqual({ q1: { response: { text: 'local' }, flagged: true } });
    removeDraft('a1', 'q1');
    expect(Object.keys(readDrafts('a1'))).toEqual(['q2']);
  });

  it('reuses one idempotency key per attempt', () => {
    expect(submitKey('a1')).toBe(submitKey('a1'));
    expect(submitKey('a2')).not.toBe(submitKey('a1'));
  });
});

describe('exam model', () => {
  it('builds server-shaped responses', () => {
    expect(responseFor('mcq_single', 'o1')).toEqual({ option_id: 'o1' });
    expect(responseFor('mcq_multi', [])).toBeNull();
    expect(responseFor('short_answer', 'x'.repeat(3000)).text).toHaveLength(2000);
    expect(responseFor('coding', 'print(1)', 'Python')).toEqual({ code: 'print(1)', language: 'Python' });
  });

  it('counts answered, unanswered and marked questions', () => {
    const questions = [{ id: 'a', type: 'mcq_single' }, { id: 'b', type: 'short_answer' }, { id: 'c', type: 'mcq_multi' }];
    expect(paletteCounts(questions, { a: { response: { option_id: 'x' } }, b: { response: { text: '' }, flagged: true } })).toEqual({ total: 3, answered: 1, unanswered: 2, marked: 1 });
  });

  it('client sequence numbers never go backwards', () => {
    expect(nextClientSeq(10, 5)).toBe(11);
    expect(nextClientSeq(10, 50)).toBe(50);
  });
});
