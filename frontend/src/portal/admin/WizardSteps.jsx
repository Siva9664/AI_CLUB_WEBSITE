import { useState } from 'react';
import { Plus, Search, Trash2, X } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { Badge, Button, Input, Pagination, Select, Skeleton, Textarea, Toggle } from '../../ui';
import { DIFFICULTY_TONE, query, QUESTION_TYPES, TYPE_LABELS } from './api';
import BankCombobox from './BankCombobox';
import {
  ALLOCATIONS, availableFromBanks, bankPlanTotals, closesFrom, DIFFICULTY_MODES, LEVELS, levelsInUse, maximumMarks, modeById, newBankPlanItem, parseIdentifiers,
  perBank, pickedCounts, questionsPerAttempt, withSchedule,
} from './assessment-config';

function Fieldset({ legend, children, error, className = '' }) {
  return <fieldset className={`grid gap-2 border-0 p-0 ${className}`}>
    <legend className="ui-label mb-1">{legend}</legend>
    {children}
    {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
  </fieldset>;
}

function Radio({ name, value, checked, onChange, label, description, disabled = false }) {
  return <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 has-[:checked]:border-[var(--cyan)]">
    <input type="radio" name={name} value={value} checked={checked} disabled={disabled} onChange={() => onChange(value)} className="mt-1 h-4 w-4 flex-none" />
    <span className="grid"><span className="text-sm font-semibold">{label}</span>{description && <span className="text-xs text-subtle">{description}</span>}</span>
  </label>;
}

export function BasicsStep({ form, set, errors }) {
  return <div className="grid gap-4">
    <Input label="Title" required maxLength={160} value={form.title} onChange={(event) => set({ title: event.target.value })} error={errors.title} />
    <Textarea label="Description" rows={2} maxLength={2500} hint="Shown on the student's assessment card." value={form.description} onChange={(event) => set({ description: event.target.value })} />
    <Textarea label="Instructions" rows={5} maxLength={10000} hint="Shown to students before they start." value={form.instructions} onChange={(event) => set({ instructions: event.target.value })} />
    <div className="grid gap-4 sm:grid-cols-2">
      <Input label="Category" maxLength={100} value={form.category} onChange={(event) => set({ category: event.target.value })} />
      <Input label="Duration (minutes)" required inputMode="numeric" value={form.durationMinutes} onChange={(event) => set(withSchedule(form, { durationMinutes: event.target.value }))} error={errors.durationMinutes} hint="Each student's own timer, from when they start." />
      <Input label="Opens at" type="datetime-local" required value={form.opensAt} onChange={(event) => set(withSchedule(form, { opensAt: event.target.value }))} error={errors.opensAt} />
      <div className="grid gap-1">
        <Input label="Closes at" type="datetime-local" required value={form.closesAt} onChange={(event) => set({ closesAt: event.target.value, closesAuto: false })} error={errors.closesAt}
          hint={form.closesAuto ? `Calculated automatically: opening time + ${form.durationMinutes || 0} minutes. Set a later time to give students longer to start.` : 'Set by hand. No attempt can run past this time.'} />
        {!form.closesAuto && closesFrom(form.opensAt, form.durationMinutes) && <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => set({ closesAuto: true, closesAt: closesFrom(form.opensAt, form.durationMinutes) })}>Use opening time + duration</Button>}
      </div>
    </div>
  </div>;
}

const capitalise = (value) => `${value[0].toUpperCase()}${value.slice(1)}`;
const approvedTotal = (bank) => LEVELS.reduce((sum, level) => sum + (Number(bank?.approved_by_difficulty?.[level]) || 0), 0);

const LEVEL_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

