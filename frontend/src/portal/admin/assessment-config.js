// Pure model for the assessment wizard: form state, the 8 difficulty modes,
// validation and the request payload. Unit tested in assessment-config.test.js.
import { fromLocalInput, toLocalInput } from './api';

export const LEVELS = ['easy', 'medium', 'hard'];
export const MAX_QUESTIONS = 200;

/** Every way to draw questions by difficulty: any, the three single levels, the three pairs and all three. */
export const DIFFICULTY_MODES = Object.freeze([
  { id: 'any', label: 'Any difficulty', levels: [] },
  { id: 'easy', label: 'Easy only', levels: ['easy'] },
  { id: 'medium', label: 'Medium only', levels: ['medium'] },
  { id: 'hard', label: 'Hard only', levels: ['hard'] },
  { id: 'easy+medium', label: 'Easy and medium', levels: ['easy', 'medium'] },
  { id: 'easy+hard', label: 'Easy and hard', levels: ['easy', 'hard'] },
  { id: 'medium+hard', label: 'Medium and hard', levels: ['medium', 'hard'] },
  { id: 'easy+medium+hard', label: 'Easy, medium and hard', levels: ['easy', 'medium', 'hard'] },
]);

export const STEPS = Object.freeze([
  { id: 'basics', label: 'Basic information' },
  { id: 'banks', label: 'Question banks and marks' },
  { id: 'difficulty', label: 'Difficulty and counts' },
  { id: 'marks', label: 'Marks' },
  { id: 'eligibility', label: 'Eligibility' },
  { id: 'settings', label: 'Settings' },
  { id: 'preview', label: 'Preview' },
  { id: 'publish', label: 'Publish' },
]);

/** The steps shown for this form: with per-bank selection the counts are set on the banks step, so there is no
 * separate difficulty step. */
export function wizardSteps(form) {
  return perBank(form) ? STEPS.filter((step) => step.id !== 'difficulty') : STEPS;
}

export function modeById(id) {
  return DIFFICULTY_MODES.find((mode) => mode.id === id) || DIFFICULTY_MODES[0];
}

/** How the selected banks supply questions: an exact number from each bank, or one pool drawn from all of them. */
export const ALLOCATIONS = Object.freeze([
  { id: 'per_bank', label: 'Set questions per bank', description: 'Each bank contributes its own number of questions' },
  { id: 'pooled', label: 'One pool from all banks', description: 'The counts are drawn from the selected banks together' },
]);

let rowSequence = 0;

/** A row of the per-bank table: a bank (blank until chosen) and exact counts by difficulty, or a total drawn from any
 * difficulty. `key` only identifies the row on screen and is never sent to the server. */
export function newBankPlanItem(bankId = '') {
  rowSequence += 1;
  return { key: `row-${rowSequence}`, bankId, modeId: 'exact', counts: { easy: '', medium: '', hard: '' }, totalCount: '' };
}

/** Rows that take part in the assessment: those with a bank chosen. */
export const chosenRows = (form) => (form.bankPlan || []).filter((item) => item.bankId);

const blankRow = (item) => !item.bankId && !item.totalCount && LEVELS.every((level) => !item.counts[level]);

const pad = (value) => String(value).padStart(2, '0');

/** The closing time that gives exactly one duration after the opening time, as a datetime-local value ('' if either is unusable). */
export function closesFrom(opensAt, durationMinutes) {
  const minutes = Number(durationMinutes);
  if (!opensAt || !Number.isInteger(minutes) || minutes < 1) return '';
  const opens = new Date(opensAt);
  if (Number.isNaN(opens.getTime())) return '';
  const closes = new Date(opens.getTime() + minutes * 60000);
  return `${closes.getFullYear()}-${pad(closes.getMonth() + 1)}-${pad(closes.getDate())}T${pad(closes.getHours())}:${pad(closes.getMinutes())}`;
}

/** Applies a change to the opening time or duration, recalculating the closing time while it follows them. */
export function withSchedule(form, patch) {
  const next = { ...form, ...patch };
  if (!next.closesAuto) return patch;
  const closesAt = closesFrom(next.opensAt, next.durationMinutes);
  return closesAt ? { ...patch, closesAt } : patch;
}

