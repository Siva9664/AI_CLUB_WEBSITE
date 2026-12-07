import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BarChart3, ClipboardCheck, ClipboardList, Download, Eye, EyeOff, Send, Undo2 } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { v1 } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Skeleton, Textarea, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { DIFFICULTY_TONE, downloadFile, errorText, query, TYPE_LABELS } from './api';

const ATTEMPT_STATUS = { in_progress: { label: 'In progress', tone: 'warning' }, submitted: { label: 'Submitted', tone: 'success' } };
const REASON = { student: 'Submitted by the student', expired: 'Time ran out', closed_by_admin: 'Closed by an administrator' };

function AssessmentChooser() {
  const { data, error, loading, retry } = useResource(`/admin/assessments${query({ page_size: 100 })}`);
  const items = (data?.items || []).filter((item) => item.status !== 'draft');
  return <>
    <PortalHeading eyebrow="Academics" title="Evaluation and review" description="Open an assessment to see every attempt, grade descriptive and coding answers, and release results." />
    {loading && <Skeleton className="h-32" />}
    {error && <ErrorState title="Assessments could not be loaded" error={error} onRetry={retry} />}
    {data && items.length === 0 && <EmptyState icon={ClipboardList} title="Nothing to review yet">Assessments appear here once they are published.</EmptyState>}
    {items.length > 0 && <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">{items.map((item) => <li key={item.id}><Card interactive className="grid h-full gap-2 p-5">
      <div className="flex flex-wrap gap-1.5"><Badge tone={item.lifecycle === 'open' ? 'success' : item.lifecycle === 'closed' ? 'warning' : 'neutral'}>{item.lifecycle}</Badge>{item.results_released && <Badge tone="cyan">Results released</Badge>}</div>
      <h2 className="m-0 text-lg [overflow-wrap:anywhere]">{item.config.title}</h2>
      <p className="m-0 text-sm text-muted">{formatDateTime(item.config.opens_at)} to {formatDateTime(item.config.closes_at)}</p>
      <div className="mt-auto pt-2"><Button to={`/admin/assessment-review/${encodeURIComponent(item.id)}`} variant="primary" icon={ClipboardCheck}>Review attempts</Button></div>
    </Card></li>)}</ul>}
  </>;
}

function ResultsControls({ assessment, reload }) {
  const toast = useToast();
  const { session } = useAuth();
  const canRelease = allowed(session, P.ASSESS_RELEASE);
  const canExport = allowed(session, P.REPORTS);
  const [busy, setBusy] = useState('');
  const base = `/admin/assessments/${encodeURIComponent(assessment.id)}`;
  async function run(kind, call, success) {
    setBusy(kind);
    try { await call(); toast({ title: success, tone: 'success' }); reload(); }
    catch (cause) { toast({ title: 'Action failed', description: errorText(cause), tone: 'danger' }); } finally { setBusy(''); }
  }
  const exportFile = (format) => downloadFile(`${base}/results/export?format=${format}`, `results.${format}`).catch((cause) => toast({ title: 'Export failed', description: errorText(cause), tone: 'danger' }));
  return <Card className="grid gap-4 p-5" role="region" aria-labelledby="release-title">
    <h2 id="release-title" className="m-0 text-base">Results and student visibility</h2>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Badge tone={assessment.results_released ? 'success' : 'neutral'}>{assessment.results_released ? `Released ${formatDateTime(assessment.results_released_at)}` : 'Not released'}</Badge>
      <Badge tone={assessment.marks_visible ? 'cyan' : 'neutral'} icon={assessment.marks_visible ? Eye : EyeOff}>{assessment.marks_visible ? 'Marks visible to students' : 'Marks hidden from students'}</Badge>
    </div>
    <p className="m-0 text-sm text-muted">Students see only &quot;obtained / maximum&quot; and only when marks are visible and the results are released. Release is possible once the assessment is closed, no attempt is running and every descriptive and coding answer is graded.</p>
    {canRelease && <div className="flex flex-wrap items-center gap-3">
      <Toggle label="Marks visible to students" checked={assessment.marks_visible} disabled={busy === 'visibility'} onChange={(visible) => run('visibility', () => v1.post(`${base}/marks-visibility`, { visible }), visible ? 'Marks are now visible once released' : 'Marks are hidden')} />
      {assessment.results_released
        ? <Button icon={Undo2} loading={busy === 'withhold'} onClick={() => run('withhold', () => v1.post(`${base}/withhold-results`, {}), 'Results withheld')}>Withhold results</Button>
        : <Button variant="primary" icon={Send} loading={busy === 'release'} onClick={() => run('release', () => v1.post(`${base}/release-results`, {}), 'Results released')}>Release results</Button>}
    </div>}
    {canExport && <div className="flex flex-wrap gap-2" role="group" aria-label="Download results">
      {['csv', 'xlsx', 'pdf'].map((format) => <Button key={format} size="sm" icon={Download} onClick={() => exportFile(format)}>{format.toUpperCase()}</Button>)}
    </div>}
  </Card>;
}

