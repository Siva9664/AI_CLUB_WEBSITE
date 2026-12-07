import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BarChart3, ClipboardCheck, Download } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Skeleton, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { DIFFICULTY_TONE, downloadFile, errorText, query, TYPE_LABELS } from './api';

const pct = (value) => (value === null || value === undefined ? '—' : `${Number(value).toFixed(1)}%`);

function Chooser() {
  const { data, error, loading, retry } = useResource(`/admin/assessments${query({ page_size: 100 })}`);
  const items = (data?.items || []).filter((item) => item.status !== 'draft' && item.engine === 'v2');
  return <>
    <PortalHeading eyebrow="Academics" title="Analytics and reports" description="Participation, scores and question performance for each assessment, with downloadable result reports." />
    {loading && <Skeleton className="h-32" />}
    {error && <ErrorState title="Assessments could not be loaded" error={error} onRetry={retry} />}
    {data && items.length === 0 && <EmptyState icon={BarChart3} title="No analytics yet">Analytics appear once an assessment is published.</EmptyState>}
    {items.length > 0 && <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">{items.map((item) => <li key={item.id}><Card interactive className="grid h-full gap-2 p-5">
      <Badge tone={item.lifecycle === 'open' ? 'success' : 'neutral'}>{item.lifecycle}</Badge>
      <h2 className="m-0 text-lg [overflow-wrap:anywhere]">{item.config.title}</h2>
      <p className="m-0 text-sm text-muted">{formatDateTime(item.config.opens_at)}</p>
      <div className="mt-auto pt-2"><Button to={`/admin/analytics/${encodeURIComponent(item.id)}`} variant="primary" icon={BarChart3}>Open analytics</Button></div>
    </Card></li>)}</ul>}
  </>;
}

function Stat({ label, value }) {
  return <Card className="p-4"><p className="m-0 text-xs font-semibold uppercase tracking-wider text-subtle">{label}</p><p className="m-0 mt-1 text-2xl font-bold">{value ?? '—'}</p></Card>;
}

function Bar({ value, label }) {
  const width = Math.max(0, Math.min(100, Number(value) || 0));
  return <div className="flex items-center gap-2" role="img" aria-label={`${label}: ${pct(value)}`}>
    <div className="h-2.5 w-28 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-[var(--cyan)]" style={{ width: `${width}%` }} /></div>
    <span className="text-sm tabular-nums">{pct(value)}</span>
  </div>;
}

