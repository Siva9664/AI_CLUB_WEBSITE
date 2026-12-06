import { describe, expect, it } from 'vitest';
import { buildPayload, DIFFICULTY_MODES, emptyForm, formFromConfig, availableFromBanks, maximumMarks, parseIdentifiers, questionsPerAttempt, validateAll, validateStep } from './assessment-config';

const BANKS = [
  { id: 'b1', approved_by_difficulty: { easy: 5, medium: 4, hard: 3 } },
  { id: 'b2', approved_by_difficulty: { easy: 1, medium: 0, hard: 2 } },
];

function filled(overrides = {}) {
  const form = emptyForm();
  Object.assign(form, { title: 'Quiz', opensAt: '2030-01-01T09:00', closesAt: '2030-01-01T12:00', bankIds: ['b1'] }, overrides);
  return form;
}

describe('difficulty modes', () => {
  it('offers exactly the 8 combinations', () => {
    expect(DIFFICULTY_MODES).toHaveLength(8);
    expect(new Set(DIFFICULTY_MODES.map((mode) => mode.levels.join('+'))).size).toBe(8);
  });

  it.each(DIFFICULTY_MODES.filter((mode) => mode.levels.length))('sends exact counts for $id and zero for the other levels', (mode) => {
    const counts = { easy: '', medium: '', hard: '' };
    mode.levels.forEach((level, index) => { counts[level] = String(index + 2); });
    const payload = buildPayload(filled({ modeId: mode.id, counts }));
    expect(payload.difficulty_mode).toBe('per_difficulty');
    for (const level of ['easy', 'medium', 'hard']) {
      expect(payload.counts[level]).toBe(mode.levels.includes(level) ? mode.levels.indexOf(level) + 2 : 0);
    }
    expect(payload.total_count).toBe(mode.levels.reduce((sum, level, index) => sum + index + 2, 0));
  });

  it('sends an unrestricted total for the any-difficulty mode', () => {
    const payload = buildPayload(filled({ modeId: 'any', totalCount: '12' }));
    expect(payload.difficulty_mode).toBe('unrestricted');
    expect(payload.total_count).toBe(12);
    expect(payload.counts).toEqual({ easy: 0, medium: 0, hard: 0 });
  });

  it('restores the mode from a saved configuration', () => {
    const form = formFromConfig({ difficulty_mode: 'per_difficulty', counts: { easy: 0, medium: 3, hard: 2 }, total_count: 5 });
    expect(form.modeId).toBe('medium+hard');
    expect(formFromConfig({ difficulty_mode: 'unrestricted', total_count: 9 }).modeId).toBe('any');
  });
});

describe('counts validation', () => {
  const available = availableFromBanks(BANKS, ['b1', 'b2']);

  it('adds up the approved questions of the chosen banks', () => {
    expect(available).toEqual({ easy: 6, medium: 4, hard: 5, total: 15 });
    expect(availableFromBanks(BANKS, ['b2'])).toEqual({ easy: 1, medium: 0, hard: 2, total: 3 });
  });

  it('requires a positive whole count for every selected level', () => {
    const errors = validateStep('difficulty', filled({ modeId: 'easy+hard', counts: { easy: '2', medium: '', hard: '' } }), { available });
    expect(errors.count_hard).toBeTruthy();
    expect(errors.count_easy).toBeUndefined();
    expect(errors.count_medium).toBeUndefined();
  });

  it('rejects counts above the available pool and fractions', () => {
    expect(validateStep('difficulty', filled({ modeId: 'medium', counts: { easy: '', medium: '5', hard: '' } }), { available }).count_medium).toMatch(/Only 4/);
    expect(validateStep('difficulty', filled({ modeId: 'medium', counts: { easy: '', medium: '1.5', hard: '' } }), { available }).count_medium).toBeTruthy();
  });

  it('sums the counts into the number of questions per attempt', () => {
    const form = filled({ counts: { easy: '3', medium: '2', hard: '1' } });
    expect(questionsPerAttempt(form)).toBe(6);
    expect(validateStep('difficulty', form, { available })).toEqual({});
  });

  it('caps the total at 200 questions', () => {
    const form = filled({ counts: { easy: '100', medium: '100', hard: '1' } });
    expect(validateStep('difficulty', form).counts).toMatch(/at most 200/);
  });

  it('validates the any-difficulty total against the pool', () => {
    expect(validateStep('difficulty', filled({ modeId: 'any', totalCount: '16' }), { available }).totalCount).toMatch(/Only 15/);
    expect(validateStep('difficulty', filled({ modeId: 'any', totalCount: '15' }), { available })).toEqual({});
  });
});

