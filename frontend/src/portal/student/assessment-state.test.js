import { describe, expect, it } from 'vitest';
import { assessmentStatus, clockOffset, formatCountdown, hasEligibleAssessment, isAnswered, marksText, remainingSeconds, upcomingDeadlines } from './assessment-state';

describe('exam timer uses server time', () => {
  it('computes remaining time from the server clock, not the device clock', () => {
    // Device clock is 5 minutes fast relative to the server.
    const clientNow = Date.parse('2026-03-01T10:05:00Z');
    const offset = clockOffset('2026-03-01T10:00:00Z', clientNow);
    expect(offset).toBe(-300000);
    expect(remainingSeconds('2026-03-01T10:30:00Z', offset, clientNow)).toBe(1800);
    // Without the offset the device would wrongly show 25 minutes.
    expect(remainingSeconds('2026-03-01T10:30:00Z', 0, clientNow)).toBe(1500);
  });

  it('never goes negative and tolerates missing/invalid values', () => {
    expect(remainingSeconds('2026-03-01T10:00:00Z', 0, Date.parse('2026-03-01T11:00:00Z'))).toBe(0);
    expect(remainingSeconds(null, 0)).toBeNull();
    expect(remainingSeconds('nope', 0)).toBeNull();
    expect(clockOffset('nope', 1)).toBe(0);
  });

  it('formats countdowns', () => {
    expect(formatCountdown(65)).toBe('01:05');
    expect(formatCountdown(3725)).toBe('1:02:05');
    expect(formatCountdown(null)).toBe('--:--');
  });
});

describe('marks display', () => {
  it('shows only obtained / max when released', () => {
    expect(marksText({ visible: true, obtained: 7, max: 10, percentage: 70, rank: 2, answer_key: ['a'] })).toBe('7 / 10');
    expect(marksText({ visible: false })).toBeNull();
    expect(marksText({ visible: true, obtained: '7', max: 10 })).toBeNull();
    expect(marksText(null)).toBeNull();
  });
});

describe('assessment visibility and status', () => {
  it('Assessments appear only with an eligible assessment', () => {
    expect(hasEligibleAssessment([])).toBe(false);
    expect(hasEligibleAssessment([{ availability: 'closed' }])).toBe(false);
    expect(hasEligibleAssessment([{ availability: 'closed' }, { availability: 'upcoming' }])).toBe(true);
    expect(hasEligibleAssessment([{ availability: 'closed', active_attempt_id: 'a1' }])).toBe(true);
    expect(hasEligibleAssessment(undefined)).toBe(false);
  });

  it('labels states', () => {
    expect(assessmentStatus({ active_attempt_id: 'x' }).label).toBe('In progress');
    expect(assessmentStatus({ availability: 'open', can_start: true }).label).toBe('Open');
    expect(assessmentStatus({ availability: 'closed', attempts_used: 1 }).label).toBe('Attempted');
    expect(assessmentStatus({ availability: 'closed', attempts_used: 0 }).label).toBe('Closed');
  });

  it('orders upcoming deadlines soonest first and drops past/closed', () => {
    const now = Date.parse('2026-03-01T00:00:00Z');
    const list = upcomingDeadlines([
      { id: 'late', availability: 'open', closes_at: '2026-03-09T00:00:00Z' },
      { id: 'past', availability: 'open', closes_at: '2026-02-01T00:00:00Z' },
      { id: 'closed', availability: 'closed', closes_at: '2026-03-02T00:00:00Z' },
      { id: 'soon', availability: 'upcoming', closes_at: '2026-03-03T00:00:00Z' },
    ], now);
    expect(list.map((item) => item.id)).toEqual(['soon', 'late']);
  });

  it('detects answered responses per question type', () => {
    expect(isAnswered('mcq_single', { option_id: 'o1' })).toBe(true);
    expect(isAnswered('mcq_multi', { option_ids: [] })).toBe(false);
    expect(isAnswered('short_answer', { text: '  ' })).toBe(false);
    expect(isAnswered('coding', { code: 'print(1)', language: 'python' })).toBe(true);
    expect(isAnswered('descriptive', null)).toBe(false);
  });
});