export function emptyForm() {
  return {
    title: '', description: '', instructions: '', category: '', opensAt: '', closesAt: '', closesAuto: true, durationMinutes: '60',
    allocation: 'per_bank', bankPlan: [newBankPlanItem()],
    bankIds: [], questionTypes: [], selectionMode: 'randomized',
    modeId: 'easy+medium+hard', counts: { easy: '', medium: '', hard: '' }, totalCount: '',
    marks: { scheme: 'per_difficulty', equal: '1', easy: '1', medium: '2', hard: '3' }, picked: {},
    negative: { mode: 'none', fixed: '0', easy: '0', medium: '0', hard: '0' },
    passing: { mode: 'none', value: '' },
    eligibility: { who: 'all', studentIds: [], students: {}, identifiers: '', groupIds: [], departments: [], academicYears: [], batches: [], sections: [] },
    randomizeQuestions: false, randomizeOptions: false, attemptLimit: '1', marksVisible: false,
  };
}

const text = (value) => (value === null || value === undefined ? '' : String(value));

/** Wizard state from an assessment's stored `config`. */
export function formFromConfig(config = {}, marksVisible = false) {
  const base = emptyForm();
  const counts = config.counts || {};
  const levels = LEVELS.filter((level) => Number(counts[level]) > 0);
  const modeId = config.difficulty_mode === 'unrestricted' ? 'any' : (DIFFICULTY_MODES.find((mode) => mode.levels.join('+') === levels.join('+') && levels.length)?.id || base.modeId);
  const marks = config.marks || {};
  const negative = config.negative || {};
  const passing = config.passing || {};
  const rules = config.eligibility || {};
  const custom = Boolean(rules.student_ids?.length || rules.identifiers?.length || rules.group_ids?.length || rules.departments?.length
    || rules.academic_years?.length || rules.batches?.length || rules.sections?.length);
  const picked = {};
  for (const id of config.question_ids || []) picked[id] = { marks: text(marks.per_question?.[id]) };
  const allocation = config.bank_allocation === 'per_bank' ? 'per_bank' : (config.bank_ids?.length ? 'pooled' : base.allocation);
  const bankPlan = (config.banks || []).map((bank) => {
    const any = bank.difficulty_mode === 'unrestricted';
    const value = (level) => (any || !bank.counts?.[level] ? '' : text(bank.counts[level]));
    return { ...newBankPlanItem(bank.bank_id), modeId: any ? 'any' : 'exact', counts: { easy: value('easy'), medium: value('medium'), hard: value('hard') }, totalCount: any ? text(bank.total_count) : '' };
  });
  if (allocation === 'per_bank' && !bankPlan.length) bankPlan.push(newBankPlanItem());
  return {
    ...base,
    allocation, bankPlan,
    title: config.title || '', description: config.description || '', instructions: config.instructions || '', category: config.category || '',
    opensAt: toLocalInput(config.opens_at), closesAt: toLocalInput(config.closes_at), durationMinutes: text(config.duration_minutes ?? 60),
    // A saved closing time that equals opening + duration keeps following them; any other one was set by hand.
    closesAuto: !config.closes_at || toLocalInput(config.closes_at) === closesFrom(toLocalInput(config.opens_at), config.duration_minutes ?? 60),
    bankIds: config.bank_ids || [], questionTypes: config.question_types || [], selectionMode: config.selection_mode || 'randomized',
    modeId,
    counts: { easy: modeId === 'any' ? '' : text(counts.easy || ''), medium: modeId === 'any' ? '' : text(counts.medium || ''), hard: modeId === 'any' ? '' : text(counts.hard || '') },
    totalCount: modeId === 'any' ? text(config.total_count || '') : '',
    marks: { scheme: marks.scheme || 'equal', equal: text(marks.equal ?? 1), easy: text(marks.easy ?? 1), medium: text(marks.medium ?? 2), hard: text(marks.hard ?? 3) },
    picked,
    negative: { mode: negative.mode || 'none', fixed: text(negative.fixed ?? 0), easy: text(negative.easy ?? 0), medium: text(negative.medium ?? 0), hard: text(negative.hard ?? 0) },
    passing: { mode: passing.mode || 'none', value: text(passing.value ?? '') },
    eligibility: {
      who: rules.all_students && !custom ? 'all' : (custom ? 'custom' : 'all'),
      studentIds: rules.student_ids || [], students: {}, identifiers: (rules.identifiers || []).join('\n'), groupIds: rules.group_ids || [],
      departments: rules.departments || [], academicYears: rules.academic_years || [], batches: rules.batches || [], sections: rules.sections || [],
    },
    randomizeQuestions: Boolean(config.randomize_questions), randomizeOptions: Boolean(config.randomize_options),
    attemptLimit: text(config.attempt_limit ?? 1), marksVisible: Boolean(marksVisible),
  };
}