export function AssessmentAttempts({ assessmentId }) {
  const assessment = useResource(`/admin/assessments/${encodeURIComponent(assessmentId)}`);
  const attempts = useResource(`/admin/assessments/${encodeURIComponent(assessmentId)}/attempts`);
  const rows = (attempts.data?.items || []).map((item) => ({ ...item, name: item.student.name, member_id: item.student.member_id }));
  const columns = [
    { key: 'name', header: 'Student', render: (row) => <span><span className="font-semibold">{row.name}</span><span className="block text-xs text-subtle">{row.member_id}{row.student.register_number ? ` · ${row.student.register_number}` : ''}</span></span> },
    { key: 'attempt_number', header: 'Attempt' },
    { key: 'status', header: 'Status', render: (row) => <span className="inline-flex flex-wrap gap-1"><Badge tone={ATTEMPT_STATUS[row.status]?.tone}>{ATTEMPT_STATUS[row.status]?.label || row.status}</Badge>{row.submission_reason && <span className="text-xs text-subtle">{REASON[row.submission_reason] || row.submission_reason}</span>}</span> },
    { key: 'submitted_at', header: 'Submitted', render: (row) => formatDateTime(row.submitted_at) || '—' },
    { key: 'obtained', header: 'Marks', sortValue: (row) => Number(row.obtained) || 0, render: (row) => (row.obtained === null || row.obtained === undefined ? '—' : `${row.obtained} / ${row.max}`) },
    { key: 'evaluation', header: 'Evaluation', sortable: false, render: (row) => (row.status !== 'submitted' ? '—' : row.evaluation_complete ? <Badge tone="success">Complete{row.passed === true ? ', passed' : row.passed === false ? ', failed' : ''}</Badge> : <Badge tone="warning">{row.pending_questions} to grade</Badge>) },
    { key: 'event_count', header: 'Events' },
    { key: 'open', header: 'Review', sortable: false, render: (row) => <Link className="font-semibold" to={`/admin/assessment-review/attempt/${encodeURIComponent(row.id)}`}>Open<span className="sr-only"> attempt {row.attempt_number} of {row.name}</span></Link> },
  ];
  const info = assessment.data;
  return <>
    <PortalHeading eyebrow="Evaluation and review" title={info?.config?.title || 'Assessment'} description={info ? `Maximum marks ${info.max_marks ?? '—'} · ${attempts.data?.total ?? 0} attempts` : undefined}
      actions={<><Button to="/admin/assessment-review" icon={ArrowLeft}>All assessments</Button><Button to={`/admin/analytics/${encodeURIComponent(assessmentId)}`} icon={BarChart3}>Analytics</Button></>} />
    {assessment.error && <ErrorState title="Assessment could not be loaded" error={assessment.error} onRetry={assessment.retry} />}
    <div className="grid gap-6">
      {info && info.engine === 'v2' && <ResultsControls assessment={info} reload={() => { assessment.retry(); attempts.retry(); }} />}
      {attempts.loading && <Skeleton className="h-40" />}
      {attempts.error && <ErrorState title="Attempts could not be loaded" error={attempts.error} onRetry={attempts.retry} />}
      {attempts.data && <DataTable caption="Attempts" columns={columns} rows={rows} pageSize={25} emptyTitle="No attempts yet" emptyText="Attempts appear here once students start." />}
    </div>
  </>;
}

