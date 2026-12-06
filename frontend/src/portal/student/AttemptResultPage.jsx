import { useLocation, useParams } from 'react-router-dom';
import { Award, CheckCircle2, Hourglass } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Button, Card, ErrorState, Skeleton } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { marksText } from './assessment-state';
import { SUBMISSION_REASON } from './exam/exam-model';

/** Students see only "obtained / max", and only once marks are visible and released. */
export default function AttemptResultPage() {
  const { attemptId } = useParams();
  const location = useLocation();
  const base = `/student/attempts/${encodeURIComponent(attemptId)}`;
  const attempt = useResource(base);
  const result = useResource(`${base}/result`);
  const marks = marksText(result.data);
  const view = attempt.data;
  return <PortalShell section="History">
    {location.state?.submitted && <p role="status" className="mb-4 mt-0 inline-flex items-center gap-2 rounded-xl bg-[var(--success-soft)] px-4 py-2 text-sm font-semibold text-success"><CheckCircle2 size={16} aria-hidden="true" />Your attempt was submitted.</p>}
    <PortalHeading eyebrow="Result" title={view?.assessment?.title || 'Assessment result'} actions={<Button to="/student/history">Attempt history</Button>} />
    {(attempt.loading || result.loading) && <Skeleton className="h-40" />}
    {attempt.error && <ErrorState title="This attempt could not be loaded" error={attempt.error} onRetry={attempt.retry} />}
    {!attempt.loading && !attempt.error && <Card className="grid max-w-2xl gap-5 p-6">
      {view?.attempt && <dl className="m-0 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-subtle">Attempt</dt><dd className="m-0 font-semibold">{view.attempt.attempt_number}</dd></div>
        <div><dt className="text-xs text-subtle">Submitted</dt><dd className="m-0 font-semibold">{view.attempt.submitted_at ? formatDateTime(view.attempt.submitted_at) : 'Not submitted yet'}</dd></div>
        {view.attempt.submission_reason && <div className="sm:col-span-2"><dt className="text-xs text-subtle">How it was submitted</dt><dd className="m-0">{SUBMISSION_REASON[view.attempt.submission_reason] || view.attempt.submission_reason}</dd></div>}
      </dl>}
      {result.error && <ErrorState title="The result could not be loaded" error={result.error} onRetry={result.retry} />}
      {!result.loading && !result.error && (marks
        ? <div className="flex items-center gap-4 rounded-2xl bg-surface-2 p-5">
          <Award size={32} className="flex-none text-link" aria-hidden="true" />
          <div><p className="m-0 text-xs font-semibold uppercase tracking-wider text-subtle">Marks</p><p className="m-0 text-3xl font-bold tabular-nums">{marks}</p></div>
        </div>
        : <div className="flex items-start gap-4 rounded-2xl bg-surface-2 p-5">
          <Hourglass size={28} className="flex-none text-muted" aria-hidden="true" />
          <div><p className="m-0 font-semibold">Results are not available yet</p><p className="m-0 mt-1 text-sm text-muted">Marks appear here once the examiners have evaluated the assessment and released the results.</p></div>
        </div>)}
      {view?.attempt?.status === 'in_progress' && <Button to={base} variant="primary">Resume attempt</Button>}
    </Card>}
  </PortalShell>;
}