export function parseIdentifiers(value) {
  const seen = new Set();
  const result = [];
  for (const part of String(value || '').split(/[\n,;]+/)) {
    const item = part.trim();
    if (item && !seen.has(item.toLowerCase())) { seen.add(item.toLowerCase()); result.push(item); }
  }
  return result;
}

const number = (value) => (value === '' || value === null || value === undefined ? Number.NaN : Number(value));
const wholeNumber = (value) => Number.isInteger(number(value));
const twoPlaces = (value) => Number.isFinite(number(value)) && Math.abs(number(value) * 100 - Math.round(number(value) * 100)) < 1e-7;

const whole = (value) => (wholeNumber(value) ? Number(value) : 0);

/** Requested questions per selected bank and in total (per-bank mode). */
export function bankPlanTotals(form) {
  const rows = chosenRows(form).map((item) => {
    if (item.modeId === 'any') return { bankId: item.bankId, any: true, easy: 0, medium: 0, hard: 0, total: whole(item.totalCount) };
    const easy = whole(item.counts.easy); const medium = whole(item.counts.medium); const hard = whole(item.counts.hard);
    return { bankId: item.bankId, any: false, easy, medium, hard, total: easy + medium + hard };
  });
  const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
  return { rows, easy: sum('easy'), medium: sum('medium'), hard: sum('hard'), total: sum('total'), anyDifficulty: rows.some((row) => row.any) };
}

export const perBank = (form) => form.allocation === 'per_bank';

/** Difficulty levels whose marks matter (every level when any bank or the pool draws from any difficulty). */
export function levelsInUse(form) {
  if (perBank(form)) {
    const totals = bankPlanTotals(form);
    return totals.anyDifficulty ? LEVELS : LEVELS.filter((level) => totals[level] > 0);
  }
  const mode = modeById(form.modeId);
  return mode.levels.length ? mode.levels : LEVELS;
}

/** Exact number of questions each student receives. */
export function questionsPerAttempt(form) {
  if (perBank(form)) return bankPlanTotals(form).total;
  const mode = modeById(form.modeId);
  if (!mode.levels.length) return wholeNumber(form.totalCount) ? Number(form.totalCount) : 0;
  return mode.levels.reduce((sum, level) => sum + (wholeNumber(form.counts[level]) ? Number(form.counts[level]) : 0), 0);
}

/** Requested counts keyed like the server: easy/medium/hard, or total. */
export function requestedCounts(form) {
  if (perBank(form)) {
    const totals = bankPlanTotals(form);
    if (totals.anyDifficulty) return { total: totals.total };
    return Object.fromEntries(LEVELS.filter((level) => totals[level] > 0).map((level) => [level, totals[level]]));
  }
  const mode = modeById(form.modeId);
  if (!mode.levels.length) return { total: questionsPerAttempt(form) };
  return Object.fromEntries(mode.levels.map((level) => [level, wholeNumber(form.counts[level]) ? Number(form.counts[level]) : 0]));
}

/** Sum of the approved questions in the chosen banks, by difficulty. */
export function availableFromBanks(banks, bankIds) {
  const result = { easy: 0, medium: 0, hard: 0, total: 0 };
  for (const bank of banks) {
    if (!bankIds.includes(bank.id)) continue;
    for (const level of LEVELS) result[level] += Number(bank.approved_by_difficulty?.[level]) || 0;
  }
  result.total = result.easy + result.medium + result.hard;
  return result;
}

/** Maximum marks when it does not depend on which questions are drawn (null otherwise). */
export function maximumMarks(form) {
  const mode = modeById(form.modeId);
  const count = questionsPerAttempt(form);
  if (!count) return null;
  if (form.marks.scheme === 'equal') return number(form.marks.equal) * count;
  if (form.marks.scheme === 'per_difficulty' && perBank(form)) {
    const totals = bankPlanTotals(form);
    const exact = LEVELS.reduce((sum, level) => sum + number(form.marks[level]) * totals[level], 0);
    if (!totals.anyDifficulty) return exact;
    const values = new Set([form.marks.easy, form.marks.medium, form.marks.hard].map(Number));
    const anyCount = totals.rows.filter((row) => row.any).reduce((sum, row) => sum + row.total, 0);
    return values.size === 1 ? exact + number(form.marks.easy) * anyCount : null;
  }
  if (form.marks.scheme === 'per_difficulty') {
    if (mode.levels.length) return mode.levels.reduce((sum, level) => sum + number(form.marks[level]) * (Number(form.counts[level]) || 0), 0);
    const values = new Set([form.marks.easy, form.marks.medium, form.marks.hard].map(Number));
    return values.size === 1 ? number(form.marks.easy) * count : null;
  }
  const ids = Object.keys(form.picked);
  if (ids.length && ids.every((id) => Number.isFinite(number(form.picked[id].marks)))) return ids.reduce((sum, id) => sum + number(form.picked[id].marks), 0);
  return null;
}