function OptionList({ question }) {
  const selected = new Set(question.response?.option_ids || (question.response?.option_id ? [question.response.option_id] : []));
  const correct = new Set(question.correct_option_ids || []);
  return <ul className="m-0 grid list-none gap-1 p-0 text-sm">{question.options.map((option) => <li key={option.id} className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 ${correct.has(option.id) ? 'border-[var(--success,#16a34a)]' : 'border-line'}`}>
    <span className="[overflow-wrap:anywhere]">{option.text}</span>
    {selected.has(option.id) && <Badge tone="cyan">Student chose this</Badge>}
    {correct.has(option.id) && <Badge tone="success">Correct</Badge>}
  </li>)}</ul>;
}

function GradeForm({ attemptId, question, version, onGraded }) {
  const toast = useToast();
  const correction = question.grade_status !== 'pending';
  const [marks, setMarks] = useState(question.awarded_marks === null || question.awarded_marks === undefined ? '' : String(question.awarded_marks));
  const [feedback, setFeedback] = useState(question.feedback || '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const value = Number(marks);
    if (marks.trim() === '' || !Number.isFinite(value)) { setError('Enter the marks.'); return; }
    if (value > Number(question.marks) || value < -Number(question.negative_marks)) { setError(`Marks must be between ${-Number(question.negative_marks)} and ${question.marks}.`); return; }
    if (correction && !reason.trim()) { setError('Give a reason for changing an existing grade.'); return; }
    setBusy(true); setError('');
    try {
      await v1.patch(`/admin/attempts/${encodeURIComponent(attemptId)}/questions/${encodeURIComponent(question.id)}/grade`, { marks: String(value), feedback: feedback.trim(), reason: reason.trim(), expected_version: version });
      toast({ title: correction ? 'Grade corrected' : 'Grade saved', tone: 'success' });
      onGraded();
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  }
  return <form onSubmit={submit} noValidate className="grid gap-3 rounded-xl border border-line p-3" aria-label={`Grade question ${question.position + 1}`}>
    <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
      <Input label={`Marks (max ${question.marks})`} inputMode="decimal" value={marks} onChange={(event) => setMarks(event.target.value)} />
      <Textarea label="Feedback to record" rows={2} maxLength={5000} value={feedback} onChange={(event) => setFeedback(event.target.value)} />
    </div>
    {correction && <Input label="Reason for the change" required value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} />}
    {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
    <div><Button type="submit" variant="primary" size="sm" loading={busy}>{correction ? 'Correct grade' : 'Save grade'}</Button></div>
  </form>;
}

function QuestionReview({ attemptId, question, attempt, canGrade, reload }) {
  const manual = question.type === 'descriptive' || question.type === 'coding';
  const response = question.response;
  return <li className="ui-card grid gap-3 p-4">
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <strong>Question {question.position + 1}</strong><Badge tone={DIFFICULTY_TONE[question.difficulty]}>{question.difficulty}</Badge><Badge>{TYPE_LABELS[question.type]}</Badge>
      <span className="text-subtle">{question.marks} marks{Number(question.negative_marks) ? `, −${question.negative_marks} if wrong` : ''}</span>
      {question.grade_status && <Badge tone={question.grade_status === 'pending' ? 'warning' : question.is_correct ? 'success' : 'neutral'}>{question.grade_status === 'pending' ? 'Awaiting grading' : `Awarded ${question.awarded_marks ?? 0} / ${question.marks}`}</Badge>}
      {!question.answered && <Badge>Unanswered</Badge>}{question.flagged && <Badge tone="violet">Marked for review</Badge>}
    </div>
    <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{question.prompt}</p>
    {question.options.length > 0 && <OptionList question={question} />}
    {question.type === 'short_answer' && <div className="grid gap-1 text-sm"><p className="m-0"><span className="text-subtle">Answer: </span>{response?.text || '—'}</p><p className="m-0"><span className="text-subtle">Accepted: </span>{question.accepted_answers.join(' · ') || '—'}</p></div>}
    {question.type === 'descriptive' && <pre className="m-0 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-sm [overflow-wrap:anywhere]" aria-label="Student answer">{response?.text || 'No answer'}</pre>}
    {question.type === 'coding' && <div className="grid gap-1"><p className="m-0 text-xs text-subtle">Language: {response?.language || question.coding?.language || 'not set'} · code is never executed</p>
      <pre className="m-0 max-h-96 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-sm" aria-label="Student code">{response?.code || 'No answer'}</pre></div>}
    {question.rubric && <p className="m-0 text-sm"><span className="text-subtle">Rubric: </span>{question.rubric}</p>}
    {question.explanation && <p className="m-0 text-sm"><span className="text-subtle">Explanation: </span>{question.explanation}</p>}
    {question.feedback && <p className="m-0 text-sm"><span className="text-subtle">Feedback: </span>{question.feedback}{question.grader?.name ? ` (${question.grader.name})` : ''}</p>}
    {manual && canGrade && attempt.status === 'submitted' && <GradeForm key={`${question.id}-${attempt.evaluation_version}`} attemptId={attemptId} question={question} version={attempt.evaluation_version} onGraded={reload} />}
  </li>;
}

export function AttemptReview({ attemptId }) {
  const { session } = useAuth();
  const canGrade = allowed(session, P.ASSESS_GRADE);
  const { data, error, loading, retry } = useResource(`/admin/attempts/${encodeURIComponent(attemptId)}`);
  const attempt = data?.attempt;
  return <>
    <PortalHeading eyebrow="Attempt review" title={attempt ? `${attempt.student.name}, attempt ${attempt.attempt_number}` : 'Attempt'}
      description={data ? `${data.assessment.title} · ${attempt.student.member_id}` : undefined}
      actions={<>{data && <Button to={`/admin/assessment-review/${encodeURIComponent(data.assessment.id)}`} icon={ArrowLeft}>All attempts</Button>}</>} />
    {loading && <Skeleton className="h-64" />}
    {error && <ErrorState title="Attempt could not be loaded" error={error} onRetry={retry} />}
    {data && <div className="grid gap-6">
      <Card className="grid gap-3 p-5">
        <dl className="m-0 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <div><dt className="text-xs text-subtle">Status</dt><dd className="m-0 font-semibold">{ATTEMPT_STATUS[attempt.status]?.label || attempt.status}{attempt.submission_reason ? `, ${REASON[attempt.submission_reason] || attempt.submission_reason}` : ''}</dd></div>
          <div><dt className="text-xs text-subtle">Marks</dt><dd className="m-0 font-semibold">{attempt.obtained === null ? '—' : `${attempt.obtained} / ${attempt.max}`}</dd></div>
          <div><dt className="text-xs text-subtle">Percentage</dt><dd className="m-0 font-semibold">{attempt.percentage_text ? `${attempt.percentage_text}%` : '—'}</dd></div>
          <div><dt className="text-xs text-subtle">Result</dt><dd className="m-0 font-semibold">{attempt.passed === true ? 'Passed' : attempt.passed === false ? 'Failed' : data.assessment.pass_rule.mode === 'none' ? 'No pass rule' : 'Pending'}</dd></div>
          <div><dt className="text-xs text-subtle">Started</dt><dd className="m-0">{formatDateTime(attempt.started_at)}</dd></div>
          <div><dt className="text-xs text-subtle">Submitted</dt><dd className="m-0">{formatDateTime(attempt.submitted_at) || '—'}</dd></div>
          <div><dt className="text-xs text-subtle">Evaluation</dt><dd className="m-0">{attempt.evaluation_complete ? 'Complete' : `${attempt.pending_questions ?? 0} to grade`}</dd></div>
          <div><dt className="text-xs text-subtle">Integrity events</dt><dd className="m-0">{attempt.event_count}</dd></div>
        </dl>
        {data.difficulty_breakdown.length > 0 && <div className="ui-table-scroll" role="region" aria-label="Marks by difficulty" tabIndex={0}><table className="ui-table text-sm"><caption className="sr-only">Marks by difficulty</caption>
          <thead><tr><th scope="col">Difficulty</th><th scope="col">Questions</th><th scope="col">Answered</th><th scope="col">Correct</th><th scope="col">Marks</th></tr></thead>
          <tbody>{data.difficulty_breakdown.map((level) => <tr key={level.difficulty}><th scope="row">{level.difficulty}</th><td>{level.questions}</td><td>{level.answered}</td><td>{level.correct}</td><td>{level.obtained} / {level.max}</td></tr>)}</tbody></table></div>}
      </Card>
      <section aria-labelledby="questions-title" className="grid gap-3">
        <h2 id="questions-title" className="m-0 text-lg">Questions as served to the student</h2>
        <ol className="m-0 grid list-none gap-3 p-0">{data.questions.map((question) => <QuestionReview key={question.id} attemptId={attemptId} question={{ ...question, feedback: question.feedback }} attempt={attempt} canGrade={canGrade} reload={retry} />)}</ol>
      </section>
      <section aria-labelledby="events-title" className="grid gap-2">
        <h2 id="events-title" className="m-0 text-lg">Events</h2>
        {data.events.length === 0 ? <p className="m-0 text-sm text-muted">No events were recorded.</p> : <ul className="m-0 grid list-none gap-1 p-0 text-sm">{data.events.map((event) => <li key={event.id}><time dateTime={event.recorded_at}>{formatDateTime(event.recorded_at)}</time> · {event.type.replaceAll('_', ' ')}</li>)}</ul>}
      </section>
      {data.evaluation_history.length > 0 && <section aria-labelledby="history-title" className="grid gap-2">
        <h2 id="history-title" className="m-0 text-lg">Evaluation history</h2>
        <ol className="m-0 grid list-none gap-2 p-0 text-sm">{data.evaluation_history.map((entry) => <li key={entry.id} className="ui-card p-3">
          <strong>{entry.action.replaceAll('_', ' ')}</strong> · version {entry.version} · {entry.actor?.name || 'System'} · {formatDateTime(entry.at)}
          {entry.reason && <span className="block text-muted">{entry.reason}</span>}</li>)}</ol>
      </section>}
    </div>}
  </>;
}

export default function ReviewPages() {
  const { assessmentId, attemptId } = useParams();
  return <PortalShell section="Evaluation/Review">
    {attemptId ? <AttemptReview key={attemptId} attemptId={attemptId} /> : assessmentId ? <AssessmentAttempts key={assessmentId} assessmentId={assessmentId} /> : <AssessmentChooser />}
  </PortalShell>;
}
