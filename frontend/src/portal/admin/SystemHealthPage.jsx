import { Activity, CheckCircle2, CircleAlert, RefreshCw } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Skeleton } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { formatBytes } from './api';

const CHECK_LABEL = { database: 'Database', migrations: 'Migrations', storage: 'File storage', jobs: 'Background jobs', email: 'Email queue' };

function Status({ ok, label }) {
  return <Badge tone={ok ? 'success' : 'warning'} icon={ok ? CheckCircle2 : CircleAlert}>{label}</Badge>;
}

function Probe({ title, resource, okWhen }) {
  const { data, error, loading } = resource;
  return <Card className="grid gap-1 p-4">
    <h3 className="m-0 text-sm text-muted">{title}</h3>
    {loading && <Skeleton className="h-6 w-24" />}
    {error && <Badge tone="danger" icon={CircleAlert}>{error.status === 503 ? 'Not ready' : 'Unreachable'}</Badge>}
    {data && <Status ok={okWhen(data)} label={data.status || 'ok'} />}
  </Card>;
}

function Stat({ label, children }) {
  return <div><dt className="text-xs text-subtle">{label}</dt><dd className="m-0 font-medium [overflow-wrap:anywhere]">{children}</dd></div>;
}

export default function SystemHealthPage() {
  const health = useResource('/admin/system/health', { revalidate: 30000 });
  const live = useResource('/health/live', { revalidate: 30000 });
  const ready = useResource('/health/ready', { revalidate: 30000 });
  const report = health.data;
  const jobColumns = [
    { key: 'job_key', header: 'Job', render: (item) => <code>{item.job_key}</code> },
    { key: 'last_status', header: 'Last result', render: (item) => <Badge tone={item.last_status === 'failed' ? 'danger' : item.last_status === 'succeeded' ? 'success' : 'warning'}>{item.last_status || 'unknown'}</Badge> },
    { key: 'last_started_at', header: 'Last run', render: (item) => formatDateTime(item.last_started_at) || '—' },
    { key: 'last_success_at', header: 'Last success', render: (item) => formatDateTime(item.last_success_at) || '—' },
    { key: 'failures_24h', header: 'Failures (24 h)' },
    { key: 'last_error', header: 'Last error', sortable: false, render: (item) => item.last_error || '—' },
  ];
  const refresh = () => { health.retry(); live.retry(); ready.retry(); };

  return <PortalShell section="System Health">
    <PortalHeading eyebrow="System" title="System health" description="Live status of the API, database, storage, jobs and email queue. This page refreshes every 30 seconds."
      actions={<Button icon={RefreshCw} onClick={refresh}>Refresh</Button>} />
    <div className="grid gap-6">
      <section aria-label="Service probes" className="grid gap-3 sm:grid-cols-2">
        <Probe title="Liveness" resource={live} okWhen={(data) => data.status === 'ok'} />
        <Probe title="Readiness" resource={ready} okWhen={(data) => data.status === 'ready'} />
      </section>
      {health.loading && <div className="grid gap-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>}
      {health.error && <ErrorState title="The health report could not be loaded" error={health.error} onRetry={health.retry} />}
      {report && <>
        <Card as="section" aria-label="Overall status" className="grid gap-4 p-5">
          <div className="flex flex-wrap items-center gap-2"><h2 className="m-0 inline-flex items-center gap-2 text-xl"><Activity size={20} aria-hidden="true" className="text-link" />Overall</h2><Status ok={report.status === 'ok'} label={report.status === 'ok' ? 'All systems normal' : 'Degraded'} /></div>
          <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2 lg:grid-cols-5" aria-label="Checks">
            {Object.entries(report.checks || {}).map(([key, value]) => <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 p-3 text-sm"><span>{CHECK_LABEL[key] || key}</span><Status ok={value === 'ok'} label={value} /></li>)}
          </ul>
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card as="section" aria-label="Application and database" className="grid gap-3 p-5">
            <h2 className="m-0 text-lg">Application and database</h2>
            <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <Stat label="Version">{report.app?.version}</Stat>
              <Stat label="Environment">{report.app?.environment}</Stat>
              <Stat label="Python">{report.app?.python}</Stat>
              <Stat label="Database server">{report.database?.server_version}</Stat>
              <Stat label="Database latency">{report.database?.latency_ms} ms</Stat>
              <Stat label="Database size">{formatBytes(report.database?.size_bytes)}</Stat>
              <Stat label="Migration">{report.migrations?.alembic_version || '—'}</Stat>
              <Stat label="Up to date">{report.migrations?.up_to_date ? 'Yes' : 'No'}</Stat>
            </dl>
          </Card>
          <Card as="section" aria-label="Storage and backups" className="grid gap-3 p-5">
            <h2 className="m-0 text-lg">Storage and backups</h2>
            <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <Stat label="Stored files">{report.storage?.file_count ?? '—'}</Stat>
              <Stat label="Stored size">{formatBytes(report.storage?.size_bytes)}</Stat>
              <Stat label="Disk used">{report.storage?.filesystem_used_percent != null ? `${report.storage.filesystem_used_percent}%` : '—'}</Stat>
              <Stat label="Disk free">{formatBytes(report.storage?.filesystem_free_bytes)}</Stat>
              <Stat label="Backups">{report.backups?.file_count ?? 0} files, {formatBytes(report.backups?.size_bytes)}</Stat>
              <Stat label="Latest backup">{report.backups?.latest?.created_at ? formatDateTime(report.backups.latest.created_at) : 'None yet'}</Stat>
            </dl>
          </Card>
        </div>
        <Card as="section" aria-label="Email queue" className="grid gap-3 p-5">
          <h2 className="m-0 text-lg">Email queue</h2>
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4 lg:grid-cols-7">
            <Stat label="Transport">{report.email?.transport}</Stat>
            {['queued', 'sending', 'sent', 'failed', 'held', 'cancelled'].map((key) => <Stat key={key} label={key[0].toUpperCase() + key.slice(1)}>{report.email?.[key] ?? 0}</Stat>)}
          </dl>
        </Card>
        <section aria-labelledby="jobs-title" className="grid gap-2">
          <h2 id="jobs-title" className="m-0 text-lg">Background jobs</h2>
          <DataTable caption="Background jobs" columns={jobColumns} rows={(report.jobs || []).map((job) => ({ ...job, id: job.job_key }))} pageSize={20} emptyTitle="No job runs recorded yet" />
        </section>
      </>}
    </div>
  </PortalShell>;
}
