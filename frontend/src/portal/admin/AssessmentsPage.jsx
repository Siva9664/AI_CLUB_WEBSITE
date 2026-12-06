import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Archive, BarChart3, ClipboardCheck, ClipboardList, MonitorPlay, Pencil, Plus, RotateCw, Trash2, Undo2, XCircle } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { v1 } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, DataTable, EmptyState, ErrorState, Modal, Pagination, SearchInput, Select, Skeleton, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { errorText, query } from './api';

const LIFECYCLE = {
  draft: { label: 'Draft', tone: 'neutral' }, scheduled: { label: 'Scheduled', tone: 'violet' }, open: { label: 'Open', tone: 'success' },
  closed: { label: 'Closed', tone: 'warning' }, archived: { label: 'Archived', tone: 'neutral' }, unpublished: { label: 'Unpublished', tone: 'neutral' }, cancelled: { label: 'Cancelled', tone: 'neutral' },
};
const FILTERS = [{ value: '', label: 'Any status' }, { value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }, { value: 'closed', label: 'Closed' }, { value: 'archived', label: 'Archived' }];
const COPY = {
  'conduct-again': { title: 'Conduct this assessment again?', text: 'A new independent draft will use the same title and question settings. Select the new students and set a new schedule before publishing. Previous answers, marks and results are preserved.', button: 'Create new session' },
  unpublish: { title: 'Unpublish this assessment?', text: 'It returns to draft so you can edit it. This is possible only while nobody has started an attempt.', button: 'Unpublish' },
  close: { title: 'Close this assessment now?', text: 'Attempts in progress are submitted immediately and nobody can start a new one.', button: 'Close assessment' },
  archive: { title: 'Archive this assessment?', text: 'It is removed from active lists but its results stay available.', button: 'Archive' },
  delete: { title: 'Delete this draft?', text: 'This permanently removes the draft.', button: 'Delete draft' },
};

