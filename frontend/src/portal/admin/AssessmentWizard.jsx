import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Rocket, Save } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { v1 } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useClockNow } from '../../lib/useClockNow';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Modal, Skeleton, useToast, cx } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { DIFFICULTY_TONE, errorText, TYPE_LABELS } from './api';
import { availableFromBanks, buildPayload, emptyForm, formFromConfig, maximumMarks, modeById, perBank, questionsPerAttempt, validateAll, validateStep, wizardSteps } from './assessment-config';
import { BanksStep, BasicsStep, DifficultyStep, EligibilityStep, MarksStep, SettingsStep } from './WizardSteps';

function PreviewStep({ state, form }) {
  if (!state) return <LoadingState label="Checking the question pool…" />;
  const { check, sample, eligible } = state;
  const requested = Object.entries(check.requested || {});
  return <div className="grid gap-5">
    <Card className="grid gap-3 p-4">
      <p className="m-0 flex flex-wrap items-center gap-2 font-semibold">{check.ok ? <Badge tone="success" icon={Check}>Ready to publish</Badge> : <Badge tone="danger">Needs attention</Badge>}</p>
      {!check.ok && <ul className="m-0 list-disc pl-5 text-sm" role="alert">{check.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      {check.banks?.length > 0 && <div className="ui-table-scroll" role="region" aria-label="Requested and available questions per bank" tabIndex={0}><table className="ui-table text-sm"><caption className="sr-only">Requested and available questions per bank</caption>
        <thead><tr><th scope="col">Question bank</th><th scope="col">Requested</th><th scope="col">Available (approved)</th></tr></thead>
        <tbody>{check.banks.map((bank) => {
          const short = Object.entries(bank.requested).some(([level, wanted]) => (bank.available?.[level] ?? 0) < wanted);
          const describe = (counts, keys) => keys.map((level) => `${counts?.[level] ?? 0} ${level === 'total' ? 'any difficulty' : level}`).join(', ');
          const keys = Object.keys(bank.requested);
          return <tr key={bank.bank_id}><th scope="row" className="[overflow-wrap:anywhere]">{bank.title}</th><td>{describe(bank.requested, keys)}</td>
            <td className={short ? 'font-bold text-[var(--danger,#b42318)]' : ''}>{describe(bank.available, keys)}</td></tr>;
        })}</tbody>
      </table></div>}
      {check.duplicates_excluded > 0 && <p className="m-0 text-sm text-muted">{check.duplicates_excluded} question{check.duplicates_excluded === 1 ? ' is' : 's are'} identical to a question in an earlier bank and will not be served twice.</p>}
      {check.shared_questions > 0 && <p className="m-0 text-sm text-muted">{check.shared_questions} question{check.shared_questions === 1 ? ' appears' : 's appear'} in more than one selected bank. Each student receives every question at most once; the banks share them so every bank still gets its full count.</p>}
      <div className="ui-table-scroll" role="region" aria-label="Requested and available questions" tabIndex={0}><table className="ui-table text-sm"><caption className="sr-only">Requested and available questions</caption>
        <thead><tr><th scope="col">Pool</th><th scope="col">Requested</th><th scope="col">Available (approved)</th></tr></thead>
        <tbody>{requested.map(([level, wanted]) => <tr key={level}><th scope="row">{level === 'total' ? 'All difficulties' : level}</th><td>{wanted}</td><td className={(check.available?.[level] ?? 0) < wanted ? 'font-bold text-[var(--danger,#b42318)]' : ''}>{check.available?.[level] ?? 0}</td></tr>)}</tbody>
      </table></div>
      <dl className="m-0 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-subtle">Questions per student</dt><dd className="m-0 font-semibold">{check.questions_per_attempt}</dd></div>
        <div><dt className="text-xs text-subtle">Maximum marks</dt><dd className="m-0 font-semibold">{check.max_marks ?? 'Depends on draw'}</dd></div>
        <div><dt className="text-xs text-subtle">Eligible students</dt><dd className="m-0 font-semibold">{check.eligible_students ?? eligible?.total ?? '—'}</dd></div>
        <div><dt className="text-xs text-subtle">Opens</dt><dd className="m-0 font-semibold">{formatDateTime(form.opensAt) || '—'}</dd></div>
      </dl>
      {eligible?.issues?.length > 0 && <ul className="m-0 list-disc pl-5 text-sm" role="alert">{eligible.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
    </Card>
    {sample && sample.questions?.length > 0 && <section aria-labelledby="sample-title" className="grid gap-2">
      <h3 id="sample-title" className="m-0 text-base">{sample.mode === 'sample_draw' ? 'Example of what one student receives' : 'Chosen questions'}</h3>
      {sample.note && <p className="m-0 text-sm text-muted">{sample.note}</p>}
      <ol className="m-0 grid list-none gap-2 p-0">{sample.questions.map((question, index) => <li key={`${question.question_id}-${index}`} className="ui-card grid gap-1 p-3 text-sm">
        <p className="m-0 flex flex-wrap items-center gap-2"><strong>{index + 1}.</strong><Badge tone={DIFFICULTY_TONE[question.difficulty]}>{question.difficulty}</Badge><Badge>{TYPE_LABELS[question.type]}</Badge><span className="text-subtle">{question.marks} marks{Number(question.negative_marks) ? `, −${question.negative_marks} if wrong` : ''}</span></p>
        <p className="m-0 [overflow-wrap:anywhere]">{question.prompt}</p>
        {question.options?.length > 0 && <ul className="m-0 pl-5">{question.options.map((option) => <li key={option.id}>{option.text}{question.correct_option_ids?.includes(option.id) ? ' ✓' : ''}</li>)}</ul>}
      </li>)}</ol>
    </section>}
  </div>;
}

function Summary({ form, assessmentId, check }) {
  const mode = modeById(form.modeId);
  const maximum = maximumMarks(form);
  const now = useClockNow();
  const future = form.opensAt && new Date(form.opensAt).getTime() > now;
  return <div className="grid gap-4">
    <Card className="grid gap-3 p-5">
      <h3 className="m-0 text-lg [overflow-wrap:anywhere]">{form.title}</h3>
      <dl className="m-0 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-xs text-subtle">Opens</dt><dd className="m-0 font-semibold">{formatDateTime(form.opensAt)}</dd></div>
        <div><dt className="text-xs text-subtle">Closes</dt><dd className="m-0 font-semibold">{formatDateTime(form.closesAt)}</dd></div>
        <div><dt className="text-xs text-subtle">Duration</dt><dd className="m-0 font-semibold">{form.durationMinutes} min</dd></div>
        <div><dt className="text-xs text-subtle">Questions</dt><dd className="m-0 font-semibold">{questionsPerAttempt(form)} ({perBank(form) ? `set per bank, ${form.bankPlan.length} bank${form.bankPlan.length === 1 ? '' : 's'}` : mode.label.toLowerCase()})</dd></div>
        <div><dt className="text-xs text-subtle">Maximum marks</dt><dd className="m-0 font-semibold">{maximum ?? check?.max_marks ?? 'Depends on draw'}</dd></div>
        <div><dt className="text-xs text-subtle">Attempts</dt><dd className="m-0 font-semibold">{form.attemptLimit}</dd></div>
        <div><dt className="text-xs text-subtle">Eligible</dt><dd className="m-0 font-semibold">{form.eligibility.who === 'all' ? 'All active students' : 'Selected students'}</dd></div>
        <div><dt className="text-xs text-subtle">Marks visible to students</dt><dd className="m-0 font-semibold">{form.marksVisible ? 'Yes, after release' : 'No'}</dd></div>
      </dl>
    </Card>
    <p className="m-0 text-sm text-muted">{assessmentId ? 'Your draft is saved.' : 'Nothing is saved yet.'} Publishing freezes the question pool and the list of eligible students. {future ? 'Because the opening time is in the future, students see it as scheduled and can start only once it opens.' : 'Students can start as soon as you publish.'} After publishing you can close or archive the assessment from the assessments list.</p>
  </div>;
}

function WizardBody({ initial, assessment, banks, banksState }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { session } = useAuth();
  const canRelease = allowed(session, P.ASSESS_RELEASE);
  const [form, setForm] = useState(initial);
  const [assessmentId, setAssessmentId] = useState(assessment?.id || null);
  const [savedMarksVisible, setSavedMarksVisible] = useState(Boolean(assessment?.marks_visible));
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const available = availableFromBanks(banks, form.bankIds);
  const ctx = { available, banks };
  const steps = wizardSteps(form);
  const current = steps[Math.min(step, steps.length - 1)].id;
  const set = (patch) => { setPreview(null); setForm((value) => ({ ...value, ...patch })); };

  async function save() {
    const all = validateAll(form, ctx);
    const failing = Object.keys(all)[0];
    if (failing) {
      setErrors(all[failing]); setStep(Math.max(0, steps.findIndex((item) => item.id === failing)));
      throw Object.assign(new Error('Fix the highlighted fields first.'), { validation: true });
    }
    const payload = buildPayload(form);
    const saved = assessmentId ? await v1.patch(`/admin/assessments/${encodeURIComponent(assessmentId)}`, payload) : await v1.post('/admin/assessments', payload);
    setAssessmentId(saved.id);
    if (canRelease && form.marksVisible !== savedMarksVisible) {
      await v1.post(`/admin/assessments/${encodeURIComponent(saved.id)}/marks-visibility`, { visible: form.marksVisible });
      setSavedMarksVisible(form.marksVisible);
    }
    return saved;
  }

  async function loadPreview(id) {
    setPreview(null);
    const base = `/admin/assessments/${encodeURIComponent(id)}`;
    try {
      const [check, sample, eligible] = await Promise.all([v1.post(`${base}/pool-check`, {}), v1.get(`${base}/preview`), v1.get(`${base}/eligible-students`)]);
      setPreview({ check, sample, eligible });
    } catch (cause) {
      setPreview({ check: { ok: false, issues: [errorText(cause)], requested: {}, available: {} } });
    }
  }

  async function goTo(index) {
    setServerError('');
    if (index > step) {
      const previewAt = steps.findIndex((item) => item.id === 'preview');
      for (let position = step; position < index && position < previewAt; position += 1) {
        const found = validateStep(steps[position].id, form, ctx);
        if (Object.keys(found).length) { setErrors(found); setStep(position); return; }
      }
    }
    setErrors({});
    if (steps[index].id === 'preview') {
      setBusy('next');
      try { const saved = await save(); setStep(index); setReached((value) => Math.max(value, index)); await loadPreview(saved.id); }
      catch (cause) { if (!cause.validation) setServerError(errorText(cause)); } finally { setBusy(''); }
      return;
    }
    setStep(index); setReached((value) => Math.max(value, index));
  }

  async function saveDraft() {
    setBusy('save'); setServerError('');
    try { await save(); toast({ title: 'Draft saved', tone: 'success' }); navigate('/admin/assessments'); }
    catch (cause) { if (!cause.validation) setServerError(errorText(cause)); } finally { setBusy(''); }
  }

  async function publish() {
    setBusy('publish'); setServerError('');
    try {
      const saved = await save();
      const result = await v1.post(`/admin/assessments/${encodeURIComponent(saved.id)}/publish`, {});
      toast({ title: new Date(form.opensAt) > new Date() ? 'Assessment scheduled' : 'Assessment published', description: `${result.publication?.eligible_students ?? ''} eligible students`, tone: 'success' });
      navigate('/admin/assessments');
    } catch (cause) { setConfirm(false); if (!cause.validation) setServerError(errorText(cause)); } finally { setBusy(''); }
  }

  async function archiveDraft() {
    setBusy('archive');
    try { await v1.post(`/admin/assessments/${encodeURIComponent(assessmentId)}/archive`, {}); toast({ title: 'Draft archived', tone: 'success' }); navigate('/admin/assessments'); }
    catch (cause) { setServerError(errorText(cause)); } finally { setBusy(''); }
  }

  const now = useClockNow();
  const future = form.opensAt && new Date(form.opensAt).getTime() > now;
  const blocked = preview && !preview.check.ok;
  return <>
    <PortalHeading eyebrow="Assessment wizard" title={assessment ? 'Edit assessment' : 'New assessment'} description={`Step ${step + 1} of ${steps.length}: ${steps[step].label}`} actions={<Button to="/admin/assessments" icon={ArrowLeft}>Back to assessments</Button>} />
    <nav aria-label="Wizard steps" className="mb-6">
      <ol className="m-0 flex list-none flex-wrap gap-2 p-0">
        {steps.map((item, index) => <li key={item.id}><button type="button" onClick={() => goTo(index)} disabled={index > reached + 1 || Boolean(busy)} aria-current={index === step ? 'step' : undefined}
          className={cx('ui-tab', index === step && 'is-active')} style={index === step ? { fontWeight: 700 } : undefined}>
          <span className="mr-1.5 text-subtle">{index + 1}.</span>{item.label}{index < step && <Check size={13} aria-hidden="true" className="ml-1 inline" />}</button></li>)}
      </ol>
    </nav>
    <form onSubmit={(event) => { event.preventDefault(); if (step < steps.length - 1) goTo(step + 1); }} noValidate className="grid gap-6" aria-label={steps[step].label}>
      <Card className="p-5 md:p-6">
        {current === 'basics' && <BasicsStep form={form} set={set} errors={errors} />}
        {current === 'banks' && <BanksStep form={form} set={set} errors={errors} banks={banks} loading={banksState.loading} error={banksState.error} />}
        {current === 'difficulty' && <DifficultyStep form={form} set={set} errors={errors} available={available} />}
        {current === 'marks' && <MarksStep form={form} set={set} errors={errors} banks={banks} />}
        {current === 'eligibility' && <EligibilityStep form={form} set={set} errors={errors} />}
        {current === 'settings' && <SettingsStep form={form} set={set} errors={errors} canRelease={canRelease} />}
        {current === 'preview' && <PreviewStep state={preview} form={form} />}
        {current === 'publish' && <Summary form={form} assessmentId={assessmentId} check={preview?.check} />}
      </Card>
      {serverError && <p className="m-0 rounded-lg border border-line p-3 text-sm text-[var(--danger,#b42318)]" role="alert">{serverError}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button icon={ArrowLeft} disabled={step === 0 || Boolean(busy)} onClick={() => goTo(step - 1)}>Previous</Button>
        <div className="flex flex-wrap gap-2">
          <Button icon={Save} loading={busy === 'save'} onClick={saveDraft}>Save draft</Button>
          {current === 'publish' && assessmentId && <Button variant="danger" loading={busy === 'archive'} onClick={archiveDraft}>Archive draft</Button>}
          {current !== 'publish' && <Button type="submit" variant="primary" iconRight={ArrowRight} loading={busy === 'next'}>Next</Button>}
          {current === 'publish' && <Button variant="primary" icon={Rocket} disabled={blocked || Boolean(busy)} onClick={() => setConfirm(true)}>{future ? 'Schedule' : 'Publish'}</Button>}
        </div>
      </div>
    </form>
    <Modal open={confirm} onClose={() => setConfirm(false)} title={future ? 'Schedule this assessment?' : 'Publish this assessment?'}
      description="Publishing freezes the question pool and the list of eligible students. The configuration can no longer be edited."
      footer={<><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" loading={busy === 'publish'} onClick={publish}>{future ? 'Schedule' : 'Publish'}</Button></>}>
      <p className="m-0 text-sm">{form.title}: opens {formatDateTime(form.opensAt)}, closes {formatDateTime(form.closesAt)}.</p>
    </Modal>
  </>;
}

export default function AssessmentWizard() {
  const { assessmentId } = useParams();
  const assessment = useResource(assessmentId ? `/admin/assessments/${encodeURIComponent(assessmentId)}` : null);
  const banks = useResource('/admin/question-banks?page_size=100');
  const editing = Boolean(assessmentId);
  const bankItems = banks.data?.items || [];
  let body;
  if (editing && assessment.loading) body = <div className="grid gap-4"><Skeleton className="h-10" /><Skeleton className="h-64" /></div>;
  else if (editing && assessment.error) body = <ErrorState title="Assessment could not be loaded" error={assessment.error} onRetry={assessment.retry} />;
  else if (editing && assessment.data && (assessment.data.status !== 'draft' || assessment.data.engine !== 'v2')) {
    body = <EmptyState title="This assessment can no longer be edited" action={<Button to="/admin/assessments" variant="primary">Back to assessments</Button>}>
      Only drafts of the current engine can be edited. A published assessment can be unpublished while nobody has started it.{' '}
      <Link to={`/admin/assessment-review/${encodeURIComponent(assessmentId)}`}>Open its results</Link>
    </EmptyState>;
  } else {
    body = <WizardBody key={assessmentId || 'new'} initial={assessment.data ? formFromConfig(assessment.data.config, assessment.data.marks_visible) : emptyForm()} assessment={assessment.data} banks={bankItems} banksState={{ loading: banks.loading, error: banks.error }} />;
  }
  // The wizard renders its own heading; loading, error and read-only states get the same page title.
  const heading = body.type === WizardBody ? null : <PortalHeading eyebrow="Assessment wizard" title="Edit assessment" actions={<Button to="/admin/assessments" icon={ArrowLeft}>Back to assessments</Button>} />;
  return <PortalShell section="Assessments" crumbs={[{ label: 'Administration', to: '/admin/dashboard' }, { label: 'Assessments', to: '/admin/assessments' }, { label: editing ? 'Edit' : 'New' }]}>{heading}{body}</PortalShell>;
}
