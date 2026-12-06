// Form model for one bank question: all six types. Unit tested in question-form.test.js.
export const OPTION_TYPES = ['mcq_single', 'mcq_multi', 'true_false'];
export const MAX_OPTIONS = 10;

export function emptyQuestionForm(type = 'mcq_single') {
  return {
    type, difficulty: 'easy', prompt: '', options: type === 'true_false' ? trueFalse() : [blankOption(), blankOption()],
    acceptedAnswers: '', explanation: '', tags: '', defaultMarks: '1', rubric: '', subject: '', topic: '',
    coding: { language: '', input_format: '', output_format: '', constraints: '', samples: [] },
  };
}

function blankOption() { return { text: '', correct: false }; }
function trueFalse(correctIndex = 0) { return [{ text: 'True', correct: correctIndex === 0 }, { text: 'False', correct: correctIndex === 1 }]; }

/** Switching the type keeps what still applies and resets what does not. */
export function changeType(form, type) {
  if (type === form.type) return form;
  const next = { ...form, type };
  if (type === 'true_false') next.options = trueFalse();
  else if (OPTION_TYPES.includes(type)) {
    const keep = form.type === 'true_false' ? [] : form.options;
    next.options = keep.length >= 2 ? keep : [blankOption(), blankOption()];
    if (type === 'mcq_single') {
      const first = next.options.findIndex((option) => option.correct);
      next.options = next.options.map((option, index) => ({ ...option, correct: index === first }));
    }
  } else next.options = [];
  return next;
}

export function questionToForm(question) {
  const form = emptyQuestionForm(question.type);
  const correct = new Set(question.correct_options || []);
  return {
    ...form,
    difficulty: question.difficulty, prompt: question.prompt,
    options: OPTION_TYPES.includes(question.type) ? (question.options || []).map((option, index) => ({ text: option.text, correct: correct.has(index) })) : [],
    acceptedAnswers: (question.accepted_answers || []).join('\n'), explanation: question.explanation || '',
    tags: (question.tags || []).join(', '), defaultMarks: String(question.default_marks ?? 1), rubric: question.rubric || '',
    subject: question.subject || '', topic: question.topic || '',
    coding: question.coding ? { language: question.coding.language || '', input_format: question.coding.input_format || '', output_format: question.coding.output_format || '', constraints: question.coding.constraints || '', samples: question.coding.samples || [] } : form.coding,
  };
}

export function validateQuestionForm(form) {
  const errors = {};
  if (!form.prompt.trim()) errors.prompt = 'Enter the question text.';
  const marks = Number(form.defaultMarks);
  if (!(marks > 0) || marks > 1000 || Math.abs(marks * 100 - Math.round(marks * 100)) > 1e-7) errors.defaultMarks = 'Marks must be above 0, at most 1000, with at most 2 decimal places.';
  if (OPTION_TYPES.includes(form.type)) {
    const texts = form.options.map((option) => option.text.trim());
    if (form.options.length < 2) errors.options = 'Provide at least two options.';
    else if (texts.some((text) => !text)) errors.options = 'Options cannot be empty.';
    else if (new Set(texts.map((text) => text.toLowerCase().replace(/\s+/g, ' '))).size !== texts.length) errors.options = 'Options must be distinct.';
    const correct = form.options.filter((option) => option.correct).length;
    if (!errors.options) {
      if (form.type !== 'mcq_multi' && correct !== 1) errors.correct = 'Choose exactly one correct option.';
      if (form.type === 'mcq_multi' && correct < 1) errors.correct = 'Choose at least one correct option.';
    }
  }
  if (form.type === 'short_answer' && form.acceptedAnswers.split('\n').some((line) => line.trim().length > 500)) errors.acceptedAnswers = 'Accepted answers can have at most 500 characters.';
  if (form.tags.split(',').some((tag) => tag.trim().length > 50)) errors.tags = 'Tags can have at most 50 characters.';
  return errors;
}

export function questionPayload(form) {
  const payload = {
    type: form.type, difficulty: form.difficulty, prompt: form.prompt.trim(),
    options: [], correct_options: [], accepted_answers: [],
    explanation: form.explanation.trim(), tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    default_marks: String(Number(form.defaultMarks)), rubric: form.rubric.trim(), subject: form.subject.trim(), topic: form.topic.trim(),
  };
  if (OPTION_TYPES.includes(form.type)) {
    payload.options = form.options.map((option) => option.text.trim());
    payload.correct_options = form.options.flatMap((option, index) => (option.correct ? [index] : []));
  }
  if (form.type === 'short_answer') payload.accepted_answers = form.acceptedAnswers.split('\n').map((line) => line.trim()).filter(Boolean);
  if (form.type === 'coding') {
    payload.coding = {
      language: form.coding.language.trim(), input_format: form.coding.input_format.trim(), output_format: form.coding.output_format.trim(),
      constraints: form.coding.constraints.trim(), samples: form.coding.samples.filter((sample) => sample.input.trim() || sample.output.trim()).map((sample) => ({ input: sample.input, output: sample.output })),
    };
  }
  return payload;
}

export const STATUS_TONE = Object.freeze({ draft: 'neutral', pending: 'warning', approved: 'success', rejected: 'danger', archived: 'violet' });

/** Review actions available for a status (the server applies the same rules). */
export function actionsFor(status) {
  return {
    draft: ['submit', 'archive'], rejected: ['submit', 'archive'], pending: ['approve', 'reject', 'archive'],
    approved: ['archive'], archived: ['restore'],
  }[status] || [];
}
export const ACTION_LABEL = Object.freeze({ submit: 'Submit for review', approve: 'Approve', reject: 'Reject', archive: 'Archive', restore: 'Restore' });
