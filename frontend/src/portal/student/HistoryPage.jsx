import { History } from 'lucide-react';
import { formatDateTime } from '../../site/format';
import { Badge, Button, EmptyState, ErrorState, Skeleton } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { useStudentAssessmentsV1 } from './useStudentAssessmentsV1';

/** Assessments the student has attempted, newest first. Always reachable from the sidebar. */
export default function HistoryPage() {
  const { items, loading, error, retry } = useStudentAssessmentsV1();
  const attempted = items.filter((item) => item.attempts_used > 0 || item.latest_attempt_id);
  return <PortalShell section="History">
    <PortalHeading eyebrow="History" title="Attempt history" description="Assessments you have attempted. Marks appear only after results are released." />
    {loading && <div className="grid gap-3">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-20" />)}</div>}
    {error && <ErrorState title="History could not be loaded" error={error} onRetry={retry} />}
    {!loading && !error && !attempted.length && <EmptyState icon={History} title="No attempts yet">Assessments you take will be listed here.</EmptyState>}
    {attempted.length > 0 && <ul className="m-0 grid list-none gap-3 p-0">
      {attempted.map((item) => <li key={item.id} className="ui-card flex min-w-0 flex-wrap items-center justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="m-0 font-semibold [overflow-wrap:anywhere]">{item.title}</p>
          <p className="m-0 text-xs text-muted">{item.attempts_used} of {item.attempt_limit} attempt{item.attempt_limit === 1 ? '' : 's'} used{item.closes_at ? ` · Closes ${formatDateTime(item.closes_at)}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {item.active_attempt_id ? <Badge tone="warning">In progress</Badge> : <Badge tone="success">Submitted</Badge>}
          {item.active_attempt_id && <Button size="sm" variant="primary" to={`/student/attempts/${encodeURIComponent(item.active_attempt_id)}`}>Resume</Button>}
          {!item.active_attempt_id && item.latest_attempt_id && <Button size="sm" to={`/student/attempts/${encodeURIComponent(item.latest_attempt_id)}/result`}>Result</Button>}
          <Button size="sm" variant="ghost" to={`/student/assessments/${encodeURIComponent(item.id)}`}>All attempts</Button>
        </div>
      </li>)}
    </ul>}
  </PortalShell>;
}
