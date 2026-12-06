import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, ArrowRight, Bookmark, BookmarkCheck, CheckCircle2, CloudOff, Eraser, Expand, Loader2, Send, Timer, Wifi } from 'lucide-react';
import { apiV1 } from '../../../lib/apiV1';
import { Badge, Button, ErrorState, LoadingState, Modal, Select, Textarea, cx } from '../../../ui';
import ExamShell from '../../ExamShell';
import { clockOffset, formatCountdown, remainingSeconds } from '../assessment-state';
import { answersFromView, draftsToRestore, highestClientSeq, paletteCounts, paletteState, responseFor, retryBusy, SUBMISSION_REASON, TEXT_LIMITS, toggleOption, TYPE_LABEL } from './exam-model';
import { AnswerSaver, clearDrafts, EventLog, readDrafts, removeDraft, submitKey, writeDraft } from './exam-session';

const EMPTY = { response: null, flagged: false };
const attemptPath = (id) => `/student/attempts/${encodeURIComponent(id)}`;

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return online;
}

function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function SaveStatus({ online, statuses }) {
  const values = Object.values(statuses);
  const errors = values.filter((value) => value === 'error').length;
  const waiting = values.filter((value) => value === 'offline').length;
  const busy = values.some((value) => value === 'saving' || value === 'pending');
  let icon = CheckCircle2;
  let text = 'All answers saved';
  let tone = 'success';
  if (!online || waiting) { icon = CloudOff; text = waiting ? `Offline — ${waiting} answer${waiting === 1 ? '' : 's'} will save when you reconnect` : 'Offline — answers will save when you reconnect'; tone = 'warning'; }
  else if (errors) { icon = AlertTriangle; text = `${errors} answer${errors === 1 ? '' : 's'} could not be saved`; tone = 'danger'; }
  else if (busy) { icon = Loader2; text = 'Saving…'; tone = 'cyan'; }
  const Icon = icon;
  return <p className="m-0 inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold" role="status" aria-live="polite">
    <Badge tone={tone} className="min-w-0"><Icon size={13} aria-hidden="true" className={busy && tone === 'cyan' ? 'animate-spin' : undefined} /><span className="truncate">{text}</span></Badge>
    {online && !waiting && <Wifi size={14} aria-label="Online" className="flex-none text-success" />}
  </p>;
}