function validateBasics(form, errors) {
  if (!form.title.trim()) errors.title = 'Enter a title.';
  else if (form.title.trim().length > 160) errors.title = 'The title can have at most 160 characters.';
  const duration = number(form.durationMinutes);
  if (!Number.isInteger(duration) || duration < 1 || duration > 360) errors.durationMinutes = 'Duration must be a whole number from 1 to 360 minutes.';
  if (!form.opensAt) errors.opensAt = 'Set the opening time.';
  if (!form.closesAt) errors.closesAt = 'Set the closing time.';
  if (form.opensAt && form.closesAt && new Date(form.closesAt) <= new Date(form.opensAt)) errors.closesAt = 'The closing time must be after the opening time.';
}

function validateCounts(form, available, errors) {
  const mode = modeById(form.modeId);
  if (!mode.levels.length) {
    const total = number(form.totalCount);
    if (!Number.isInteger(total) || total < 1) errors.totalCount = 'Enter how many questions each student receives.';
    else if (total > MAX_QUESTIONS) errors.totalCount = `At most ${MAX_QUESTIONS} questions.`;
    else if (available && total > available.total) errors.totalCount = `Only ${available.total} approved questions are available.`;
    return;
  }
  for (const level of mode.levels) {
    const value = number(form.counts[level]);
    if (!Number.isInteger(value) || value < 1) errors[`count_${level}`] = `Enter a whole number of ${level} questions (at least 1).`;
    else if (available && value > available[level]) errors[`count_${level}`] = `Only ${available[level]} approved ${level} questions are available.`;
  }
  if (questionsPerAttempt(form) > MAX_QUESTIONS) errors.counts = `An assessment can have at most ${MAX_QUESTIONS} questions in total.`;
}

/** Per-bank checks: a bank chosen in every row that has counts, each bank once, whole non-negative counts, at least one
 * question per bank and no more than the bank holds. Errors are keyed by row position: `bank_<row>_<field>`. */
export function validateBankPlan(form, banks, errors) {
  const rows = (form.bankPlan || []).map((item, index) => ({ item, index })).filter(({ item }) => !blankRow(item));
  if (!rows.some(({ item }) => item.bankId)) { errors.bankIds = 'Add at least one question bank.'; if (!rows.length) return; }
  const seen = new Set();
  for (const { item, index } of rows) {
    const key = `bank_${index}`;
    if (!item.bankId) { errors[`${key}_bank`] = 'Choose a question bank for this row.'; continue; }
    if (seen.has(item.bankId)) { errors[`${key}_bank`] = 'This question bank is already in the list.'; errors.bankIds = 'Each question bank can be added only once.'; continue; }
    seen.add(item.bankId);
    const bank = (banks || []).find((candidate) => candidate.id === item.bankId);
    const have = (level) => Number(bank?.approved_by_difficulty?.[level]) || 0;
    if (item.modeId === 'any') {
      const total = number(item.totalCount);
      const available = LEVELS.reduce((sum, level) => sum + have(level), 0);
      if (!Number.isInteger(total) || total < 1) errors[`${key}_total`] = 'Enter a whole number of questions (at least 1).';
      else if (bank && total > available) errors[`${key}_total`] = `Only ${available} approved questions are available in this bank.`;
      continue;
    }
    let total = 0;
    for (const level of LEVELS) {
      const raw = item.counts[level];
      if (raw === '' || raw === null || raw === undefined) continue;
      const value = number(raw);
      if (!Number.isInteger(value) || value < 0) errors[`${key}_${level}`] = 'Enter a whole number (0 or more).';
      else if (bank && value > have(level)) errors[`${key}_${level}`] = `Only ${have(level)} approved ${level} questions.`;
      else total += value;
    }
    if (total < 1 && !LEVELS.some((level) => errors[`${key}_${level}`])) errors[`${key}_total`] = 'Request at least one question from this bank.';
  }
  if (bankPlanTotals(form).total > MAX_QUESTIONS) errors.counts = `An assessment can have at most ${MAX_QUESTIONS} questions in total.`;
  // Marks by difficulty are set on the same step in per-bank mode.
  if (form.marks.scheme === 'per_difficulty') {
    for (const level of levelsInUse(form)) if (!positiveMark(form.marks[level])) errors[`marks_${level}`] = 'Enter marks above 0.';
  }
}

