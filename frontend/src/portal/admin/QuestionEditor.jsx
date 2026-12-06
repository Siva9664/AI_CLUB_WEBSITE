import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { v1 } from '../../lib/apiV1';
import { Button, Input, Modal, Select, Textarea, useToast } from '../../ui';
import { errorText, QUESTION_TYPES, TYPE_LABELS } from './api';
import { changeType, emptyQuestionForm, MAX_OPTIONS, OPTION_TYPES, questionPayload, questionToForm, validateQuestionForm } from './question-form';

const DIFFICULTY_OPTIONS = [{ value: 'easy', label: 'Easy' }, { value: 'medium', label: 'Medium' }, { value: 'hard', label: 'Hard' }];

/** Create or edit one question (all six types). Editing creates a new version and returns the question to draft. */
export default function QuestionEditor({ bankId, question, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(() => (question ? questionToForm(question) : emptyQuestionForm()));
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  const firstField = useRef(null);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const setCoding = (patch) => setForm((current) => ({ ...current, coding: { ...current.coding, ...patch } }));
  const optionBased = OPTION_TYPES.includes(form.type);

  function setOption(index, patch) {
    setForm((current) => ({
      ...current,
      options: current.options.map((option, position) => {
        if (position === index) return { ...option, ...patch };
        return patch.correct && current.type !== 'mcq_multi' ? { ...option, correct: false } : option;
      }),
    }));
  }

  async function save(submit) {
    const found = validateQuestionForm(form);
    setErrors(found);
    setServerError('');
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      const payload = questionPayload(form);
      const saved = question
        ? await v1.put(`/admin/question-banks/${encodeURIComponent(bankId)}/questions/${encodeURIComponent(question.id)}`, payload)
        : await v1.post(`/admin/question-banks/${encodeURIComponent(bankId)}/questions${submit ? '?submit=true' : ''}`, payload);
      if (question && submit) await v1.post(`/admin/question-banks/${encodeURIComponent(bankId)}/questions/${encodeURIComponent(saved.id)}/submit`, {});
      toast({ title: question ? 'Question saved as a new version' : 'Question added', tone: 'success' });
      onSaved(saved);
    } catch (cause) { setServerError(errorText(cause)); } finally { setSaving(false); }
  }

  return <Modal open onClose={onClose} size="wide" title={question ? `Edit question (version ${question.version})` : 'Add question'}
    description={question ? 'Saving creates a new version and returns the question to draft for review.' : undefined} initialFocusRef={firstField}
    footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button loading={saving} onClick={() => save(false)}>Save as draft</Button>
      <Button variant="primary" loading={saving} onClick={() => save(true)}>Save and submit for review</Button>
    </>}>
    <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); save(false); }} noValidate>
      <div className="grid gap-4 sm:grid-cols-3">
        <Select ref={firstField} label="Type" value={form.type} onChange={(event) => setForm((current) => changeType(current, event.target.value))} options={QUESTION_TYPES.map((value) => ({ value, label: TYPE_LABELS[value] }))} />
        <Select label="Difficulty" value={form.difficulty} onChange={(event) => set({ difficulty: event.target.value })} options={DIFFICULTY_OPTIONS} />
        <Input label="Default marks" inputMode="decimal" value={form.defaultMarks} onChange={(event) => set({ defaultMarks: event.target.value })} error={errors.defaultMarks} />
      </div>
      <Textarea label="Question" required rows={4} maxLength={20000} value={form.prompt} onChange={(event) => set({ prompt: event.target.value })} error={errors.prompt} />

      {optionBased && <fieldset className="grid gap-2 border-0 p-0" aria-describedby={errors.options || errors.correct ? 'option-errors' : undefined}>
        <legend className="ui-label mb-1">{form.type === 'mcq_multi' ? 'Options (tick every correct answer)' : 'Options (select the correct answer)'}</legend>
        {form.options.map((option, index) => <div key={index} className="flex items-center gap-2">
          <input type={form.type === 'mcq_multi' ? 'checkbox' : 'radio'} name="correct-option" checked={option.correct} onChange={(event) => setOption(index, { correct: event.target.checked })} aria-label={`Option ${index + 1} is correct`} className="h-5 w-5 flex-none" />
          <Input label={`Option ${index + 1}`} hideLabel value={option.text} readOnly={form.type === 'true_false'} maxLength={2000} onChange={(event) => setOption(index, { text: event.target.value })} fieldClassName="min-w-0 flex-1" />
          {form.type !== 'true_false' && <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove option ${index + 1}`} disabled={form.options.length <= 2} onClick={() => set({ options: form.options.filter((_, position) => position !== index) })}><span className="sr-only">Remove</span></Button>}
        </div>)}
        <div id="option-errors" role="alert" className="text-sm text-[var(--danger,#b42318)]">{errors.options || errors.correct}</div>
        {form.type !== 'true_false' && <div><Button size="sm" icon={Plus} disabled={form.options.length >= MAX_OPTIONS} onClick={() => set({ options: [...form.options, { text: '', correct: false }] })}>Add option</Button></div>}
      </fieldset>}

      {form.type === 'short_answer' && <Textarea label="Accepted answers" rows={3} hint="One per line. Matching ignores case and extra spaces." value={form.acceptedAnswers} onChange={(event) => set({ acceptedAnswers: event.target.value })} error={errors.acceptedAnswers} />}
      {(form.type === 'descriptive' || form.type === 'coding') && <Textarea label="Grading rubric (staff only)" rows={3} value={form.rubric} onChange={(event) => set({ rubric: event.target.value })} />}

      {form.type === 'coding' && <fieldset className="grid gap-3 rounded-xl border border-line p-4">
        <legend className="ui-label px-1">Coding details (graded manually, never executed)</legend>
        <Input label="Language" value={form.coding.language} onChange={(event) => setCoding({ language: event.target.value })} maxLength={60} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Textarea label="Input format" rows={2} value={form.coding.input_format} onChange={(event) => setCoding({ input_format: event.target.value })} />
          <Textarea label="Output format" rows={2} value={form.coding.output_format} onChange={(event) => setCoding({ output_format: event.target.value })} />
        </div>
        <Textarea label="Constraints" rows={2} value={form.coding.constraints} onChange={(event) => setCoding({ constraints: event.target.value })} />
        {form.coding.samples.map((sample, index) => <div key={index} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Textarea label={`Sample ${index + 1} input`} rows={2} className="font-mono" value={sample.input} onChange={(event) => setCoding({ samples: form.coding.samples.map((item, position) => (position === index ? { ...item, input: event.target.value } : item)) })} />
          <Textarea label={`Sample ${index + 1} output`} rows={2} className="font-mono" value={sample.output} onChange={(event) => setCoding({ samples: form.coding.samples.map((item, position) => (position === index ? { ...item, output: event.target.value } : item)) })} />
          <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove sample ${index + 1}`} onClick={() => setCoding({ samples: form.coding.samples.filter((_, position) => position !== index) })}><span className="sr-only">Remove</span></Button>
        </div>)}
        <div><Button size="sm" icon={Plus} disabled={form.coding.samples.length >= 10} onClick={() => setCoding({ samples: [...form.coding.samples, { input: '', output: '' }] })}>Add sample</Button></div>
      </fieldset>}

      <Textarea label="Explanation (shown to staff)" rows={2} value={form.explanation} onChange={(event) => set({ explanation: event.target.value })} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Input label="Tags" hint="Comma separated" value={form.tags} onChange={(event) => set({ tags: event.target.value })} error={errors.tags} />
        <Input label="Subject" value={form.subject} maxLength={120} onChange={(event) => set({ subject: event.target.value })} />
        <Input label="Topic" value={form.topic} maxLength={120} onChange={(event) => set({ topic: event.target.value })} />
      </div>
      {serverError && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{serverError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}
