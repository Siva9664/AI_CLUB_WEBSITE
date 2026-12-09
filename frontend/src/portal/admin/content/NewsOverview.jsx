import { AlertTriangle, Archive, CheckCircle2, Clock, Newspaper, XCircle } from 'lucide-react';
import { formatDateTime } from '../../../site/format';
import { Badge, Card, ErrorState, Skeleton } from '../../../ui';

const SCHEDULER = {
  running: { tone: 'success', label: 'Scheduler running', help: 'The background worker holds the scheduler lock and runs the news jobs on time.' },
  late: { tone: 'warning', label: 'Scheduler late', help: 'The worker holds the lock, but the every-30-minute run is overdue. Check the worker log.' },
  stopped: { tone: 'danger', label: 'Scheduler stopped', help: 'No background worker holds the scheduler lock, so no automatic research runs. Start the ai-club-worker service.' },
};

function Tile({ label, value, icon: Icon, tone }) {
  return <li className="min-w-0"><div className="ui-card stat-tile">
    <span className={`stat-tile__icon stat-tile__icon--${tone}`} aria-hidden="true"><Icon size={20} /></span>
    <span className="min-w-0"><span className="block text-sm text-muted">{label}</span><strong className="block font-display text-3xl leading-tight text-ink">{value}</strong></span>
  </div></li>;
}

const when = (value, fallback = 'Never') => (value ? formatDateTime(value) : fallback);

/** Counts, research times, scheduler health and failing sources (GET /admin/content/news/overview). */
export default function NewsOverview({ overview }) {
  if (overview.loading && !overview.data) return <Skeleton className="h-28" />;
  if (overview.error) return <ErrorState title="The news overview could not be loaded" error={overview.error} onRetry={overview.retry} />;
  const data = overview.data || {};
  const counts = data.counts || {};
  const scheduler = data.scheduler || {};
  const state = SCHEDULER[scheduler.state] || SCHEDULER.stopped;
  const failing = data.sources?.failing || [];
  return <section aria-label="News overview" className="mb-4 grid gap-3">
    <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 lg:grid-cols-4">
      <Tile label="Published" value={counts.published ?? 0} icon={Newspaper} tone="success" />
      <Tile label="Waiting for review" value={counts.pending ?? 0} icon={Clock} tone={counts.pending ? 'warning' : 'cyan'} />
      <Tile label="Rejected" value={counts.rejected ?? 0} icon={XCircle} tone="danger" />
      <Tile label="Archived" value={counts.archived ?? 0} icon={Archive} tone="violet" />
    </ul>
    <Card className="grid gap-3 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={state.tone}>{state.label}</Badge>
        <span className="text-muted">{state.help}</span>
      </div>
      <dl className="m-0 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-subtle">Last successful research</dt><dd className="m-0 font-medium">{when(data.last_successful_research_at)}</dd></div>
        <div><dt className="text-subtle">Next full research (06:00 India time)</dt><dd className="m-0 font-medium">{when(scheduler.next_daily_at, 'Not scheduled')}</dd></div>
        <div><dt className="text-subtle">Next 30-minute check</dt><dd className="m-0 font-medium">{when(scheduler.next_incremental_at, 'When the worker runs')}</dd></div>
        <div><dt className="text-subtle">Sources enabled</dt><dd className="m-0 font-medium">{data.sources?.enabled ?? 0} of {data.sources?.available ?? 0} reviewed</dd></div>
      </dl>
      {failing.length > 0 ? <div role="status" className="grid gap-1">
        <p className="m-0 flex items-center gap-1 font-semibold text-[var(--danger,#b42318)]"><AlertTriangle size={16} aria-hidden="true" />{failing.length === 1 ? '1 source is failing' : `${failing.length} sources are failing`}</p>
        <ul className="m-0 grid list-none gap-1 p-0">
          {failing.map((source) => <li key={source.id} className="[overflow-wrap:anywhere]">
            <strong>{source.name}</strong>: {source.last_error || 'Failed'} ({source.consecutive_failures} in a row, last at {when(source.last_failure_at)}{source.last_success_at ? `; last success ${formatDateTime(source.last_success_at)}` : ''})
          </li>)}
        </ul>
      </div> : data.sources?.enabled ? <p className="m-0 flex items-center gap-1 text-muted"><CheckCircle2 size={16} aria-hidden="true" />No source is failing.</p>
        : <p className="m-0 text-muted">No source is enabled yet. Enable reviewed sources on the Sources tab; nothing is collected until you do.</p>}
    </Card>
  </section>;
}
