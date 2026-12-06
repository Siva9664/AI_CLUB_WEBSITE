import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarClock, Clock3, FileQuestion, KeyRound, Play, RotateCcw } from 'lucide-react';
import { apiV1 } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, ErrorState, Input, Skeleton } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { assessmentStatus } from './assessment-state';
import { retryBusy, SUBMISSION_REASON } from './exam/exam-model';

const ATTEMPT_STATUS = { in_progress: ['In progress', 'warning'], submitted: ['Submitted', 'success'] };

function StartForm({ item }) {
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function start(event) {
    event.preventDefault();
    const value = code.trim();
    if (!value) { setError('Enter the access code shown by the examiner.'); return; }
    setBusy(true);
    setError('');
    try {
      // Safe to repeat: starting again resumes the attempt the first request may already have created.
      const data = await retryBusy(() => apiV1(`/student/assessments/${encodeURIComponent(item.id)}/start`, { method: 'POST', body: { access_code: value } }));
      navigate(`/student/attempts/${encodeURIComponent(data.attempt_id || data.attempt?.id)}`);
    } catch (failure) {
      setBusy(false);
      setError(failure.message);
    }
  }
  return <form onSubmit={start} noValidate className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_auto] sm:items-end">
    <Input label="Access code" name="access_code" icon={KeyRound} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12}
      value={code} onChange={(event) => { setCode(event.target.value); setError(''); }} error={error} hint="The examiner shows a code that changes every minute." />
    <Button type="submit" variant="primary" icon={Play} loading={busy} className="sm:mb-[1.6rem]">{busy ? 'Starting…' : 'Start assessment'}</Button>
  </form>;
}

export default function AssessmentDetailPage() {
  const { assessmentId } = useParams();
  const { data: item, error, loading, retry } = useResource(`/student/assessments/${encodeURIComponent(assessmentId)}`);
  const status = item ? assessmentStatus(item) : null;
  return <PortalShell section="Assessments">
    <div className="mb-4"><Button to="/student/assessments" variant="ghost" size="sm" icon={ArrowLeft}>All assessments</Button></div>
    {loading && <div className="grid gap-4"><Skeleton className="h-16" /><Skeleton className="h-48" /></div>}
    {error && <ErrorState title="This assessment could not be loaded" error={error} onRetry={retry} />}
    {item && <>
      <PortalHeading eyebrow={item.category || 'Assessment'} title={item.title} description={item.description} actions={<Badge tone={status.tone}>{status.label}</Badge>} />
      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="grid min-w-0 gap-6">
          <Card className="p-5 sm:p-6">
            <h2 className="m-0 mb-3 text-lg">Instructions</h2>
            {item.instructions ? <p className="m-0 whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{item.instructions}</p> : <p className="m-0 text-muted">No additional instructions were provided.</p>}
          </Card>
          <Card className="p-5 sm:p-6">
            <h2 className="m-0 mb-3 text-lg">{item.active_attempt_id ? 'Continue your attempt' : 'Start'}</h2>
            {item.active_attempt_id && <Button to={`/student/attempts/${encodeURIComponent(item.active_attempt_id)}`} variant="primary" icon={RotateCcw}>Resume attempt</Button>}
            {!item.active_attempt_id && item.can_start && <>
              {item.deadline_if_started_now && <p className="mb-4 mt-0 text-sm text-muted">If you start now, the attempt ends at <strong className="text-ink">{formatDateTime(item.deadline_if_started_now)}</strong>. The timer follows the server clock and keeps running if you close the page.</p>}
              <StartForm item={item} />
            </>}
            {!item.active_attempt_id && !item.can_start && <p className="m-0 text-muted">
              {item.availability === 'upcoming' ? `This assessment opens ${item.opens_at ? formatDateTime(item.opens_at) : 'soon'}.`
                : item.availability === 'closed' ? 'This assessment is closed.' : 'You have used all allowed attempts.'}
            </p>}
          </Card>
          {item.attempts?.length > 0 && <Card className="p-5 sm:p-6">
            <h2 className="m-0 mb-3 text-lg">Your attempts</h2>
            <ul className="m-0 grid list-none gap-3 p-0">
              {item.attempts.map((attempt) => {
                const [label, tone] = ATTEMPT_STATUS[attempt.status] || [attempt.status, 'neutral'];
                return <li key={attempt.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 p-3">
                  <div className="min-w-0">
                    <p className="m-0 font-semibold">Attempt {attempt.attempt_number} <Badge tone={tone} className="ml-2">{label}</Badge></p>
                    <p className="m-0 text-xs text-muted">Started {formatDateTime(attempt.started_at)}{attempt.submitted_at ? ` · Submitted ${formatDateTime(attempt.submitted_at)}` : ''}</p>
                    {attempt.submission_reason && <p className="m-0 text-xs text-subtle">{SUBMISSION_REASON[attempt.submission_reason] || attempt.submission_reason}</p>}
                  </div>
                  {attempt.status === 'submitted'
                    ? <Button size="sm" to={`/student/attempts/${encodeURIComponent(attempt.id)}/result`}>Result</Button>
                    : <Button size="sm" variant="primary" to={`/student/attempts/${encodeURIComponent(attempt.id)}`}>Resume</Button>}
                </li>;
              })}
            </ul>
          </Card>}
        </div>
        <Card as="aside" className="h-fit p-5" aria-label="Assessment details">
          <dl className="m-0 grid gap-3 text-sm">
            <div className="flex items-center gap-2"><FileQuestion size={16} className="text-link" aria-hidden="true" /><dt className="text-muted">Questions</dt><dd className="m-0 ml-auto font-semibold">{item.question_count ?? '—'}</dd></div>
            <div className="flex items-center gap-2"><Clock3 size={16} className="text-link" aria-hidden="true" /><dt className="text-muted">Duration</dt><dd className="m-0 ml-auto font-semibold">{item.duration_minutes} min</dd></div>
            <div className="flex items-center gap-2"><RotateCcw size={16} className="text-link" aria-hidden="true" /><dt className="text-muted">Attempts</dt><dd className="m-0 ml-auto font-semibold">{item.attempts_used} of {item.attempt_limit}</dd></div>
            <div className="grid gap-0.5"><dt className="inline-flex items-center gap-2 text-muted"><CalendarClock size={16} className="text-link" aria-hidden="true" />Opens</dt><dd className="m-0 font-medium">{item.opens_at ? formatDateTime(item.opens_at) : 'Open now'}</dd></div>
            <div className="grid gap-0.5"><dt className="inline-flex items-center gap-2 text-muted"><CalendarClock size={16} className="text-link" aria-hidden="true" />Closes</dt><dd className="m-0 font-medium">{item.closes_at ? formatDateTime(item.closes_at) : 'No closing time'}</dd></div>
          </dl>
        </Card>
      </div>
    </>}
  </PortalShell>;
}
