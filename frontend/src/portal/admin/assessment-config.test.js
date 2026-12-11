import { describe, expect, it } from 'vitest';
import {
  bankPlanTotals, buildPayload, closesFrom, DIFFICULTY_MODES, emptyForm, formFromConfig, availableFromBanks, maximumMarks, newBankPlanItem, parseIdentifiers,
  questionsPerAttempt, requestedCounts, validateAll, validateStep, withSchedule,
} from './assessment-config';

const BANKS = [
  { id: 'b1', approved_by_difficulty: { easy: 5, medium: 4, hard: 3 } },
  { id: 'b2', approved_by_difficulty: { easy: 1, medium: 0, hard: 2 } },
];

function filled(overrides = {}) {
  const form = emptyForm();
  // The single-pool mode (every assessment created before per-bank allocation).
  Object.assign(form, { title: 'Quiz', opensAt: '2030-01-01T09:00', closesAt: '2030-01-01T12:00', allocation: 'pooled', bankIds: ['b1'] }, overrides);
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
    expect(Object.keys(validateAll(emptyForm()))).toEqual(['basics', 'banks']);
    expect(Object.keys(validateAll({ ...emptyForm(), allocation: 'pooled' }))).toEqual(expect.arrayContaining(['basics', 'banks', 'difficulty']));
    const form = filled({ counts: { easy: '1', medium: '1', hard: '1' } });
    expect(validateAll(form, { available: availableFromBanks(BANKS, ['b1']) })).toEqual({});
  });

  it('checks the time window and duration', () => {
    const errors = validateStep('basics', filled({ closesAt: '2029-12-31T10:00', durationMinutes: '0' }));
    expect(errors.closesAt).toMatch(/after the opening/);
    expect(errors.durationMinutes).toBeTruthy();
  });
});

describe('per-bank allocation', () => {
  const plan = (bankId, counts, extra = {}) => ({ ...newBankPlanItem(bankId), counts: { easy: '', medium: '', hard: '', ...counts }, ...extra });
  const BIG = [
    { id: 'py', title: 'Python Programming', approved_by_difficulty: { easy: 15, medium: 10, hard: 10 } },
    { id: 'db', title: 'Database Management', approved_by_difficulty: { easy: 8, medium: 6, hard: 6 } },
    { id: 'ml', title: 'Machine Learning', approved_by_difficulty: { easy: 4, medium: 4, hard: 4 } },
  ];
  const split = (bankPlan, overrides = {}) => ({
    ...emptyForm(), title: 'Midterm', opensAt: '2030-01-01T09:00', closesAt: '2030-01-01T12:00', bankPlan, bankIds: bankPlan.map((item) => item.bankId), ...overrides,
  });

  it('is the default for new assessments and adds up 20 + 10 = 30 questions and 52 marks', () => {
    expect(emptyForm().allocation).toBe('per_bank');
    const form = split([plan('py', { easy: '10', medium: '5', hard: '5' }), plan('db', { easy: '5', medium: '3', hard: '2' })], {
      marks: { scheme: 'per_difficulty', equal: '1', easy: '1', medium: '2', hard: '3' },
    });
    const totals = bankPlanTotals(form);
    expect(totals.rows.map((row) => row.total)).toEqual([20, 10]);
    expect([totals.easy, totals.medium, totals.hard, totals.total]).toEqual([15, 8, 7, 30]);
    expect(questionsPerAttempt(form)).toBe(30);
    expect(maximumMarks(form)).toBe(52);
    expect(requestedCounts(form)).toEqual({ easy: 15, medium: 8, hard: 7 });
    expect(validateAll(form, { banks: BIG })).toEqual({});
    const payload = buildPayload(form);
    expect(payload).toMatchObject({
      bank_allocation: 'per_bank', bank_ids: ['py', 'db'], total_count: 30, counts: { easy: 15, medium: 8, hard: 7 },
      banks: [
        { bank_id: 'py', difficulty_mode: 'per_difficulty', counts: { easy: 10, medium: 5, hard: 5 } },
        { bank_id: 'db', difficulty_mode: 'per_difficulty', counts: { easy: 5, medium: 3, hard: 2 } },
      ],
    });
  });

  it('supports three banks with an any-difficulty bank and only constant maximum marks', () => {
    const form = split([plan('py', { easy: '2' }), plan('db', {}, { modeId: 'any', totalCount: '4' }), plan('ml', { hard: '1' })]);
    expect(questionsPerAttempt(form)).toBe(7);
    expect(requestedCounts(form)).toEqual({ total: 7 });
    expect(buildPayload(form).banks[1]).toEqual({ bank_id: 'db', difficulty_mode: 'unrestricted', total_count: 4 });
    expect(maximumMarks({ ...form, marks: { ...form.marks, scheme: 'equal', equal: '2' } })).toBe(14);
    expect(maximumMarks({ ...form, marks: { scheme: 'per_difficulty', easy: '1', medium: '2', hard: '3' } })).toBeNull();
    expect(maximumMarks({ ...form, marks: { scheme: 'per_difficulty', easy: '2', medium: '2', hard: '2' } })).toBe(14);
  });

  it('validates counts per bank', () => {
    expect(validateStep('banks', split([]), { banks: BIG }).bankIds).toMatch(/at least one question bank/);
    const errors = validateStep('banks', split([
      plan('py', { easy: '16' }), plan('db', { easy: '-1' }), plan('ml', { medium: '1.5' }),
    ]), { banks: BIG });
    // Errors are keyed by row position.
    expect(errors.bank_0_easy).toMatch(/Only 15 approved easy/);
    expect(errors.bank_1_easy).toMatch(/whole number/);
    expect(errors.bank_2_medium).toMatch(/whole number/);
    expect(validateStep('banks', split([plan('py', {})]), { banks: BIG }).bank_0_total).toMatch(/at least one question/);
    expect(validateStep('banks', split([plan('py', {}, { modeId: 'any', totalCount: '40' })]), { banks: BIG }).bank_0_total).toMatch(/Only 35/);
    const twice = validateStep('banks', split([plan('py', { easy: '1' }), plan('py', { easy: '1' })]), { banks: BIG });
    expect(twice.bankIds).toMatch(/only once/);
    expect(twice.bank_1_bank).toMatch(/already in the list/);
    // An empty trailing row is ignored; a row with counts but no bank is not.
    expect(validateStep('banks', split([plan('py', { easy: '1' }), plan('', {})]), { banks: BIG })).toEqual({});
    expect(validateStep('banks', split([plan('py', { easy: '1' }), plan('', { easy: '2' })]), { banks: BIG }).bank_1_bank).toMatch(/Choose a question bank/);
    expect(validateStep('banks', split([plan('', {})]), { banks: BIG }).bankIds).toMatch(/at least one question bank/);
    // Marks by difficulty are checked on the same step.
    expect(validateStep('banks', split([plan('py', { easy: '1' })], { marks: { ...emptyForm().marks, easy: '0' } }), { banks: BIG }).marks_easy).toMatch(/above 0/);
    expect(validateStep('banks', split([plan('py', { easy: '150' }), plan('db', { easy: '60' })]), { banks: [{ id: 'py' }, { id: 'db' }] }).counts).toMatch(/at most 200/);
  });

  it('restores per-bank settings and keeps existing single-pool assessments as they were', () => {
    const form = formFromConfig({
      bank_allocation: 'per_bank', bank_ids: ['py', 'db'],
      banks: [
        { bank_id: 'py', difficulty_mode: 'per_difficulty', counts: { easy: 3, medium: 0, hard: 1 }, total_count: 4 },
        { bank_id: 'db', difficulty_mode: 'unrestricted', counts: { easy: 0, medium: 0, hard: 0 }, total_count: 6 },
      ],
    });
    expect(form.allocation).toBe('per_bank');
    expect(form.bankPlan.map(({ key: _key, ...item }) => item)).toEqual([
      { bankId: 'py', modeId: 'exact', counts: { easy: '3', medium: '', hard: '1' }, totalCount: '' },
      { bankId: 'db', modeId: 'any', counts: { easy: '', medium: '', hard: '' }, totalCount: '6' },
    ]);
    expect(new Set(form.bankPlan.map((item) => item.key)).size).toBe(2);
    expect(buildPayload({ ...form, title: 'x', opensAt: '2030-01-01T09:00', closesAt: '2030-01-01T12:00' }).banks[0]).not.toHaveProperty('key');
    const legacy = formFromConfig({ bank_allocation: 'pooled', bank_ids: ['py', 'db'], difficulty_mode: 'per_difficulty', counts: { easy: 3 } });
    expect(legacy.allocation).toBe('pooled');
    expect(buildPayload({ ...legacy, title: 'x' })).toMatchObject({ bank_allocation: 'pooled', banks: [], bank_ids: ['py', 'db'] });
  });
});