function CodingDetails({ coding }) {
  if (!coding) return null;
  const block = 'm-0 max-w-full overflow-x-auto whitespace-pre rounded-xl border border-line bg-surface-2 p-3 font-mono text-sm';
  return <div className="grid min-w-0 gap-3 text-sm">
    {coding.input_format && <div><h3 className="m-0 mb-1 text-sm">Input format</h3><p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-muted">{coding.input_format}</p></div>}
    {coding.output_format && <div><h3 className="m-0 mb-1 text-sm">Output format</h3><p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-muted">{coding.output_format}</p></div>}
    {coding.constraints && <div><h3 className="m-0 mb-1 text-sm">Constraints</h3><p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-muted">{coding.constraints}</p></div>}
    {coding.samples?.map((sample, index) => <div key={index} className="grid min-w-0 gap-2 sm:grid-cols-2">
      <div className="min-w-0"><h3 className="m-0 mb-1 text-xs uppercase tracking-wider text-subtle">Sample input {index + 1}</h3><pre className={block}>{sample.input}</pre></div>
      <div className="min-w-0"><h3 className="m-0 mb-1 text-xs uppercase tracking-wider text-subtle">Sample output {index + 1}</h3><pre className={block}>{sample.output}</pre></div>
    </div>)}
  </div>;
}

function AnswerInput({ question, entry, onChange }) {
  const response = entry?.response;
  const name = `q-${question.id}`;
  if (question.type === 'mcq_single' || question.type === 'true_false' || question.type === 'mcq_multi') {
    const multi = question.type === 'mcq_multi';
    const selected = multi ? response?.option_ids || [] : response?.option_id || null;
    return <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
      <legend className="sr-only">{multi ? 'Choose all that apply' : 'Choose one answer'}</legend>
      {multi && <p className="m-0 text-sm text-muted">Choose all that apply.</p>}
      {question.options.map((option) => {
        const checked = multi ? selected.includes(option.id) : selected === option.id;
        return <label key={option.id} className={cx('flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm', checked ? 'border-[var(--cyan)] bg-[var(--info-soft)]' : 'border-line bg-surface-2')}>
          <input type={multi ? 'checkbox' : 'radio'} name={name} className="mt-0.5 h-4 w-4 flex-none accent-[var(--cyan)]" checked={checked}
            onChange={() => onChange(multi ? responseFor('mcq_multi', toggleOption(selected, option.id)) : responseFor(question.type, option.id), 0)} />
          <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{option.text}</span>
        </label>;
      })}
    </fieldset>;
  }
  if (question.type === 'coding') {
    const language = response?.language || question.coding?.language || '';
    return <div className="grid min-w-0 gap-3">
      {question.coding?.language
        ? <p className="m-0 text-sm text-muted">Language: <strong className="text-ink">{question.coding.language}</strong></p>
        : <Select label="Language" value={language} onChange={(event) => onChange(responseFor('coding', response?.code || '', event.target.value), 0)}
          options={[{ value: '', label: 'Choose a language' }, ...['Python', 'C', 'C++', 'Java', 'JavaScript'].map((value) => ({ value, label: value }))]} />}
      <Textarea label="Your code" rows={14} spellCheck={false} autoCapitalize="none" autoCorrect="off" wrap="off" maxLength={TEXT_LIMITS.coding}
        className="w-full min-w-0 font-mono text-sm" value={response?.code || ''} hint="Code is saved automatically. It is not run; an evaluator grades it."
        onChange={(event) => onChange(responseFor('coding', event.target.value, language))} />
    </div>;
  }
  const limit = TEXT_LIMITS[question.type] ?? 2000;
  const text = response?.text || '';
  return <Textarea label="Your answer" rows={question.type === 'descriptive' ? 12 : 4} maxLength={limit} value={text}
    hint={`${text.length} / ${limit} characters`} className="w-full min-w-0" onChange={(event) => onChange(responseFor(question.type, event.target.value))} />;
}

function Palette({ questions, answers, current, onSelect }) {
  return <nav aria-label="Question palette" className="ui-card min-w-0 p-4">
    <h2 className="m-0 mb-3 text-sm">Questions</h2>
    <ol className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-2 p-0">
      {questions.map((question, index) => {
        const state = paletteState(question, answers[question.id]);
        const label = `Question ${index + 1}, ${state.answered ? 'answered' : 'not answered'}${state.marked ? ', marked for review' : ''}`;
        return <li key={question.id} className="min-w-0">
          <button type="button" onClick={() => onSelect(index)} aria-label={label} aria-current={index === current ? 'step' : undefined}
            className={cx('relative grid h-10 w-full place-items-center rounded-lg border text-sm font-semibold',
              state.answered ? 'border-transparent bg-[var(--success-soft)] text-success' : 'border-line bg-surface-2 text-muted',
              index === current && 'outline outline-2 outline-offset-2 outline-[var(--focus)]')}>
            {index + 1}
            {state.marked && <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full border-2 border-[var(--surface-solid)] bg-[var(--violet)]" aria-hidden="true" />}
          </button>
        </li>;
      })}
    </ol>
    <ul className="m-0 mt-4 grid list-none gap-1.5 p-0 text-xs text-muted">
      <li className="flex items-center gap-2"><span className="h-3 w-3 rounded bg-[var(--success-soft)] ring-1 ring-[var(--success)]" aria-hidden="true" />Answered</li>
      <li className="flex items-center gap-2"><span className="h-3 w-3 rounded border border-line bg-surface-2" aria-hidden="true" />Not answered</li>
      <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-[var(--violet)]" aria-hidden="true" />Marked for review</li>
    </ul>
  </nav>;
}

function Finished({ view, message }) {
  const attempt = view?.attempt;
  return <div className="mx-auto grid max-w-xl gap-4 py-10 text-center">
    <CheckCircle2 size={40} className="mx-auto text-success" aria-hidden="true" />
    <h1 className="m-0 text-2xl">Your attempt has been submitted</h1>
    {message && <p className="m-0 text-muted">{message}</p>}
    {attempt?.submission_reason && <p className="m-0 text-muted">{SUBMISSION_REASON[attempt.submission_reason] || 'Submitted'}</p>}
    <div className="flex flex-wrap justify-center gap-3">
      {attempt && <Button to={`${attemptPath(attempt.id)}/result`} variant="primary">View result status</Button>}
      <Button to="/student/history">Attempt history</Button>
    </div>
  </div>;
}

export default function ExamPage() {
  const { attemptId } = useParams();
  const navigate = useNavigate();
  const online = useOnline();
  const [reload, setReload] = useState(0);
  const [phase, setPhase] = useState('loading');
  const [loadError, setLoadError] = useState(null);
  const [view, setView] = useState(null);
  const [clock, setClock] = useState({ offset: 0, receivedAt: 0 });
  const [answers, setAnswers] = useState({});
  const [statuses, setStatuses] = useState({});
  const [errors, setErrors] = useState({});
  const [index, setIndex] = useState(0);
  const [overMessage, setOverMessage] = useState('');
  const [warning, setWarning] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const answersRef = useRef({});
  const saverRef = useRef(null);
  const logRef = useRef(null);
  const timeUpRef = useRef(false);
  const fullscreenRef = useRef(false);
  const headingRef = useRef(null);
  const base = attemptPath(attemptId);

  // Load (and resume after a refresh): the server copy plus any newer local drafts.
  useEffect(() => {
    let active = true;
    retryBusy(() => apiV1(base), { attempts: 5 }).then((data) => {
      if (!active) return;
      const receivedAt = Date.now();
      const delta = clockOffset(data.server_now, receivedAt);
      setView(data);
      setClock({ offset: delta, receivedAt });
      if (data.attempt?.status !== 'in_progress') { clearDrafts(attemptId); setPhase('over'); return; }
      const restored = draftsToRestore(data, readDrafts(attemptId), delta);
      const merged = { ...answersFromView(data), ...restored };
      answersRef.current = merged;
      setAnswers(merged);
      const saver = new AnswerSaver({
        seq: highestClientSeq(data),
        send: (questionId, body) => apiV1(`${base}/answers/${encodeURIComponent(questionId)}`, { method: 'PUT', body }),
        onStatus: (questionId, status, message) => {
          if (status === 'saved') removeDraft(attemptId, questionId);
          setStatuses((current) => ({ ...current, [questionId]: status }));
          setErrors((current) => ({ ...current, [questionId]: status === 'error' ? message : undefined }));
        },
        onOver: (error) => { clearDrafts(attemptId); setOverMessage(error.message); setPhase('over'); },
      });
      saverRef.current = saver;
      logRef.current = new EventLog({ send: (events) => apiV1(`${base}/events`, { method: 'POST', body: { events } }) });
      for (const [questionId, entry] of Object.entries(restored)) saver.queue(questionId, entry, 0);
      setPhase('ready');
    }).catch((error) => { if (active) { setLoadError(error); setPhase('error'); } });
    return () => { active = false; saverRef.current?.dispose(); };
  }, [attemptId, base, reload]);

  const ready = phase === 'ready';
  const now = useNow(ready);
  const remaining = view ? remainingSeconds(view.attempt?.deadline, clock.offset, Math.max(now, clock.receivedAt)) : null;

  // Integrity events are logged for the examiner; nothing is submitted automatically.
  useEffect(() => {
    if (!ready) return undefined;
    const log = (type, detail) => logRef.current?.push(type, detail);
    const flush = () => logRef.current?.flush();
    const onVisibility = () => {
      if (document.hidden) { log('tab_switch'); log('visibility_hidden'); }
      else {
        log('visibility_visible');
        setWarning('You left the assessment tab. This has been recorded for the examiner. Your attempt continues and has not been submitted.');
        flush();
      }
    };
    const onFullscreen = () => {
      if (document.fullscreenElement) { fullscreenRef.current = true; return; }
      if (fullscreenRef.current) {
        fullscreenRef.current = false;
        log('fullscreen_exit');
        setWarning('You left full screen. This has been recorded for the examiner. Your attempt continues.');
      }
    };
    const handlers = {
      blur: () => log('window_blur'), focus: () => log('window_focus'),
      copy: () => log('copy'), paste: () => log('paste'), contextmenu: () => log('context_menu'),
      offline: () => log('network_offline'),
      online: () => { log('network_online'); saverRef.current?.retry(); flush(); },
    };
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
    for (const [name, handler] of Object.entries(handlers)) window.addEventListener(name, handler);
    const timer = setInterval(() => { flush(); if (navigator.onLine !== false) saverRef.current?.retry(); }, 10_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('fullscreenchange', onFullscreen);
      for (const [name, handler] of Object.entries(handlers)) window.removeEventListener(name, handler);
      clearInterval(timer);
      flush();
    };
  }, [ready]);

  // When the server deadline passes, save what we can and let the server finalize the attempt.
  useEffect(() => {
    if (!ready || remaining !== 0 || timeUpRef.current) return;
    timeUpRef.current = true;
    (async () => {
      await saverRef.current?.flushAll().catch(() => {});
      try {
        const data = await retryBusy(() => apiV1(base));
        setView(data);
      } catch { /* the server settles the attempt regardless */ }
      clearDrafts(attemptId);
      setOverMessage('Time is up. Your saved answers were submitted automatically.');
      setPhase('over');
    })();
  }, [ready, remaining, base, attemptId]);

  // Warn before closing the tab while answers are unsaved.
  useEffect(() => {
    if (!ready) return undefined;
    const beforeUnload = (event) => { if (saverRef.current?.unsaved) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [ready]);

  const questions = useMemo(() => view?.questions || [], [view]);
  const question = questions[Math.min(index, Math.max(questions.length - 1, 0))];
  const counts = paletteCounts(questions, answers);

  const update = useCallback((questionId, patch, delay) => {
    const next = { ...(answersRef.current[questionId] || EMPTY), ...patch };
    answersRef.current = { ...answersRef.current, [questionId]: next };
    setAnswers(answersRef.current);
    writeDraft(attemptId, questionId, next);
    saverRef.current?.queue(questionId, next, delay);
  }, [attemptId]);

  const goTo = (next) => {
    setIndex(Math.max(0, Math.min(questions.length - 1, next)));
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  async function enterFullscreen() {
    try { await document.documentElement.requestFullscreen?.(); } catch { /* not supported */ }
  }

  async function submit(force = false) {
    setSubmitting(true);
    setSubmitError('');
    const unsaved = await saverRef.current?.flushAll() ?? 0;
    if (unsaved && !force) {
      setSubmitting(false);
      setSubmitError(`${unsaved} answer${unsaved === 1 ? ' has' : 's have'} not reached the server yet. Check your connection and try again, or submit what has been saved.`);
      return;
    }
    try {
      await logRef.current?.flush();
      // Safe to repeat: the Idempotency-Key makes a retried submit return the first result.
      await retryBusy(() => apiV1(`${base}/submit`, { method: 'POST', headers: { 'Idempotency-Key': submitKey(attemptId) } }),
        { attempts: 5, onWait: () => setSubmitError('The server is busy. Retrying your submission…') });
      setSubmitError('');
      clearDrafts(attemptId);
      navigate(`${base}/result`, { replace: true, state: { submitted: true } });
    } catch (error) {
      setSubmitting(false);
      setSubmitError(error.message);
    }
  }

  if (phase === 'loading') return <ExamShell><LoadingState label="Loading your attempt…" /></ExamShell>;
  if (phase === 'error') return <ExamShell><div className="py-10"><ErrorState title="The attempt could not be opened" error={loadError} onRetry={() => { setPhase('loading'); setReload((value) => value + 1); }} />
    <p className="mt-4 text-center"><Link to="/student/assessments" className="font-semibold text-link">Back to assessments</Link></p></div></ExamShell>;
  if (phase === 'over') return <ExamShell title={view?.assessment?.title}><Finished view={view} message={overMessage} /></ExamShell>;

  const entry = answers[question?.id] || EMPTY;
  const lowTime = remaining !== null && remaining <= 300;
  return <ExamShell title={view.assessment.title}>
    <div className="grid min-w-0 gap-4">
      <div className="ui-card flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 p-3 sm:p-4">
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="m-0 text-lg [overflow-wrap:anywhere] sm:text-xl">{view.assessment.title}</h1>
          <p className="m-0 text-xs text-muted">{counts.answered} of {counts.total} answered · {counts.marked} marked for review</p>
        </div>
        <div role="timer" aria-label="Time remaining" className={cx('inline-flex flex-none items-center gap-2 rounded-xl px-3 py-2 font-mono text-lg font-bold tabular-nums', lowTime ? 'bg-[var(--danger-soft)] text-danger' : 'bg-surface-2 text-ink')}>
          <Timer size={18} aria-hidden="true" />{formatCountdown(remaining)}
        </div>
        <span className="sr-only" aria-live="assertive">{remaining === 300 ? 'Five minutes remaining.' : remaining === 60 ? 'One minute remaining.' : ''}</span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SaveStatus online={online} statuses={statuses} />
          {typeof document !== 'undefined' && document.fullscreenEnabled && <Button size="sm" variant="ghost" icon={Expand} onClick={enterFullscreen}>Full screen</Button>}
          <Button size="sm" variant="primary" icon={Send} onClick={() => { setSubmitError(''); setConfirming(true); }}>Submit</Button>
        </div>
      </div>

      {warning && <div role="alert" className="flex min-w-0 items-start gap-3 rounded-xl border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-[var(--warning-soft)] p-3 text-sm">
        <AlertTriangle size={18} className="mt-0.5 flex-none text-warning" aria-hidden="true" />
        <p className="m-0 min-w-0 flex-1">{warning}</p>
        <button type="button" className="flex-none text-sm font-semibold underline" onClick={() => setWarning('')}>Dismiss</button>
      </div>}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        {question ? <section aria-labelledby="question-heading" className="ui-card grid min-w-0 gap-5 p-4 sm:p-6">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h2 id="question-heading" ref={headingRef} tabIndex={-1} className="m-0 text-base outline-none">Question {index + 1} of {questions.length}</h2>
            <span className="text-xs font-semibold text-subtle">{TYPE_LABEL[question.type] || question.type}</span>
          </div>
          <p className="m-0 whitespace-pre-wrap text-base [overflow-wrap:anywhere]">{question.prompt}</p>
          <CodingDetails coding={question.type === 'coding' ? question.coding : null} />
          <AnswerInput key={question.id} question={question} entry={entry} onChange={(response, delay) => update(question.id, { response }, delay)} />
          {errors[question.id] && <p className="m-0 text-sm text-danger" role="alert">{errors[question.id]}</p>}
          <div className="flex min-w-0 flex-wrap gap-2 border-t border-line pt-4">
            <Button size="sm" variant="ghost" icon={Eraser} onClick={() => update(question.id, { response: null }, 0)} disabled={!paletteState(question, entry).answered}>Clear response</Button>
            <Button size="sm" variant={entry.flagged ? 'outline' : 'ghost'} icon={entry.flagged ? BookmarkCheck : Bookmark} aria-pressed={entry.flagged} onClick={() => update(question.id, { flagged: !entry.flagged }, 0)}>
              {entry.flagged ? 'Marked for review' : 'Mark for review'}
            </Button>
            <div className="ml-auto flex gap-2">
              <Button size="sm" icon={ArrowLeft} onClick={() => goTo(index - 1)} disabled={index === 0}>Previous</Button>
              <Button size="sm" iconRight={ArrowRight} onClick={() => goTo(index + 1)} disabled={index >= questions.length - 1}>Next</Button>
            </div>
          </div>
        </section> : <section className="ui-card p-6"><p className="m-0 text-muted">This attempt has no questions.</p></section>}
        <Palette questions={questions} answers={answers} current={index} onSelect={goTo} />
      </div>
      <p className="m-0 text-xs text-subtle">Answers save automatically. Leaving this tab or full screen is recorded for the examiner but never submits your attempt. The timer follows the server clock.</p>
    </div>

    <Modal open={confirming} onClose={() => !submitting && setConfirming(false)} title="Submit this attempt?" description="You cannot change your answers after submitting."
      footer={<>
        <Button onClick={() => setConfirming(false)} disabled={submitting}>Keep working</Button>
        {submitError && /not reached the server/.test(submitError) && <Button variant="danger" onClick={() => submit(true)} loading={submitting}>Submit saved answers</Button>}
        <Button variant="primary" icon={Send} onClick={() => submit(false)} loading={submitting}>Submit now</Button>
      </>}>
      <dl className="m-0 grid grid-cols-3 gap-3 text-center">
        <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-subtle">Answered</dt><dd className="m-0 text-xl font-bold">{counts.answered}</dd></div>
        <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-subtle">Not answered</dt><dd className="m-0 text-xl font-bold">{counts.unanswered}</dd></div>
        <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-subtle">Marked</dt><dd className="m-0 text-xl font-bold">{counts.marked}</dd></div>
      </dl>
      {submitError && <p className="mb-0 mt-4 text-sm text-danger" role="alert">{submitError}</p>}
    </Modal>
  </ExamShell>;
}