describe('marks, eligibility and the whole wizard', () => {
  it('computes the maximum marks for each scheme', () => {
    const base = filled({ counts: { easy: '10', medium: '10', hard: '10' } });
    expect(maximumMarks({ ...base, marks: { ...base.marks, scheme: 'equal', equal: '2' } })).toBe(60);
    expect(maximumMarks({ ...base, marks: { ...base.marks, scheme: 'per_difficulty', easy: '1', medium: '2', hard: '3' } })).toBe(60);
    expect(maximumMarks({ ...base, modeId: 'any', totalCount: '10', marks: { ...base.marks, scheme: 'per_difficulty', easy: '1', medium: '2', hard: '3' } })).toBeNull();
  });

  it('rejects a pass mark above the maximum and negative marks above the question marks', () => {
    const form = filled({ counts: { easy: '2', medium: '0', hard: '0' }, modeId: 'easy' });
    form.passing = { mode: 'marks', value: '5' };
    expect(validateStep('marks', form).passing).toMatch(/cannot exceed the maximum/);
    form.passing = { mode: 'percentage', value: '101' };
    expect(validateStep('marks', form).passing).toBeTruthy();
    form.passing = { mode: 'none', value: '' };
    form.negative = { mode: 'fixed', fixed: '2', easy: '0', medium: '0', hard: '0' };
    expect(validateStep('marks', form).negative_fixed).toBeTruthy();
    form.negative.fixed = '0.5';
    expect(validateStep('marks', form)).toEqual({});
  });

  it('needs a fixed set and marks for per-question marking', () => {
    const form = filled({ modeId: 'easy', counts: { easy: '1', medium: '', hard: '' } });
    form.marks.scheme = 'per_question';
    const errors = validateStep('marks', form);
    expect(errors.picked).toBeTruthy();
    expect(errors.selectionMode).toBeTruthy();
    form.selectionMode = 'fixed';
    form.picked = { q1: { marks: '4', difficulty: 'easy' } };
    expect(validateStep('marks', form)).toEqual({});
    form.picked = { q1: { marks: '4', difficulty: 'hard' } };
    expect(validateStep('marks', form).picked).toMatch(/exactly 1/);
  });

  it('requires a criterion for custom eligibility and parses identifiers', () => {
    const form = filled();
    form.eligibility.who = 'custom';
    expect(validateStep('eligibility', form).eligibility).toBeTruthy();
    form.eligibility.identifiers = '22AI001, 22ai001\n22AI002';
    expect(parseIdentifiers(form.eligibility.identifiers)).toEqual(['22AI001', '22AI002']);
    expect(validateStep('eligibility', form)).toEqual({});
    expect(buildPayload(form).eligibility.identifiers).toEqual(['22AI001', '22AI002']);
    expect(buildPayload(filled()).eligibility.all_students).toBe(true);
  });

  it('reports errors per step and a valid form passes every step', () => {
    expect(Object.keys(validateAll(emptyForm()))).toEqual(expect.arrayContaining(['basics', 'banks', 'difficulty']));
    const form = filled({ counts: { easy: '1', medium: '1', hard: '1' } });
    expect(validateAll(form, { available: availableFromBanks(BANKS, ['b1']) })).toEqual({});
  });

  it('checks the time window and duration', () => {
    const errors = validateStep('basics', filled({ closesAt: '2029-12-31T10:00', durationMinutes: '0' }));
    expect(errors.closesAt).toMatch(/after the opening/);
    expect(errors.durationMinutes).toBeTruthy();
  });
});
