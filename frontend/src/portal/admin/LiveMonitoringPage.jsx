import { Link, useParams } from 'react-router-dom';
import { Activity, AlertTriangle, ClipboardList, KeyRound, MonitorPlay, RefreshCw } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Skeleton } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { groupCode, useAccessCode } from './access-code';
import { query } from './api';

const STATUS = {
  not_started: { label: 'Not started', tone: 'neutral' },
  in_progress: { label: 'In progress', tone: 'warning' },
  submitted: { label: 'Submitted', tone: 'success' },
  expired: { label: 'Time expired', tone: 'danger' },
};
const EVENT_LABEL = {
  tab_switch: 'Tab switch', fullscreen_exit: 'Left fullscreen', visibility_hidden: 'Tab hidden', visibility_visible: 'Tab visible',
  window_blur: 'Window blur', window_focus: 'Window focus', copy: 'Copy', paste: 'Paste', context_menu: 'Context menu',
  network_offline: 'Offline', network_online: 'Online',
};
const WATCHED = ['tab_switch', 'fullscreen_exit', 'visibility_hidden', 'window_blur', 'copy', 'paste'];

function minutes(seconds) {
  if (seconds === null || seconds === undefined) return '—';
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function CodePanel({ assessmentId }) {
  const { code, remaining, windowSeconds, error, loading } = useAccessCode(assessmentId);
  const percent = Math.max(0, Math.min(100, (remaining / (windowSeconds || 60)) * 100));
  return <Card role="region" className="grid gap-3 p-5" aria-labelledby="code-title">
    <h2 id="code-title" className="m-0 inline-flex items-center gap-2 text-base"><KeyRound size={18} aria-hidden="true" className="text-link" />Current access code</h2>
    {loading && <Skeleton className="h-16" />}
    {error && <p className="m-0 text-sm text-muted" role="alert">{error.status === 409 ? 'The access code is available only while the assessment is published.' : error.message}</p>}
    {code && <>
      <p className="m-0 select-all font-mono text-5xl font-bold tracking-[0.2em] [overflow-wrap:anywhere]" aria-label={`Access code ${code.split('').join(' ')}`}>{groupCode(code)}</p>
      <div className="grid gap-1">
        <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Time until the code changes" aria-valuemin={0} aria-valuemax={windowSeconds} aria-valuenow={remaining}>
          <div className="h-full rounded-full bg-[var(--cyan)]" style={{ width: `${percent}%`, transition: 'none' }} />
        </div>
        <p className="m-0 text-sm text-muted" role="timer">Changes in <strong>{remaining}</strong> seconds</p>
      </div>
      <p className="m-0 text-xs text-subtle">Students enter this code once to start. A new code does not affect attempts already in progress.</p>
    </>}
  </Card>;
}

function Stat({ label, value, tone }) {
  return <Card className="p-4"><p className="m-0 text-xs font-semibold uppercase tracking-wider text-subtle">{label}</p><p className={`m-0 mt-1 text-3xl font-bold ${tone || ''}`}>{value}</p></Card>;
}

function EventBadges({ row }) {
  const counts = row.event_counts || {};
  const flagged = WATCHED.filter((key) => counts[key] > 0);
  if (!row.event_total) return <span className="text-subtle">None</span>;
  return <div className="flex flex-wrap gap-1">
    {flagged.map((key) => <Badge key={key} tone="warning">{EVENT_LABEL[key]} × {counts[key]}</Badge>)}
    {flagged.length === 0 && <Badge>{row.event_total} logged</Badge>}
  </div>;
}

export function MonitorDetail({ assessmentId }) {
  const { data, error, loading, refreshing, retry } = useResource(`/admin/assessments/${encodeURIComponent(assessmentId)}/monitor`, { revalidate: 5000 });
  const summary = data?.summary;
  const rows = (data?.students || []).map((entry) => ({ ...entry, id: entry.student.id, name: entry.student.name, member_id: entry.student.member_id }));
  const columns = [
    { key: 'name', header: 'Student', render: (row) => <span><span className="font-semibold">{row.name}</span><span className="block text-xs text-subtle">{row.member_id}{row.student.register_number ? ` · ${row.student.register_number}` : ''}</span></span> },
    { key: 'status', header: 'Status', render: (row) => <Badge tone={STATUS[row.status]?.tone}>{STATUS[row.status]?.label || row.status}</Badge> },
    { key: 'answered', header: 'Answered', render: (row) => (row.attempt_id ? `${row.answered} / ${row.question_count}` : '—') },
    { key: 'last_autosave_at', header: 'Last autosave', render: (row) => (row.last_autosave_at ? formatDateTime(row.last_autosave_at) : '—') },
    { key: 'time_remaining_seconds', header: 'Time left', render: (row) => (row.status === 'in_progress' ? minutes(row.time_remaining_seconds) : '—') },
    { key: 'event_total', header: 'Events', render: (row) => <EventBadges row={row} /> },
    { key: 'review', header: 'Attempt', sortable: false, render: (row) => (row.attempt_id ? <Link className="font-semibold" to={`/admin/assessment-review/attempt/${encodeURIComponent(row.attempt_id)}`}>Open<span className="sr-only"> attempt of {row.name}</span></Link> : '—') },
  ];
  return <div className="grid gap-6">
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <CodePanel assessmentId={assessmentId} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5" aria-label="Attempt counts" role="group">
        {loading && [0, 1, 2, 3, 4].map((key) => <Skeleton key={key} className="h-24" />)}
        {summary && <>
          <Stat label="Eligible" value={summary.eligible} />
          <Stat label="Not started" value={summary.not_started} />
          <Stat label="In progress" value={summary.in_progress} />
          <Stat label="Submitted" value={summary.submitted} />
          <Stat label="Time expired" value={summary.expired} />
        </>}
      </div>
    </div>
    {error && <ErrorState title="Monitoring data could not be loaded" error={error} onRetry={retry} />}
    {data && <section aria-labelledby="attempts-title" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="attempts-title" className="m-0 inline-flex items-center gap-2 text-lg"><Activity size={18} aria-hidden="true" className="text-link" />Attempts</h2>
        <p className="m-0 flex items-center gap-2 text-xs text-subtle" aria-live="polite"><RefreshCw size={13} aria-hidden="true" className={refreshing ? 'animate-spin' : ''} />Updates every 5 seconds · {formatDateTime(data.server_now)}</p>
      </div>
      <p className="m-0 flex items-start gap-2 text-sm text-muted"><AlertTriangle size={16} aria-hidden="true" className="mt-0.5 flex-none" />Tab switches and fullscreen exits are logged for review. They never submit an attempt automatically.</p>
      <DataTable caption="Attempts" columns={columns} rows={rows} pageSize={25} emptyTitle="No eligible students" emptyText="Students appear here once the assessment is published." />
    </section>}
  </div>;
}

function AssessmentChooser() {
  const { data, error, loading, retry } = useResource(`/admin/assessments${query({ status: 'published', page_size: 100 })}`);
  const items = data?.items || [];
  return <>
    <PortalHeading eyebrow="Academics" title="Live monitoring" description="Choose a published assessment to see the access code and watch attempts as they happen." />
    {loading && <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"><Skeleton className="h-28" /><Skeleton className="h-28" /></div>}
    {error && <ErrorState title="Assessments could not be loaded" error={error} onRetry={retry} />}
    {data && items.length === 0 && <EmptyState icon={ClipboardList} title="No published assessments" action={<Button to="/admin/assessments" variant="primary">Go to assessments</Button>}>Publish an assessment to monitor it here.</EmptyState>}
    {items.length > 0 && <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => <li key={item.id}><Card interactive className="grid h-full gap-2 p-5">
        <div className="flex items-center justify-between gap-2"><Badge tone={item.lifecycle === 'open' ? 'success' : 'violet'}>{item.lifecycle === 'open' ? 'Open now' : 'Scheduled'}</Badge></div>
        <h2 className="m-0 text-lg [overflow-wrap:anywhere]">{item.config.title}</h2>
        <p className="m-0 text-sm text-muted">{formatDateTime(item.config.opens_at)} to {formatDateTime(item.config.closes_at)}</p>
        <div className="mt-auto pt-2"><Button to={`/admin/live-monitoring/${encodeURIComponent(item.id)}`} variant="primary" icon={MonitorPlay}>Monitor</Button></div>
      </Card></li>)}
    </ul>}
  </>;
}

export default function LiveMonitoringPage() {
  const { assessmentId } = useParams();
  const assessment = useResource(assessmentId ? `/admin/assessments/${encodeURIComponent(assessmentId)}` : null);
  return <PortalShell section="Live Monitoring">
    {!assessmentId ? <AssessmentChooser /> : <>
      <PortalHeading eyebrow="Live monitoring" title={assessment.data?.config?.title || 'Assessment'} description={assessment.data ? `${formatDateTime(assessment.data.config.opens_at)} to ${formatDateTime(assessment.data.config.closes_at)}` : undefined}
        actions={<Button to="/admin/live-monitoring">All assessments</Button>} />
      {assessment.error && <ErrorState title="Assessment could not be loaded" error={assessment.error} onRetry={assessment.retry} />}
      <MonitorDetail assessmentId={assessmentId} />
    </>}
  </PortalShell>;
}
