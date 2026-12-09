import { useResource } from '../../../lib/useResource';
import { formatDateTime } from '../../../site/format';
import { REPORT_KINDS, REPORT_STATUS } from '../../../site/news/report-format';
import { Card, DataTable, ErrorState, Skeleton } from '../../../ui';

const percent = (value) => (value === null || value === undefined ? '—' : `${(value * 100).toFixed(1)} %`);
const when = (value, fallback = 'Never') => (value ? formatDateTime(value) : fallback);

function Metric({ label, value }) {
  return <div className="ui-card grid gap-1 p-4"><span className="text-sm text-muted">{label}</span><strong className="font-display text-2xl text-ink">{value}</strong></div>;
}

/** The Analytics tab of Admin > News: every figure is read from the database when the tab opens. */
export default function NewsAnalytics() {
  const analytics = useResource('/admin/content/news/analytics');
  if (analytics.loading) return <Skeleton className="h-64" />;
  if (analytics.error) return <ErrorState title="Analytics could not be loaded" error={analytics.error} onRetry={analytics.retry} />;
  const data = analytics.data;
  const articles = data.articles;
  const collection = data.collection;
  const reports = data.reports;
  const maxCategory = Math.max(1, ...data.categories.map((item) => item.count));
  return <div className="grid gap-6">
    <p className="m-0 text-sm text-subtle">Figures as of {formatDateTime(data.generated_at)}; collection figures cover the last {data.window_days} days.</p>
    <section aria-label="Articles" className="grid gap-3">
      <h2 className="m-0 text-lg">Articles</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="All articles" value={articles.total} />
        <Metric label="Published" value={articles.published} />
        <Metric label="Waiting for review" value={articles.pending} />
        <Metric label="Rejected" value={articles.rejected} />
        <Metric label="Archived" value={articles.archived} />
        <Metric label="Unpublished" value={articles.unpublished} />
        <Metric label="Found by news discovery" value={articles.found_by_discovery} />
        <Metric label="Added manually" value={articles.added_manually} />
      </div>
    </section>
    <section aria-label="Collection" className="grid gap-3">
      <h2 className="m-0 text-lg">Collection</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label={`Runs (${data.window_days} days)`} value={collection.runs} />
        <Metric label="New articles" value={collection.inserted} />
        <Metric label="Duplicates prevented" value={`${data.duplicates_prevented.window} (all time ${data.duplicates_prevented.all_time})`} />
        <Metric label="Source failure rate" value={percent(collection.failure_rate)} />
      </div>
      <p className="m-0 text-sm text-muted">Last successful collection: {when(collection.last_success_at)} · Sources: {data.sources.enabled} enabled, {data.sources.disabled} disabled ({data.sources.reviewed_available} reviewed available, {data.sources.custom} added by administrators).</p>
      {collection.history.length > 0 && <DataTable caption="Collection by day (India time)" pageSize={20} rows={collection.history.map((row) => ({ ...row, id: row.day }))} columns={[
        { key: 'day', header: 'Day', sortable: false, render: (row) => row.day },
        { key: 'runs', header: 'Runs', sortable: false, render: (row) => row.runs },
        { key: 'inserted', header: 'New', sortable: false, render: (row) => row.inserted },
        { key: 'duplicates', header: 'Duplicates', sortable: false, render: (row) => row.duplicates },
        { key: 'failures', header: 'Source failures', sortable: false, render: (row) => row.failures },
      ]} />}
      {data.sources.failure_rates.length > 0 && <DataTable caption="Sources with failures" pageSize={10} rows={data.sources.failure_rates.map((row) => ({ ...row, id: row.source_id }))} columns={[
        { key: 'name', header: 'Source', sortable: false, render: (row) => row.name },
        { key: 'fetches', header: 'Fetches', sortable: false, render: (row) => row.fetches },
        { key: 'failures', header: 'Failures', sortable: false, render: (row) => row.failures },
        { key: 'rate', header: 'Failure rate', sortable: false, render: (row) => percent(row.failure_rate) },
      ]} />}
    </section>
    <section aria-label="Category distribution" className="grid gap-3">
      <h2 className="m-0 text-lg">Published articles by category</h2>
      {data.categories.length === 0 ? <p className="m-0 text-sm text-muted">No published articles yet.</p>
        : <ul className="m-0 grid list-none gap-2 p-0">{data.categories.map((item) => <li key={item.key} className="grid grid-cols-[12rem_minmax(0,1fr)_3rem] items-center gap-3 text-sm">
          <span className="truncate">{item.label}</span>
          <span className="h-2 rounded-full bg-surface-2" aria-hidden="true"><span className="block h-2 rounded-full bg-[var(--violet,#7c3aed)]" style={{ width: `${(item.count / maxCategory) * 100}%` }} /></span>
          <span className="text-right font-semibold">{item.count}</span>
        </li>)}</ul>}
    </section>
    <section aria-label="Reports" className="grid gap-3">
      <h2 className="m-0 text-lg">Reports</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Object.entries(REPORT_STATUS).map(([key, item]) => <Metric key={key} label={item.label} value={reports.by_status[key] || 0} />)}
      </div>
      <p className="m-0 text-sm text-muted">Published: {Object.keys(REPORT_KINDS).map((kind) => `${REPORT_KINDS[kind]} ${reports.published_by_kind[kind] || 0}`).join(' · ')}.</p>
      <p className="m-0 text-sm text-muted">Generation runs ({data.window_days} days): {Object.entries(reports.runs).map(([key, value]) => `${key} ${value}`).join(' · ') || 'none'} · last successful generation {when(reports.last_generation_at)} · last publication {when(reports.last_publication_at)}.</p>
    </section>
    <Card className="grid gap-2 p-4 text-sm">
      <h2 className="m-0 text-base">Scheduler</h2>
      <p className="m-0">{data.scheduler.leader ? 'The worker holds the scheduler lock.' : 'No worker holds the scheduler lock: nothing runs automatically.'} State: {data.scheduler.state}.</p>
      <p className="m-0 text-muted">Next full research {when(data.scheduler.next_daily_at, 'not scheduled')} · next 30-minute check {when(data.scheduler.next_incremental_at, 'when the worker runs')} · report job last ran {when(data.scheduler.report_job?.started_at)}{data.scheduler.report_job ? ` (${data.scheduler.report_job.status})` : ''}.</p>
      <ul className="m-0 grid list-none gap-1 p-0 text-muted">{reports.schedules.map((item) => <li key={item.kind}>{REPORT_KINDS[item.kind]}: {item.enabled ? `next ${when(item.next_run_at)}` : 'off'}</li>)}</ul>
    </Card>
  </div>;
}