const positiveMark = (value) => Number.isFinite(number(value)) && number(value) > 0 && number(value) <= 1000 && twoPlaces(value);

function validateMarks(form, errors) {
  const mode = modeById(form.modeId);
  const positive = (value) => Number.isFinite(number(value)) && number(value) > 0 && number(value) <= 1000 && twoPlaces(value);
  const scheme = form.marks.scheme;
  if (scheme === 'equal' && !positive(form.marks.equal)) errors.marks_equal = 'Enter marks above 0 (at most 2 decimal places).';
  if (scheme === 'per_difficulty') {
    for (const level of levelsInUse(form)) if (!positive(form.marks[level])) errors[`marks_${level}`] = 'Enter marks above 0.';
  }
  if (scheme === 'per_question') {
    const ids = Object.keys(form.picked);
    if (!ids.length) errors.picked = 'Choose the questions and give each its marks.';
    for (const id of ids) if (!positive(form.picked[id].marks)) errors[`picked_${id}`] = 'Enter marks above 0.';
  }
  const levels = perBank(form) ? levelsInUse(form) : (mode.levels.length ? mode.levels : LEVELS);
  const assigned = (level) => (scheme === 'equal' ? number(form.marks.equal) : scheme === 'per_difficulty' ? number(form.marks[level]) : null);
  if (form.negative.mode === 'fixed') {
    const fixed = number(form.negative.fixed);
    if (!(fixed > 0) || !twoPlaces(fixed)) errors.negative_fixed = 'Enter the negative mark per wrong answer (above 0).';
    else for (const level of levels) if (assigned(level) !== null && fixed > assigned(level)) errors.negative_fixed = 'Negative marks cannot exceed the marks of a question.';
  }
  if (form.negative.mode === 'per_difficulty') {
    for (const level of levels) {
      const value = number(form.negative[level]);
      if (!(value >= 0) || !twoPlaces(value)) errors[`negative_${level}`] = 'Enter 0 or more.';
      else if (assigned(level) !== null && value > assigned(level)) errors[`negative_${level}`] = 'Cannot exceed the marks of the question.';
    }
  }
  if (form.passing.mode !== 'none') {
    const value = number(form.passing.value);
    if (!(value >= 0) || !twoPlaces(value)) errors.passing = 'Enter the pass mark.';
    else if (form.passing.mode === 'percentage' && value > 100) errors.passing = 'The pass percentage cannot exceed 100.';
    else {
      const maximum = maximumMarks(form);
      if (form.passing.mode === 'marks' && maximum !== null && value > maximum) errors.passing = `The pass mark cannot exceed the maximum marks (${maximum}).`;
    }
  }
}

/** Counts of chosen questions by difficulty (picked.difficulty), used to check a fixed set. */
export function pickedCounts(form) {
  const result = { easy: 0, medium: 0, hard: 0, total: 0 };
  for (const item of Object.values(form.picked)) {
    if (LEVELS.includes(item.difficulty)) result[item.difficulty] += 1;
    result.total += 1;
  }
  return result;
}

function validateSelection(form, errors) {
  const chosen = Object.keys(form.picked).length;
  if (form.marks.scheme === 'per_question' && form.selectionMode !== 'fixed') errors.selectionMode = 'Per-question marks need a fixed set of questions.';
  if (form.selectionMode === 'fixed' && !perBank(form) && chosen && Object.values(form.picked).every((item) => item.difficulty)) {
    const counts = pickedCounts(form);
    const requested = requestedCounts(form);
    for (const [level, wanted] of Object.entries(requested)) {
      if (counts[level] !== wanted) errors.picked = `The chosen set has ${counts[level]} ${level === 'total' ? 'questions in total' : `${level} questions`}; exactly ${wanted} are required.`;
    }
  }
}

function validateEligibility(form, errors) {
  const e = form.eligibility;
  if (e.who === 'custom' && !(e.studentIds.length || parseIdentifiers(e.identifiers).length || e.groupIds.length
    || e.departments.length || e.academicYears.length || e.batches.length || e.sections.length)) {
    errors.eligibility = 'Choose at least one student, group or filter, or select all students.';
  }
}

