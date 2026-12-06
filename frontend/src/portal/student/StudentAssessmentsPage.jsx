import { CalendarClock, ClipboardList, Clock3, FileQuestion, History, Play, RotateCcw } from 'lucide-react';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { assessmentStatus } from './assessment-state';
import { useStudentAssessmentsV1 } from './useStudentAssessmentsV1';

export function AssessmentCard({ item }) {
  const status = assessmentStatus(item);
  return <Card as="article" className="flex flex-col gap-4 p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Badge tone={status.tone}>{status.label}</Badge>
      {item.category && <span className="text-xs font-semibold uppercase tracking-wider text-subtle">{item.category}</span>}
    </div>
    <div className="min-w-0">
      <h3 className="m-0 text-lg [overflow-wrap:anywhere]">{item.title}</h3>
      {item.description && <p className="mb-0 mt-1 line-clamp-3 text-sm text-muted">{item.description}</p>}
    </div>
    <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      <div><dt className="text-xs text-subtle">Questions</dt><dd className="m-0 inline-flex items-center gap-1.5 font-semibold"><FileQuestion size={14} aria-hidden="true" />{item.question_count ?? '—'}</dd></div>
      <div><dt className="text-xs text-subtle">Duration</dt><dd className="m-0 inline-flex items-center gap-1.5 font-semibold"><Clock3 size={14} aria-hidden="true" />{item.duration_minutes} min</dd></div>
      <div><dt className="text-xs text-subtle">Opens</dt><dd className="m-0 font-medium">{item.opens_at ? formatDateTime(item.opens_at) : 'Now'}</dd></div>
      <div><dt className="text-xs text-subtle">Closes</dt><dd className="m-0 font-medium">{item.closes_at ? formatDateTime(item.closes_at) : 'No closing time'}</dd></div>
      <div><dt className="text-xs text-subtle">Attempts</dt><dd className="m-0 font-medium">{item.attempts_used} of {item.attempt_limit}</dd></div>
    </dl>
    <div className="mt-auto flex flex-wrap gap-2">
      {item.active_attempt_id && <Button to={`/student/attempts/${item.active_attempt_id}`} variant="primary" icon={RotateCcw}>Resume attempt</Button>}
      {!item.active_attempt_id && item.can_start && <Button to={`/student/assessments/${item.id}`} variant="primary" icon={Play}>Start assessment</Button>}
      {!item.active_attempt_id && !item.can_start && <Button to={`/student/assessments/${item.id}`} variant="outline">View details</Button>}
      {item.latest_attempt_id && item.latest_attempt_status === 'submitted' && <Button to={`/student/attempts/${item.latest_attempt_id}/result`} variant="ghost">Result</Button>}
    </div>
  </Card>;
}

export default function StudentAssessmentsPage() {
  const { items, loading, error, retry } = useStudentAssessmentsV1();
  const current = items.filter((item) => item.availability !== 'closed' || item.active_attempt_id);
  const closed = items.filter((item) => item.availability === 'closed' && !item.active_attempt_id);
  return <PortalShell section="Assessments">
    <PortalHeading eyebrow="Assessments" title="Your assessments" description="Assessments assigned to you. You need the access code from your examiner to start." actions={<Button to="/student/history" icon={History}>Attempt history</Button>} />
    {loading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-64" />)}</div>}
    {error && <ErrorState title="Assessments could not be loaded" error={error} onRetry={retry} />}
    {!loading && !error && !items.length && <EmptyState icon={ClipboardList} title="No assessments available yet">New assessments will appear here once they are published for you.</EmptyState>}
    {current.length > 0 && <section aria-labelledby="current-title" className="mb-10">
      <h2 id="current-title" className="mb-4 mt-0 inline-flex items-center gap-2 text-lg"><CalendarClock size={18} aria-hidden="true" className="text-link" />Open and upcoming</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{current.map((item) => <AssessmentCard key={item.id} item={item} />)}</div>
    </section>}
    {closed.length > 0 && <section aria-labelledby="closed-title">
      <h2 id="closed-title" className="mb-4 mt-0 text-lg">Closed</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{closed.map((item) => <AssessmentCard key={item.id} item={item} />)}</div>
    </section>}
  </PortalShell>;
}
