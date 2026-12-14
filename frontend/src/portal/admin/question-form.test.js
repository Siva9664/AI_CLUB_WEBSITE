import { describe, expect, it } from 'vitest';
import { actionsFor, changeType, emptyQuestionForm, questionPayload, questionToForm, validateQuestionForm } from './question-form';

function filled(type, patch = {}) {
  return { ...emptyQuestionForm(type), prompt: 'What is 2 + 2?', ...patch };
}

describe('question form', () => {
  it('builds a single-choice payload with the correct option index', () => {
    const form = filled('mcq_single', { options: [{ text: '3', correct: false }, { text: '4', correct: true }] });
    expect(validateQuestionForm(form)).toEqual({});
    expect(questionPayload(form)).toMatchObject({ type: 'mcq_single', options: ['3', '4'], correct_options: [1], accepted_answers: [] });
  });

  it('needs exactly one correct option for single choice and at least one for multiple choice', () => {
    const two = [{ text: 'A', correct: true }, { text: 'B', correct: true }];
    expect(validateQuestionForm(filled('mcq_single', { options: two })).correct).toBeTruthy();
    expect(validateQuestionForm(filled('mcq_multi', { options: two }))).toEqual({});
    expect(validateQuestionForm(filled('mcq_multi', { options: [{ text: 'A', correct: false }, { text: 'B', correct: false }] })).correct).toBeTruthy();
  });

  it('rejects empty and duplicate options', () => {
    expect(validateQuestionForm(filled('mcq_single', { options: [{ text: 'A', correct: true }, { text: ' a ', correct: false }] })).options).toMatch(/distinct/);
    expect(validateQuestionForm(filled('mcq_single', { options: [{ text: 'A', correct: true }, { text: '', correct: false }] })).options).toMatch(/empty/);
  });

  it('keeps true/false fixed', () => {
    const form = changeType(filled('mcq_single'), 'true_false');
    expect(form.options.map((option) => option.text)).toEqual(['True', 'False']);
    const payload = questionPayload({ ...form, options: [{ text: 'True', correct: false }, { text: 'False', correct: true }] });
    expect(payload.correct_options).toEqual([1]);
  });

  it('builds short answer, descriptive and coding payloads without options', () => {
    const short = questionPayload(filled('short_answer', { acceptedAnswers: 'ReLU\n\nRectified Linear Unit' }));
    expect(short.accepted_answers).toEqual(['ReLU', 'Rectified Linear Unit']);
    expect(short.options).toEqual([]);
    const descriptive = questionPayload(filled('descriptive', { rubric: 'Clarity' }));
    expect(descriptive).toMatchObject({ type: 'descriptive', rubric: 'Clarity', options: [] });
    expect(descriptive.coding).toBeUndefined();
    const coding = questionPayload(filled('coding', { coding: { language: 'python', input_format: 'n', output_format: 'f(n)', constraints: '', samples: [{ input: '1', output: '1' }, { input: '', output: '' }] } }));
    expect(coding.coding.samples).toEqual([{ input: '1', output: '1' }]);
    expect(coding.coding.language).toBe('python');
  });

  it('validates the prompt and never asks for marks (marks are set on the assessment)', () => {
    const empty = emptyQuestionForm('descriptive');
    expect(validateQuestionForm(empty).prompt).toBeTruthy();
    expect(empty).not.toHaveProperty('defaultMarks');
    expect(questionPayload(filled('descriptive'))).not.toHaveProperty('default_marks');
  });

  it('round-trips a server question into the form', () => {
    const form = questionToForm({ type: 'mcq_multi', difficulty: 'hard', prompt: 'P', options: [{ id: 'o1', text: 'A' }, { id: 'o2', text: 'B' }], correct_options: [1], accepted_answers: [], tags: ['x', 'y'], default_marks: 2.5, explanation: '', rubric: '', subject: '', topic: '', coding: null });
    expect(form.options).toEqual([{ text: 'A', correct: false }, { text: 'B', correct: true }]);
    expect(form.tags).toBe('x, y');
    expect(form).not.toHaveProperty('defaultMarks');
  });

  it('offers the review actions allowed for each status', () => {
    expect(actionsFor('draft')).toEqual(['approve', 'submit', 'archive']);
    expect(actionsFor('rejected')).toEqual(['approve', 'submit', 'archive']);
    expect(actionsFor('pending')).toEqual(['approve', 'reject', 'archive']);
    expect(actionsFor('archived')).toEqual(['restore']);
    expect(actionsFor('unknown')).toEqual([]);
  });
});