function validateSettings(form, errors) {
  const limit = number(form.attemptLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) errors.attemptLimit = 'Attempts must be a whole number from 1 to 10.';
}

/** Errors for one wizard step id; an empty object means the step is valid. */
export function validateStep(stepId, form, { available, banks } = {}) {
  const errors = {};
  if (stepId === 'basics') validateBasics(form, errors);
  if (stepId === 'banks') {
    if (perBank(form)) validateBankPlan(form, banks, errors);
    else if (!form.bankIds.length) errors.bankIds = 'Choose at least one question bank.';
  }
  if (stepId === 'difficulty' && !perBank(form)) {
    if (!form.bankIds.length) errors.bankIds = 'Choose question banks first.';
    validateCounts(form, available, errors);
  }
  if (stepId === 'marks') { validateMarks(form, errors); validateSelection(form, errors); }
  if (stepId === 'eligibility') validateEligibility(form, errors);
  if (stepId === 'settings') validateSettings(form, errors);
  return errors;
}

export function validateAll(form, ctx) {
  const all = {};
  for (const step of ['basics', 'banks', 'difficulty', 'marks', 'eligibility', 'settings']) {
    const errors = validateStep(step, form, ctx);
    if (Object.keys(errors).length) all[step] = errors;
  }
  return all;
}

const decimal = (value) => String(Number(value));

/** Request body for POST/PATCH /admin/assessments. */
export function buildPayload(form) {
  const mode = modeById(form.modeId);
  const split = perBank(form);
  const totals = bankPlanTotals(form);
  const unrestricted = split ? totals.anyDifficulty : !mode.levels.length;
  const counts = { easy: 0, medium: 0, hard: 0 };
  if (split) for (const level of LEVELS) counts[level] = totals[level];
  else for (const level of mode.levels) counts[level] = Number(form.counts[level]) || 0;
  const banks = split ? chosenRows(form).map((item) => (item.modeId === 'any'
    ? { bank_id: item.bankId, difficulty_mode: 'unrestricted', total_count: Number(item.totalCount) || 0 }
    : { bank_id: item.bankId, difficulty_mode: 'per_difficulty', counts: Object.fromEntries(LEVELS.map((level) => [level, Number(item.counts[level]) || 0])) })) : [];
  const ids = Object.keys(form.picked);
  const fixedWithIds = form.selectionMode === 'fixed' && ids.length > 0;
  const e = form.eligibility;
  const marks = {
    scheme: form.marks.scheme, equal: decimal(form.marks.equal || 1), easy: decimal(form.marks.easy || 1),
    medium: decimal(form.marks.medium || 2), hard: decimal(form.marks.hard || 3), per_question: {},
  };
  if (form.marks.scheme === 'per_question') for (const id of ids) marks.per_question[id] = decimal(form.picked[id].marks);
  return {
    title: form.title.trim(), description: form.description.trim(), instructions: form.instructions.trim(), category: form.category.trim(),
    opens_at: fromLocalInput(form.opensAt), closes_at: fromLocalInput(form.closesAt),
    duration_minutes: Number(form.durationMinutes), bank_ids: split ? chosenRows(form).map((item) => item.bankId) : form.bankIds,
    bank_allocation: split ? 'per_bank' : 'pooled', banks, question_types: form.questionTypes,
    selection_mode: form.selectionMode, difficulty_mode: unrestricted ? 'unrestricted' : 'per_difficulty',
    counts, total_count: split ? Math.max(1, totals.total) : (unrestricted ? Number(form.totalCount) || 1 : Math.max(1, questionsPerAttempt(form))),
    question_ids: fixedWithIds ? ids : [], marks,
    negative: { mode: form.negative.mode, fixed: decimal(form.negative.fixed || 0), easy: decimal(form.negative.easy || 0), medium: decimal(form.negative.medium || 0), hard: decimal(form.negative.hard || 0) },
    passing: form.passing.mode === 'none' ? { mode: 'none', value: null } : { mode: form.passing.mode, value: decimal(form.passing.value) },
    randomize_questions: form.randomizeQuestions, randomize_options: form.randomizeOptions, attempt_limit: Number(form.attemptLimit),
    eligibility: e.who === 'all'
      ? { all_students: true, student_ids: [], identifiers: [], group_ids: [], departments: [], academic_years: [], batches: [], sections: [] }
      : { all_students: false, student_ids: e.studentIds, identifiers: parseIdentifiers(e.identifiers), group_ids: e.groupIds, departments: e.departments, academic_years: e.academicYears, batches: e.batches, sections: e.sections },
  };
}