export default function AssessmentsPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const { session } = useAuth();
  const canManage = allowed(session, P.ASSESS_MANAGE);
  const canMonitor = allowed(session, P.ASSESS_MONITOR);
  const canAnalyse = allowed(session, [P.ANALYTICS, P.REPORTS]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const { data, error, loading, retry } = useResource(`/admin/assessments${query({ status, q: search.trim(), page, page_size: 25 })}`, { revalidate: 30000 });

  async function confirm() {
    const { action, item } = pending;
    setBusy(true);
    const base = `/admin/assessments/${encodeURIComponent(item.id)}`;
    try {
      if (action === 'delete') await v1.del(base);
      else if (action === 'conduct-again') {
        const created = await v1.post(`${base}/conduct-again`, {});
        setPending(null);
        toast({ title: 'New assessment session created', description: 'Choose the students and schedule before publishing.', tone: 'success' });
        navigate(`/admin/assessments/${encodeURIComponent(created.id)}/edit`);
        return;
      } else await v1.post(`${base}/${action}`, {});
      toast({ title: `${COPY[action].button} done`, description: item.config.title, tone: 'success' });
      setPending(null); retry();
    } catch (cause) { toast({ title: 'Action failed', description: errorText(cause), tone: 'danger' }); setPending(null); } finally { setBusy(false); }
  }

  const rows = (data?.items || []).map((item) => ({ ...item, title: item.config.title }));
  const columns = [
    { key: 'title', header: 'Assessment', render: (item) => <span className="[overflow-wrap:anywhere]"><span className="font-semibold">{item.title}</span>{item.config.category && <span className="block text-xs text-subtle">{item.config.category}</span>}</span> },
    { key: 'lifecycle', header: 'Status', render: (item) => <span className="inline-flex flex-wrap gap-1"><Badge tone={LIFECYCLE[item.lifecycle]?.tone}>{LIFECYCLE[item.lifecycle]?.label || item.lifecycle}</Badge>{item.engine === 'legacy' && <Badge>Legacy, read-only</Badge>}{item.results_released && <Badge tone="cyan">Results released</Badge>}</span> },
    { key: 'opens', header: 'Window', sortValue: (item) => item.config.opens_at || '', render: (item) => (item.config.opens_at ? <span className="text-sm">{formatDateTime(item.config.opens_at)}<span className="block text-xs text-subtle">to {formatDateTime(item.config.closes_at)}</span></span> : '—') },
    { key: 'questions', header: 'Questions', sortValue: (item) => item.questions_per_attempt, render: (item) => `${item.questions_per_attempt} · ${item.max_marks ?? '—'} marks` },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => {
      const v2 = item.engine === 'v2';
      const published = item.status === 'published';
      const label = item.title;
      return <div className="flex flex-wrap gap-1.5">
        {canManage && v2 && ['closed', 'archived'].includes(item.status) && <Button size="sm" icon={RotateCw} onClick={() => setPending({ action: 'conduct-again', item })} aria-label={`Conduct ${label} again`}>Conduct again</Button>}
        {canManage && v2 && item.status === 'draft' && <Button size="sm" icon={Pencil} to={`/admin/assessments/${encodeURIComponent(item.id)}/edit`} aria-label={`Edit ${label}`}>Edit</Button>}
        {canMonitor && published && <Button size="sm" icon={MonitorPlay} to={`/admin/live-monitoring/${encodeURIComponent(item.id)}`} aria-label={`Monitor ${label}`}>Monitor</Button>}
        {item.status !== 'draft' && <Button size="sm" icon={ClipboardCheck} to={`/admin/assessment-review/${encodeURIComponent(item.id)}`} aria-label={`Review ${label}`}>Review</Button>}
        {canAnalyse && v2 && item.status !== 'draft' && <Button size="sm" icon={BarChart3} to={`/admin/analytics/${encodeURIComponent(item.id)}`} aria-label={`Analytics for ${label}`}>Analytics</Button>}
        {canManage && v2 && published && <Button size="sm" icon={Undo2} onClick={() => setPending({ action: 'unpublish', item })} aria-label={`Unpublish ${label}`}>Unpublish</Button>}
        {canManage && v2 && published && <Button size="sm" icon={XCircle} onClick={() => setPending({ action: 'close', item })} aria-label={`Close ${label}`}>Close</Button>}
        {canManage && ['draft', 'closed', 'unpublished', 'cancelled'].includes(item.status) && <Button size="sm" icon={Archive} onClick={() => setPending({ action: 'archive', item })} aria-label={`Archive ${label}`}>Archive</Button>}
        {canManage && v2 && item.status === 'draft' && <Button size="sm" variant="danger" icon={Trash2} onClick={() => setPending({ action: 'delete', item })} aria-label={`Delete ${label}`}>Delete</Button>}
      </div>;
    } },
  ];

  return <PortalShell section="Assessments">
    <PortalHeading eyebrow="Academics" title="Assessments" description="Create assessments, monitor live sessions, review results and conduct completed assessments again for new groups."
      actions={canManage && <Button to="/admin/assessments/new" variant="primary" icon={Plus}>New assessment</Button>} />
    <div className="mb-5 grid gap-3 sm:grid-cols-[minmax(0,24rem)_12rem]">
      <SearchInput label="Search assessments" placeholder="Search by title" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
      <Select label="Status" hideLabel value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} options={FILTERS} />
    </div>
    {loading && <div className="grid gap-3"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>}
    {error && <ErrorState title="Assessments could not be loaded" error={error} onRetry={retry} />}
    {data && rows.length === 0 && <EmptyState icon={ClipboardList} title="No assessments found" action={canManage ? <Button to="/admin/assessments/new" variant="primary" icon={Plus}>Create the first assessment</Button> : undefined}>Assessments you create appear here.</EmptyState>}
    {rows.length > 0 && <DataTable caption="Assessments" columns={columns} rows={rows} pageSize={25} />}
    {data && <Pagination className="mt-4" page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} label="Assessment pages" />}
    {data && <p className="mt-4 text-xs text-subtle">Question banks are managed under <Link to="/admin/question-banks">Question Banks</Link>.</p>}
    {pending && <Modal open onClose={() => setPending(null)} title={COPY[pending.action].title} description={pending.item.config.title}
      footer={<><Button onClick={() => setPending(null)}>Cancel</Button><Button variant={['unpublish', 'conduct-again'].includes(pending.action) ? 'primary' : 'danger'} loading={busy} onClick={confirm}>{COPY[pending.action].button}</Button></>}>
      <p className="m-0 text-sm">{COPY[pending.action].text}</p>
    </Modal>}
  </PortalShell>;
}