export function AnalyticsDetail({ assessmentId }) {
  const toast = useToast();
  const { session } = useAuth();
  const canExport = allowed(session, P.REPORTS);
  const { data, error, loading, retry } = useResource(`/admin/assessments/${encodeURIComponent(assessmentId)}/analytics`);
  const summary = data?.summary;
  const download = (format) => downloadFile(`/admin/assessments/${encodeURIComponent(assessmentId)}/results/export?format=${format}`, `results.${format}`).catch((cause) => toast({ title: 'Download failed', description: errorText(cause), tone: 'danger' }));
  const questionRows = (data?.per_question || []).map((item) => ({ ...item, id: item.bank_question_id }));
  const questionColumns = [
    { key: 'prompt', header: 'Question', render: (row) => <span className="[overflow-wrap:anywhere]">{row.prompt}</span> },
    { key: 'type', header: 'Type', render: (row) => TYPE_LABELS[row.type] || row.type },
    { key: 'difficulty', header: 'Difficulty', render: (row) => <Badge tone={DIFFICULTY_TONE[row.difficulty]}>{row.difficulty}</Badge> },
    { key: 'served', header: 'Served' },
    { key: 'answered', header: 'Answered' },
    { key: 'correct_rate', header: 'Correct', sortValue: (row) => row.correct_rate ?? -1, render: (row) => <Bar value={row.correct_rate} label={`Correct rate for ${row.prompt.slice(0, 40)}`} /> },
    { key: 'average_marks', header: 'Avg. marks', render: (row) => (row.average_marks === null ? '—' : `${row.average_marks} / ${row.marks}`) },
  ];
  return <>
    <PortalHeading eyebrow="Analytics" title={data?.assessment?.title || 'Assessment analytics'} description={data ? `Maximum marks ${data.assessment.max_marks ?? '—'}` : undefined}
      actions={<><Button to="/admin/analytics" icon={ArrowLeft}>All assessments</Button><Button to={`/admin/assessment-review/${encodeURIComponent(assessmentId)}`} icon={ClipboardCheck}>Review attempts</Button></>} />
    {loading && <div className="grid gap-4"><Skeleton className="h-24" /><Skeleton className="h-48" /></div>}
    {error && <ErrorState title="Analytics could not be loaded" error={error} onRetry={retry} />}
    {data && <div className="grid gap-8">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6" role="group" aria-label="Summary">
        <Stat label="Eligible" value={summary.eligible_students} />
        <Stat label="Attempts" value={summary.attempts} />
        <Stat label="Submitted" value={summary.submitted} />
        <Stat label="Evaluated" value={summary.evaluated} />
        <Stat label="Awaiting grading" value={summary.pending_evaluation} />
        <Stat label="In progress" value={summary.in_progress} />
        <Stat label="Average" value={summary.average} />
        <Stat label="Average %" value={summary.average_percentage === null ? null : `${summary.average_percentage}%`} />
        <Stat label="Highest" value={summary.highest} />
        <Stat label="Lowest" value={summary.lowest} />
        <Stat label="Passed" value={summary.pass_count} />
        <Stat label="Failed" value={summary.fail_count} />
      </div>
      {canExport && <section aria-labelledby="reports-title" className="grid gap-2">
        <h2 id="reports-title" className="m-0 text-lg">Download results</h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Download results report">
          {['csv', 'xlsx', 'pdf'].map((format) => <Button key={format} icon={Download} onClick={() => download(format)}>{format.toUpperCase()}</Button>)}
        </div>
        <p className="m-0 text-xs text-subtle">One row per attempt: student, marks, percentage, result and integrity events.</p>
      </section>}
      <section aria-labelledby="difficulty-title" className="grid gap-2">
        <h2 id="difficulty-title" className="m-0 text-lg">By difficulty</h2>
        {data.per_difficulty.length === 0 ? <p className="m-0 text-sm text-muted">No submitted attempts yet.</p> : <div className="ui-table-scroll" role="region" aria-label="Performance by difficulty" tabIndex={0}><table className="ui-table text-sm"><caption className="sr-only">Performance by difficulty</caption>
          <thead><tr><th scope="col">Difficulty</th><th scope="col">Served</th><th scope="col">Answered</th><th scope="col">Correct</th><th scope="col">Correct rate</th><th scope="col">Marks</th></tr></thead>
          <tbody>{data.per_difficulty.map((row) => <tr key={row.difficulty}><th scope="row"><Badge tone={DIFFICULTY_TONE[row.difficulty]}>{row.difficulty}</Badge></th><td>{row.served}</td><td>{row.answered}</td><td>{row.correct}</td><td><Bar value={row.correct_rate} label={`Correct rate for ${row.difficulty}`} /></td><td>{row.marks_obtained} / {row.marks_max}</td></tr>)}</tbody></table></div>}
      </section>
      <section aria-labelledby="questions-title" className="grid gap-2">
        <h2 id="questions-title" className="m-0 text-lg">Question performance</h2>
        <DataTable caption="Question performance" columns={questionColumns} rows={questionRows} rowKey="id" pageSize={15} emptyTitle="No submitted attempts yet" emptyText="Question statistics appear after students submit." />
      </section>
      <p className="m-0 text-xs text-subtle">Need the individual answers? <Link to={`/admin/assessment-review/${encodeURIComponent(assessmentId)}`}>Review attempts</Link>.</p>
    </div>}
  </>;
}

export default function AnalyticsPage() {
  const { assessmentId } = useParams();
  return <PortalShell section="Analytics/Reports">{assessmentId ? <AnalyticsDetail key={assessmentId} assessmentId={assessmentId} /> : <Chooser />}</PortalShell>;
}