/** Live totals for the per-bank plan and the marks: banks, questions, marks and the easy/medium/hard split. */
export function PlanSummary({ form }) {
  const totals = bankPlanTotals(form);
  const maximum = maximumMarks(form);
  const marks = maximum === null ? '—' : Number.isFinite(maximum) ? String(Math.round(maximum * 100) / 100) : '—';
  const items = [
    ['Question banks', totals.rows.length], ['Total questions', totals.total], ['Total marks', marks],
    ...LEVELS.map((level) => [LEVEL_LABEL[level], totals.anyDifficulty ? `${totals[level]}+` : totals[level]]),
  ];
  return <section aria-labelledby="plan-summary-title" className="grid gap-3 rounded-xl border border-line bg-[var(--surface-2)] p-4">
    <h3 id="plan-summary-title" className="m-0 text-base">Summary</h3>
    <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" role="status" aria-live="polite" aria-label="Assessment summary">
      {items.map(([label, value]) => <div key={label} className="grid gap-0.5 rounded-lg border border-line bg-[var(--surface-solid)] px-3 py-2">
        <dt className="text-xs text-subtle">{label}</dt><dd className="m-0 text-xl font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    <p className="m-0 text-sm text-muted">{totals.total
      ? <>Each student receives exactly <strong>{totals.total}</strong> question{totals.total === 1 ? '' : 's'} from <strong>{totals.rows.length}</strong> bank{totals.rows.length === 1 ? '' : 's'}{maximum === null ? '; the total marks depend on the questions drawn (any-difficulty rows with unequal marks).' : '.'}</>
      : 'Choose a bank and enter how many questions it contributes.'}</p>
  </section>;
}

function BankPlanRow({ item, index, banks, options, errors, onChange, onRemove, removable }) {
  const key = `bank_${index}`;
  const bank = banks.find((candidate) => candidate.id === item.bankId);
  const name = bank?.title || `row ${index + 1}`;
  const have = (level) => bank?.approved_by_difficulty?.[level] ?? 0;
  const total = item.modeId === 'any' ? (Number(item.totalCount) || 0) : LEVELS.reduce((sum, level) => sum + (Number(item.counts[level]) || 0), 0);
  const count = (level) => <Input label={capitalise(level)} aria-label={`${capitalise(level)} from ${name}`} inputMode="numeric" placeholder="0" value={item.counts[level]} disabled={!item.bankId}
    onChange={(event) => onChange({ ...item, counts: { ...item.counts, [level]: event.target.value } })} error={errors[`${key}_${level}`]} hint={item.bankId ? `of ${have(level)}` : undefined} fieldClassName="min-w-0" />;
  return <tr aria-label={`Question bank ${index + 1}${bank ? `: ${bank.title}` : ''}`}>
    <td className="bank-plan__bank">
      <BankCombobox label={`Question bank ${index + 1}`} value={item.bankId} options={options} error={errors[`${key}_bank`] || (item.bankId && !bank ? 'This bank is no longer available. Choose another.' : undefined)}
        onChange={(bankId) => onChange({ ...item, bankId })} />
      {item.bankId && <Select label="Difficulty" aria-label={`Difficulty for ${name}`} value={item.modeId} onChange={(event) => onChange({ ...item, modeId: event.target.value })} fieldClassName="mt-2"
        options={[{ value: 'exact', label: 'Exact count per difficulty' }, { value: 'any', label: 'Any difficulty (random)' }]} />}
    </td>
    {item.modeId === 'any'
      ? <td colSpan={3}><Input label="Questions (any difficulty)" aria-label={`Questions from ${name}`} inputMode="numeric" value={item.totalCount} onChange={(event) => onChange({ ...item, totalCount: event.target.value })} error={errors[`${key}_total`]} hint={`of ${approvedTotal(bank)}, any difficulty`} /></td>
      : LEVELS.map((level) => <td key={level}>{count(level)}</td>)}
    <td className="bank-plan__total"><span className="bank-plan__cell-label">Total</span><strong className="tabular-nums">{total}</strong>
      {item.modeId !== 'any' && errors[`${key}_total`] && <p className="ui-error m-0" role="alert">{errors[`${key}_total`]}</p>}</td>
    <td className="bank-plan__actions"><Button size="sm" variant="ghost" icon={Trash2} onClick={onRemove} disabled={!removable} aria-label={`Remove question bank ${index + 1}${bank ? ` (${bank.title})` : ''}`}>Remove</Button></td>
  </tr>;
}

/** The per-bank plan as one table: a searchable bank dropdown and easy/medium/hard counts on every row. */
function BankPlanTable({ form, set, errors, banks, loading, error }) {
  const plan = form.bankPlan.length ? form.bankPlan : [newBankPlanItem()];
  const update = (next) => set({ bankPlan: next, bankIds: next.filter((item) => item.bankId).map((item) => item.bankId) });
  const totals = bankPlanTotals(form);
  const chosen = new Set(plan.map((item) => item.bankId).filter(Boolean));
  const canAdd = banks.length > chosen.size && plan.every((item) => item.bankId);
  return <Fieldset legend="Question banks" error={errors.bankIds}>
    <p className="m-0 text-sm text-muted">Choose each bank and how many easy, medium and hard questions every student receives from it. Add as many banks as you need; each bank can be used once.</p>
    {loading && <Skeleton className="h-24" />}
    {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">Question banks could not be loaded.</p>}
    {banks.length === 0 && !loading && !error && <p className="m-0 text-sm text-muted">There are no question banks yet. Create one and approve questions first.</p>}
    {banks.length > 0 && <table className="bank-plan text-sm">
      <caption className="sr-only">Questions each student receives from each bank</caption>
      <thead><tr><th scope="col">Question bank</th>{LEVELS.map((level) => <th key={level} scope="col">{LEVEL_LABEL[level]}</th>)}<th scope="col">Total</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
      <tbody>{plan.map((item, index) => <BankPlanRow key={item.key || `${item.bankId}-${index}`} item={item} index={index} banks={banks} errors={errors} removable={plan.length > 1 || Boolean(item.bankId)}
        options={banks.filter((bank) => bank.id === item.bankId || !chosen.has(bank.id))}
        onChange={(next) => update(plan.map((value, position) => (position === index ? next : value)))}
        onRemove={() => { const rest = plan.filter((_, position) => position !== index); update(rest.length ? rest : [newBankPlanItem()]); }} />)}</tbody>
      <tfoot><tr><th scope="row">Total</th>{totals.anyDifficulty
        ? <td colSpan={3} className="text-subtle">{LEVELS.map((level) => `${totals[level]} ${level}`).join(', ')} + any difficulty</td>
        : LEVELS.map((level) => <td key={level} className="tabular-nums"><span className="bank-plan__cell-label">{LEVEL_LABEL[level]}</span>{totals[level]}</td>)}
        <td className="font-semibold tabular-nums"><span className="bank-plan__cell-label">Total</span>{totals.total}</td><td /></tr></tfoot>
    </table>}
    {banks.length > 0 && <div className="flex flex-wrap items-center gap-3">
      <Button icon={Plus} onClick={() => update([...plan, newBankPlanItem()])} disabled={!canAdd}>Add question bank</Button>
      {!canAdd && <span className="text-xs text-subtle">{banks.length <= chosen.size ? 'Every question bank is already in the list.' : 'Choose a bank in the empty row first.'}</span>}
    </div>}
    {errors.counts && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{errors.counts}</p>}
  </Fieldset>;
}

/** Marks per question, set on the same step as the banks so the summary shows the total marks straight away. */
function PlanMarks({ form, set, errors }) {
  const setMarks = (patch) => set({ marks: { ...form.marks, ...patch } });
  const levels = levelsInUse(form);
  return <Fieldset legend="Marks per question">
    <div className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-start">
      <Select label="Marking" value={form.marks.scheme} onChange={(event) => set({ marks: { ...form.marks, scheme: event.target.value }, ...(event.target.value === 'per_question' ? { selectionMode: 'fixed' } : {}) })}
        options={[{ value: 'per_difficulty', label: 'By difficulty' }, { value: 'equal', label: 'Same marks for every question' }, { value: 'per_question', label: 'Per question (fixed set)' }]} />
      {form.marks.scheme === 'per_difficulty' && <div className="grid gap-4 sm:grid-cols-3">{LEVELS.map((level) => <Input key={level} label={`Marks for ${level}`} inputMode="decimal" value={form.marks[level]}
        onChange={(event) => setMarks({ [level]: event.target.value })} error={errors[`marks_${level}`]} hint={levels.includes(level) ? undefined : 'Not used yet'} />)}</div>}
      {form.marks.scheme === 'equal' && <Input label="Marks per question" inputMode="decimal" value={form.marks.equal} onChange={(event) => setMarks({ equal: event.target.value })} error={errors.marks_equal} fieldClassName="max-w-xs" />}
      {form.marks.scheme === 'per_question' && <p className="m-0 text-sm text-muted">Choose the questions and give each one its marks on the Marks step.</p>}
    </div>
    <p className="m-0 text-xs text-subtle">Negative marking, the pass rule and fixed question sets are on the Marks step.</p>
  </Fieldset>;
}

export function BanksStep({ form, set, errors, banks, loading, error }) {
  const toggle = (id) => set({ bankIds: form.bankIds.includes(id) ? form.bankIds.filter((value) => value !== id) : [...form.bankIds, id] });
  const toggleType = (type) => set({ questionTypes: form.questionTypes.includes(type) ? form.questionTypes.filter((value) => value !== type) : [...form.questionTypes, type] });
  const totals = availableFromBanks(banks, form.bankIds);
  const chooseAllocation = (value) => {
    const seeded = form.bankPlan.some((item) => item.bankId) ? form.bankPlan : (form.bankIds.length ? form.bankIds.map(newBankPlanItem) : [newBankPlanItem()]);
    if (value === 'per_bank') set({ allocation: value, bankPlan: seeded, bankIds: seeded.filter((item) => item.bankId).map((item) => item.bankId) });
    else set({ allocation: value });
  };
  return <div className="grid gap-5">
    <Fieldset legend="How do the banks supply questions?">
      <div className="grid gap-2 sm:grid-cols-2">{ALLOCATIONS.map((item) => <Radio key={item.id} name="allocation" value={item.id} checked={form.allocation === item.id} onChange={chooseAllocation} label={item.label} description={item.description} />)}</div>
    </Fieldset>
    {perBank(form)
      ? <><BankPlanTable form={form} set={set} errors={errors} banks={banks} loading={loading} error={error} /><PlanMarks form={form} set={set} errors={errors} /><PlanSummary form={form} /></>
      : <Fieldset legend="Source question banks" error={errors.bankIds}>
        {loading && <Skeleton className="h-24" />}
        {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">Question banks could not be loaded.</p>}
        {banks.length === 0 && !loading && !error && <p className="m-0 text-sm text-muted">There are no question banks yet. Create one and approve questions first.</p>}
        <ul className="m-0 grid list-none gap-2 p-0">
          {banks.map((bank) => <li key={bank.id}><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 has-[:checked]:border-[var(--cyan)]">
            <input type="checkbox" className="mt-1 h-5 w-5 flex-none" checked={form.bankIds.includes(bank.id)} onChange={() => toggle(bank.id)} />
            <span className="grid min-w-0 gap-1"><span className="font-semibold [overflow-wrap:anywhere]">{bank.title}</span>
              <span className="flex flex-wrap items-center gap-1.5 text-xs text-subtle">Approved available:
                {LEVELS.map((level) => <Badge key={level} tone={DIFFICULTY_TONE[level]}>{level} {bank.approved_by_difficulty?.[level] ?? 0}</Badge>)}</span></span>
          </label></li>)}
        </ul>
      </Fieldset>}
    <Fieldset legend="Question types (leave all unticked to allow every type)">
      <div className="flex flex-wrap gap-2">{QUESTION_TYPES.map((type) => <label key={type} className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm has-[:checked]:border-[var(--cyan)]">
        <input type="checkbox" checked={form.questionTypes.includes(type)} onChange={() => toggleType(type)} className="h-4 w-4" />{TYPE_LABELS[type]}</label>)}</div>
    </Fieldset>
    {!perBank(form) && form.bankIds.length > 0 && <p className="m-0 text-sm" role="status">Available in the chosen banks: <strong>{totals.easy}</strong> easy, <strong>{totals.medium}</strong> medium, <strong>{totals.hard}</strong> hard (<strong>{totals.total}</strong> total, before any type filter).</p>}
  </div>;
}

export function DifficultyStep({ form, set, errors, available }) {
  const mode = modeById(form.modeId);
  const total = questionsPerAttempt(form);
  const setCount = (level, value) => set({ counts: { ...form.counts, [level]: value } });
  return <div className="grid gap-5">
    <Fieldset legend="How should difficulty be chosen?">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{DIFFICULTY_MODES.map((item) => <Radio key={item.id} name="difficulty-mode" value={item.id} checked={form.modeId === item.id} onChange={(value) => set({ modeId: value })} label={item.label}
        description={item.levels.length ? 'Exact count for each level' : 'One total, drawn from every level'} />)}</div>
    </Fieldset>
    {mode.levels.length === 0
      ? <Input label="Questions per student" required inputMode="numeric" value={form.totalCount} onChange={(event) => set({ totalCount: event.target.value })} error={errors.totalCount} hint={`Available: ${available.total}`} fieldClassName="max-w-xs" />
      : <div className="grid gap-4 sm:grid-cols-3">{mode.levels.map((level) => <Input key={level} label={`${level[0].toUpperCase()}${level.slice(1)} questions`} required inputMode="numeric" value={form.counts[level]} onChange={(event) => setCount(level, event.target.value)} error={errors[`count_${level}`]} hint={`Available: ${available[level]}`} />)}</div>}
    {errors.counts && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{errors.counts}</p>}
    <p className="m-0 text-sm" role="status">Each student receives exactly <strong>{total}</strong> question{total === 1 ? '' : 's'}{mode.levels.length > 1 ? ` (${mode.levels.map((level) => `${Number(form.counts[level]) || 0} ${level}`).join(' + ')})` : ''}.</p>
  </div>;
}

function QuestionPicker({ form, set, banks, errors = {} }) {
  const [bankId, setBankId] = useState(form.bankIds[0] || '');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const planItem = perBank(form) ? form.bankPlan.find((item) => item.bankId === bankId) : null;
  const levels = planItem ? (planItem.modeId === 'any' ? [] : LEVELS.filter((level) => Number(planItem.counts[level]) > 0)) : modeById(form.modeId).levels;
  const list = useResource(bankId ? `/admin/question-banks/${encodeURIComponent(bankId)}/questions${query({ status: 'approved', q: search.trim(), page, page_size: 25 })}` : null);
  const items = (list.data?.items || []).filter((item) => (!form.questionTypes.length || form.questionTypes.includes(item.type)) && (!levels.length || levels.includes(item.difficulty)));
  const toggle = (item, on) => {
    const picked = { ...form.picked };
    if (on) picked[item.id] = { marks: form.picked[item.id]?.marks ?? '', difficulty: item.difficulty, prompt: item.prompt };
    else delete picked[item.id];
    set({ picked });
  };
  const counts = pickedCounts(form);
  return <div className="grid gap-3 rounded-xl border border-line p-4">
    <p className="m-0 text-sm" role="status">{Object.keys(form.picked).length} chosen: {counts.easy} easy, {counts.medium} medium, {counts.hard} hard.</p>
    <div className="grid gap-3 sm:grid-cols-2">
      <Select label="Bank" value={bankId} onChange={(event) => { setBankId(event.target.value); setPage(1); }} options={form.bankIds.map((id) => ({ value: id, label: banks.find((bank) => bank.id === id)?.title || id }))} />
      <Input label="Search approved questions" icon={Search} value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
    </div>
    {list.error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{list.error.message}</p>}
    <ul className="m-0 grid max-h-96 list-none gap-2 overflow-auto p-0">
      {items.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-line p-2">
        <input type="checkbox" className="h-5 w-5 flex-none" checked={Boolean(form.picked[item.id])} onChange={(event) => toggle(item, event.target.checked)} aria-label={`Choose: ${item.prompt.slice(0, 80)}`} />
        <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">{item.prompt.slice(0, 160)}</span>
        <Badge tone={DIFFICULTY_TONE[item.difficulty]}>{item.difficulty}</Badge>
        {form.marks.scheme === 'per_question' && form.picked[item.id] && <Input label={`Marks for ${item.prompt.slice(0, 30)}`} hideLabel inputMode="decimal" value={form.picked[item.id].marks} onChange={(event) => set({ picked: { ...form.picked, [item.id]: { ...form.picked[item.id], marks: event.target.value } } })} error={errors[`picked_${item.id}`]} fieldClassName="w-24" />}
      </li>)}
      {list.data && items.length === 0 && <li className="text-sm text-muted">No approved questions match.</li>}
    </ul>
    {list.data && <Pagination page={list.data.page} pageSize={list.data.page_size} total={list.data.total} onChange={setPage} label="Question picker pages" />}
    <Button size="sm" variant="ghost" onClick={() => set({ picked: {} })} disabled={!Object.keys(form.picked).length}>Clear chosen questions</Button>
  </div>;
}

export function MarksStep({ form, set, errors, banks }) {
  const levels = levelsInUse(form);
  const maximum = maximumMarks(form);
  const setMarks = (patch) => set({ marks: { ...form.marks, ...patch } });
  const setNegative = (patch) => set({ negative: { ...form.negative, ...patch } });
  return <div className="grid gap-6">
    {perBank(form) ? <p className="m-0 text-sm"><Badge tone="info">Marks</Badge> {form.marks.scheme === 'per_difficulty' ? `Easy ${form.marks.easy}, medium ${form.marks.medium}, hard ${form.marks.hard} marks per question` : form.marks.scheme === 'equal' ? `${form.marks.equal} marks per question` : 'Marks are set for each chosen question below'}; set on the Question banks and marks step.</p> : <Fieldset legend="Marks per question">
      <div className="grid gap-2 sm:grid-cols-3">
        <Radio name="scheme" value="equal" checked={form.marks.scheme === 'equal'} onChange={(value) => setMarks({ scheme: value })} label="Equal marks" description="Every question is worth the same" />
        <Radio name="scheme" value="per_difficulty" checked={form.marks.scheme === 'per_difficulty'} onChange={(value) => setMarks({ scheme: value })} label="By difficulty" description="Easy, medium and hard differ" />
        <Radio name="scheme" value="per_question" checked={form.marks.scheme === 'per_question'} onChange={(value) => { setMarks({ scheme: value }); set({ selectionMode: 'fixed' }); }} label="Per question" description="Choose a fixed set and set each mark" />
      </div>
      {form.marks.scheme === 'equal' && <Input label="Marks per question" inputMode="decimal" value={form.marks.equal} onChange={(event) => setMarks({ equal: event.target.value })} error={errors.marks_equal} fieldClassName="max-w-xs" />}
      {form.marks.scheme === 'per_difficulty' && <div className="grid gap-4 sm:grid-cols-3">{levels.map((level) => <Input key={level} label={`Marks for ${level}`} inputMode="decimal" value={form.marks[level]} onChange={(event) => setMarks({ [level]: event.target.value })} error={errors[`marks_${level}`]} />)}</div>}
    </Fieldset>}
    <Fieldset legend="Question selection" error={errors.selectionMode}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Radio name="selection" value="randomized" checked={form.selectionMode === 'randomized'} onChange={(value) => set({ selectionMode: value, picked: {} })} label="Random draw for each student" description="Every student gets a different set" disabled={form.marks.scheme === 'per_question'} />
        <Radio name="selection" value="fixed" checked={form.selectionMode === 'fixed'} onChange={(value) => set({ selectionMode: value })} label="Same questions for everyone" description="Chosen below, or drawn once when published" />
      </div>
      {form.selectionMode === 'fixed' && form.bankIds.length > 0 && <QuestionPicker form={form} set={set} banks={banks} errors={errors} />}
      {errors.picked && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{errors.picked}</p>}
      {!errors.picked && Object.keys(errors).some((key) => key.startsWith('picked_')) && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">Enter marks above 0 for every chosen question. Marks are set here, on the assessment.</p>}
    </Fieldset>
    <Fieldset legend="Negative marking">
      <div className="grid gap-2 sm:grid-cols-3">
        <Radio name="negative" value="none" checked={form.negative.mode === 'none'} onChange={(value) => setNegative({ mode: value })} label="None" />
        <Radio name="negative" value="fixed" checked={form.negative.mode === 'fixed'} onChange={(value) => setNegative({ mode: value })} label="Fixed deduction" description="Same for every wrong answer" />
        <Radio name="negative" value="per_difficulty" checked={form.negative.mode === 'per_difficulty'} onChange={(value) => setNegative({ mode: value })} label="By difficulty" />
      </div>
      {form.negative.mode === 'fixed' && <Input label="Marks deducted per wrong answer" inputMode="decimal" value={form.negative.fixed} onChange={(event) => setNegative({ fixed: event.target.value })} error={errors.negative_fixed} fieldClassName="max-w-xs" />}
      {form.negative.mode === 'per_difficulty' && <div className="grid gap-4 sm:grid-cols-3">{levels.map((level) => <Input key={level} label={`Deduction for ${level}`} inputMode="decimal" value={form.negative[level]} onChange={(event) => setNegative({ [level]: event.target.value })} error={errors[`negative_${level}`]} />)}</div>}
      <p className="m-0 text-xs text-subtle">Only wrong answers lose marks. Blank answers score 0, and a total never goes below 0.</p>
    </Fieldset>
    <Fieldset legend="Pass rule (visible to staff only)">
      <div className="grid gap-2 sm:grid-cols-3">
        <Radio name="pass" value="none" checked={form.passing.mode === 'none'} onChange={(value) => set({ passing: { mode: value, value: '' } })} label="No pass mark" />
        <Radio name="pass" value="marks" checked={form.passing.mode === 'marks'} onChange={(value) => set({ passing: { ...form.passing, mode: value } })} label="Minimum marks" />
        <Radio name="pass" value="percentage" checked={form.passing.mode === 'percentage'} onChange={(value) => set({ passing: { ...form.passing, mode: value } })} label="Minimum percentage" />
      </div>
      {form.passing.mode !== 'none' && <Input label={form.passing.mode === 'marks' ? 'Pass mark' : 'Pass percentage'} inputMode="decimal" value={form.passing.value} onChange={(event) => set({ passing: { ...form.passing, value: event.target.value } })} error={errors.passing} fieldClassName="max-w-xs" />}
    </Fieldset>
    <p className="m-0 text-sm" role="status">Maximum marks: <strong>{maximum === null ? 'depends on the questions drawn' : maximum}</strong></p>
  </div>;
}

function CheckList({ legend, options, selected, onChange, fallbackLabel }) {
  const [text, setText] = useState('');
  const toggle = (value) => onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);
  const extras = selected.filter((value) => !options.some((option) => option.value === value));
  return <Fieldset legend={legend}>
    {options.length > 0 && <div className="flex flex-wrap gap-2">{options.map((option) => <label key={option.value} className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm has-[:checked]:border-[var(--cyan)]">
      <input type="checkbox" className="h-4 w-4" checked={selected.includes(option.value)} onChange={() => toggle(option.value)} />{option.label}{option.count !== undefined && <span className="text-subtle">{option.count}</span>}</label>)}</div>}
    {options.length === 0 && <div className="flex gap-2"><Input label={fallbackLabel} hideLabel value={text} onChange={(event) => setText(event.target.value)} placeholder={fallbackLabel} fieldClassName="flex-1" />
      <Button onClick={() => { const value = text.trim(); if (value && !selected.includes(value)) onChange([...selected, value]); setText(''); }} disabled={!text.trim()}>Add</Button></div>}
    {extras.length > 0 && <div className="flex flex-wrap gap-1.5">{extras.map((value) => <Badge key={value}>{value}<button type="button" className="ml-1" aria-label={`Remove ${value}`} onClick={() => toggle(value)}><X size={12} aria-hidden="true" /></button></Badge>)}</div>}
  </Fieldset>;
}

export function EligibilityStep({ form, set, errors }) {
  const e = form.eligibility;
  const patch = (value) => set({ eligibility: { ...e, ...value } });
  const facets = useResource('/admin/students/facets');
  const groups = useResource('/admin/student-groups');
  const [search, setSearch] = useState('');
  const results = useResource(search.trim().length >= 2 ? `/admin/students${query({ q: search.trim(), status: 'active', page_size: 8 })}` : null);
  const facet = (name, mapper = (value) => String(value)) => (facets.data?.[name] || []).map((item) => ({ value: mapper(item.value), label: mapper(item.value), count: item.count }));
  const ids = parseIdentifiers(e.identifiers);
  const addStudent = (student) => patch({ studentIds: [...new Set([...e.studentIds, student.id])], students: { ...e.students, [student.id]: `${student.name} (${student.academic_roll_number || student.member_id})` } });
  return <div className="grid gap-5">
    <Fieldset legend="Who can take this assessment?" error={errors.eligibility}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Radio name="who" value="all" checked={e.who === 'all'} onChange={(value) => patch({ who: value })} label="All active students" />
        <Radio name="who" value="custom" checked={e.who === 'custom'} onChange={(value) => patch({ who: value })} label="Selected students" description="Individuals, identifiers, groups or filters" />
      </div>
    </Fieldset>
    {e.who === 'custom' && <>
      <Fieldset legend="Individual students">
        <Input label="Find a student" hideLabel placeholder="Search by name or register number" icon={Search} value={search} onChange={(event) => setSearch(event.target.value)} />
        {results.data?.items?.length > 0 && <ul className="m-0 grid list-none gap-1 p-0">{results.data.items.map((student) => <li key={student.id}><Button size="sm" disabled={e.studentIds.includes(student.id)} onClick={() => addStudent(student)}>Add {student.name} ({student.academic_roll_number || student.member_id})</Button></li>)}</ul>}
        {results.error && <p className="m-0 text-xs text-subtle">Student search is not available for your account. Enter register numbers below instead.</p>}
        {e.studentIds.length > 0 && <div className="flex flex-wrap gap-1.5" aria-label="Selected students">{e.studentIds.map((id) => <Badge key={id}>{e.students[id] || `Student ${id.slice(0, 8)}`}<button type="button" className="ml-1" aria-label={`Remove ${e.students[id] || id}`} onClick={() => patch({ studentIds: e.studentIds.filter((value) => value !== id) })}><X size={12} aria-hidden="true" /></button></Badge>)}</div>}
      </Fieldset>
      <Textarea label="Register numbers" rows={3} hint={`One per line or comma separated. ${ids.length} entered. Unknown or inactive students are reported when you preview.`} value={e.identifiers} onChange={(event) => patch({ identifiers: event.target.value })} />
      <Fieldset legend="Student groups">
        {groups.loading && <Skeleton className="h-8" />}
        {groups.data?.items?.length === 0 && <p className="m-0 text-sm text-muted">No groups yet.</p>}
        {groups.error && <p className="m-0 text-xs text-subtle">Groups could not be loaded.</p>}
        <div className="flex flex-wrap gap-2">{(groups.data?.items || []).map((group) => <label key={group.id} className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm has-[:checked]:border-[var(--cyan)]">
          <input type="checkbox" className="h-4 w-4" checked={e.groupIds.includes(group.id)} onChange={() => patch({ groupIds: e.groupIds.includes(group.id) ? e.groupIds.filter((id) => id !== group.id) : [...e.groupIds, group.id] })} />{group.name}<span className="text-subtle">{group.member_count}</span></label>)}</div>
      </Fieldset>
      <p className="m-0 text-xs text-subtle">Students, identifiers and groups are combined. Department, year, batch and section filters narrow a set together: a student must match every filter you use.</p>
      <div className="grid gap-5 md:grid-cols-2">
        <CheckList legend="Department" options={facet('department')} selected={e.departments} onChange={(value) => patch({ departments: value })} fallbackLabel="Department" />
        <Fieldset legend="Academic year"><div className="flex flex-wrap gap-2">{[1, 2, 3, 4, 5, 6].map((year) => <label key={year} className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm has-[:checked]:border-[var(--cyan)]">
          <input type="checkbox" className="h-4 w-4" checked={e.academicYears.includes(year)} onChange={() => patch({ academicYears: e.academicYears.includes(year) ? e.academicYears.filter((value) => value !== year) : [...e.academicYears, year].sort() })} />Year {year}</label>)}</div></Fieldset>
        <CheckList legend="Batch" options={facet('batch')} selected={e.batches} onChange={(value) => patch({ batches: value })} fallbackLabel="Batch" />
        <CheckList legend="Section" options={facet('section')} selected={e.sections} onChange={(value) => patch({ sections: value })} fallbackLabel="Section" />
      </div>
    </>}
  </div>;
}

export function SettingsStep({ form, set, errors, canRelease }) {
  return <div className="grid gap-5">
    <Input label="Attempts allowed per student" required inputMode="numeric" value={form.attemptLimit} onChange={(event) => set({ attemptLimit: event.target.value })} error={errors.attemptLimit} fieldClassName="max-w-xs" />
    <Toggle label="Shuffle question order" description="Each student sees the questions in a different order." checked={form.randomizeQuestions} onChange={(value) => set({ randomizeQuestions: value })} />
    <Toggle label="Shuffle answer options" description="Applies to single and multiple choice questions." checked={form.randomizeOptions} onChange={(value) => set({ randomizeOptions: value })} />
    <div className="grid gap-1">
      <Toggle label="Let students see their marks after release" description="Off by default. Even when on, marks appear only after you release the results, and students see only obtained / maximum." checked={form.marksVisible} onChange={(value) => set({ marksVisible: value })} disabled={!canRelease} />
      {!canRelease && <p className="m-0 text-xs text-subtle">You need permission to release results to change this. It stays off.</p>}
    </div>
  </div>;
}