describe('closing time from opening time and duration', () => {
  it('adds the duration to the opening time, across midnight and month ends', () => {
    expect(closesFrom('2030-01-01T09:00', '30')).toBe('2030-01-01T09:30');
    expect(closesFrom('2030-01-31T23:30', 90)).toBe('2030-02-01T01:00');
    expect(closesFrom('', '30')).toBe('');
    expect(closesFrom('2030-01-01T09:00', '0')).toBe('');
    expect(closesFrom('2030-01-01T09:00', 'abc')).toBe('');
  });

  it('keeps the closing time in step until it is set by hand', () => {
    const form = { ...emptyForm(), durationMinutes: '30' };
    expect(withSchedule(form, { opensAt: '2030-01-01T09:00' })).toEqual({ opensAt: '2030-01-01T09:00', closesAt: '2030-01-01T09:30' });
    const opened = { ...form, opensAt: '2030-01-01T09:00', closesAt: '2030-01-01T09:30' };
    expect(withSchedule(opened, { durationMinutes: '45' })).toEqual({ durationMinutes: '45', closesAt: '2030-01-01T09:45' });
    // An unusable value leaves the last good closing time alone.
    expect(withSchedule(opened, { durationMinutes: '' })).toEqual({ durationMinutes: '' });
    const manual = { ...opened, closesAt: '2030-01-01T17:00', closesAuto: false };
    expect(withSchedule(manual, { durationMinutes: '45' })).toEqual({ durationMinutes: '45' });
  });

  it('treats a saved closing time as automatic only when it equals opening + duration', () => {
    const at = (local) => new Date(local).toISOString();
    expect(formFromConfig({ opens_at: at('2030-01-01T09:00'), closes_at: at('2030-01-01T10:00'), duration_minutes: 60 }).closesAuto).toBe(true);
    expect(formFromConfig({ opens_at: at('2030-01-01T09:00'), closes_at: at('2030-01-01T17:00'), duration_minutes: 60 }).closesAuto).toBe(false);
    expect(emptyForm().closesAuto).toBe(true);
  });
});
