import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Archive, ArchiveRestore, BookOpenCheck, Check, CheckCircle2, ChevronLeft, ChevronRight, Download, Eye, FileUp, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { v1 } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Modal, Pagination, SearchInput, Select, Skeleton, Textarea, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { DIFFICULTY_TONE, downloadFile, errorText, query, QUESTION_TYPES, TYPE_LABELS } from './api';
import ImportDialog from './ImportDialog';
import QuestionEditor from './QuestionEditor';
import { ACTION_LABEL, actionsFor, STATUS_TONE } from './question-form';

const STATUSES = ['draft', 'pending', 'approved', 'rejected', 'archived'];
const PAGE_SIZE = 50;

function DifficultyCounts({ counts }) {
  return <span className="inline-flex flex-wrap gap-1" aria-label="Approved questions by difficulty">
    {['easy', 'medium', 'hard'].map((level) => <Badge key={level} tone={DIFFICULTY_TONE[level]}>{level} {counts?.[level] ?? 0}</Badge>)}
  </span>;
}

function BankForm({ bank, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ title: bank?.title || '', description: bank?.description || '', academic_year: bank?.academic_year ? String(bank.academic_year) : '', batch: bank?.batch || '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (!form.title.trim()) { setError('Enter a title.'); return; }
    setSaving(true); setError('');
    const body = { title: form.title.trim(), description: form.description.trim(), academic_year: form.academic_year ? Number(form.academic_year) : null, batch: form.batch.trim() };
    try {
      const saved = bank ? await v1.patch(`/admin/question-banks/${encodeURIComponent(bank.id)}`, body) : await v1.post('/admin/question-banks', body);
      toast({ title: bank ? 'Bank updated' : 'Bank created', tone: 'success' });
      onSaved(saved);
    } catch (cause) { setError(errorText(cause)); } finally { setSaving(false); }
  }
  return <Modal open onClose={onClose} title={bank ? 'Edit question bank' : 'New question bank'}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{bank ? 'Save' : 'Create bank'}</Button></>}>
    <form className="grid gap-4" onSubmit={submit} noValidate>
      <Input label="Title" required maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} error={error && !form.title.trim() ? error : undefined} />
      <Textarea label="Description" rows={3} maxLength={1200} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Academic year" value={form.academic_year} onChange={(event) => setForm({ ...form, academic_year: event.target.value })} options={[{ value: '', label: 'Any year' }, ...[1, 2, 3, 4, 5, 6].map((year) => ({ value: String(year), label: `Year ${year}` }))]} />
        <Input label="Batch" maxLength={60} value={form.batch} onChange={(event) => setForm({ ...form, batch: event.target.value })} />
      </div>
      {error && form.title.trim() && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

function BankList() {
  const toast = useToast();
  const { session } = useAuth();
  const canManage = allowed(session, P.QB_MANAGE);
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const { data, error, loading, retry } = useResource(`/admin/question-banks${query({ q: search.trim(), include_archived: archived ? 'true' : '', page, page_size: 24 })}`);

  async function toggleArchive(bank) {
    try {
      await v1.patch(`/admin/question-banks/${encodeURIComponent(bank.id)}`, { archived: !bank.archived });
      toast({ title: bank.archived ? 'Bank restored' : 'Bank archived', tone: 'success' });
      retry();
    } catch (cause) { toast({ title: 'Could not update the bank', description: errorText(cause), tone: 'danger' }); }
  }
  async function remove(bank) {
    try { await v1.del(`/admin/question-banks/${encodeURIComponent(bank.id)}`); toast({ title: 'Bank deleted', tone: 'success' }); retry(); }
    catch (cause) { toast({ title: 'Could not delete the bank', description: errorText(cause), tone: 'danger' }); }
  }
  const items = data?.items || [];
  return <>
    <PortalHeading eyebrow="Academics" title="Question banks" description="Collections of reviewed questions that assessments draw from. Only approved questions can be used."
      actions={canManage && <Button variant="primary" icon={Plus} onClick={() => setEditor({})}>New bank</Button>} />
    <div className="mb-5 flex flex-wrap items-end gap-4">
      <SearchInput className="min-w-0 flex-1 sm:max-w-sm" label="Search banks" placeholder="Search banks by title" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
      <Toggle label="Show archived banks" checked={archived} onChange={(value) => { setArchived(value); setPage(1); }} />
    </div>
    {loading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3"><Skeleton className="h-44" /><Skeleton className="h-44" /><Skeleton className="h-44" /></div>}
    {error && <ErrorState title="Question banks could not be loaded" error={error} onRetry={retry} />}
    {data && items.length === 0 && <EmptyState icon={BookOpenCheck} title={search ? 'No banks match your search' : 'No question banks yet'}>{canManage && !search ? 'Create a bank, then add or import questions.' : undefined}</EmptyState>}
    {items.length > 0 && <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
      {items.map((bank) => <li key={bank.id}><Card as="article" className="grid h-full gap-3 p-5">
        <div className="flex flex-wrap items-center gap-2">{bank.archived && <Badge tone="violet">Archived</Badge>}{bank.academic_year && <Badge>Year {bank.academic_year}</Badge>}{bank.batch && <Badge>{bank.batch}</Badge>}</div>
        <h2 className="m-0 text-lg [overflow-wrap:anywhere]"><Link to={`/admin/question-banks/${encodeURIComponent(bank.id)}`}>{bank.title}</Link></h2>
        {bank.description && <p className="m-0 line-clamp-2 text-sm text-muted">{bank.description}</p>}
        <dl className="m-0 grid gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-2"><dt className="text-subtle">Questions</dt><dd className="m-0 font-semibold">{bank.question_count}</dd>{STATUSES.filter((status) => bank.by_status?.[status]).map((status) => <dd key={status} className="m-0"><Badge tone={STATUS_TONE[status]}>{status} {bank.by_status[status]}</Badge></dd>)}</div>
          <div className="flex flex-wrap items-center gap-2"><dt className="text-subtle">Approved</dt><dd className="m-0"><DifficultyCounts counts={bank.approved_by_difficulty} /></dd></div>
        </dl>
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          <Button to={`/admin/question-banks/${encodeURIComponent(bank.id)}`} variant="primary" size="sm">Open</Button>
          {canManage && <>
            <Button size="sm" icon={Pencil} onClick={() => setEditor(bank)} aria-label={`Edit ${bank.title}`}>Edit</Button>
            <Button size="sm" icon={bank.archived ? ArchiveRestore : Archive} onClick={() => toggleArchive(bank)} aria-label={`${bank.archived ? 'Restore' : 'Archive'} ${bank.title}`}>{bank.archived ? 'Restore' : 'Archive'}</Button>
            {bank.question_count === 0 && <Button size="sm" variant="danger" icon={Trash2} onClick={() => remove(bank)} aria-label={`Delete ${bank.title}`}>Delete</Button>}
          </>}
        </div>
      </Card></li>)}
    </ul>}
    {data && <Pagination className="mt-6" page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} label="Bank pages" />}
    {editor && <BankForm bank={editor.id ? editor : null} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); retry(); }} />}
  </>;
}

function RejectDialog({ count, onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return <Modal open onClose={onClose} title={`Reject ${count} question${count === 1 ? '' : 's'}`} description="The author sees this reason."
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={async () => { setBusy(true); await onConfirm(reason.trim()); setBusy(false); }}>Reject</Button></>}>
    <Textarea label="Reason" required rows={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
  </Modal>;
}

function VersionsDialog({ bankId, question, onClose }) {
  const base = `/admin/question-banks/${encodeURIComponent(bankId)}/questions/${encodeURIComponent(question.id)}`;
  const versions = useResource(`${base}/versions`);
  const history = useResource(`${base}/history`);
  return <Modal open onClose={onClose} size="wide" title="Versions and review history" description={question.prompt.slice(0, 140)}>
    <div className="grid gap-6">
      <section aria-labelledby="versions-title" className="grid gap-2">
        <h3 id="versions-title" className="m-0 text-base">Versions</h3>
        {versions.loading && <Skeleton className="h-16" />}
        {versions.error && <ErrorState title="Versions could not be loaded" error={versions.error} onRetry={versions.retry} />}
        <ol className="m-0 grid list-none gap-2 p-0">{(versions.data?.items || []).map((item) => <li key={item.version_id} className="ui-card grid gap-1 p-3 text-sm">
          <p className="m-0 font-semibold">Version {item.version}<span className="ml-2 font-normal text-subtle">{formatDateTime(item.created_at)}{item.actor?.name ? ` · ${item.actor.name}` : ''}</span></p>
          <p className="m-0 [overflow-wrap:anywhere]">{item.snapshot?.prompt}</p>
          {item.snapshot?.options?.length > 0 && <ul className="m-0 pl-5">{item.snapshot.options.map((option) => <li key={option.id}>{option.text}{item.snapshot.correct_option_ids?.includes(option.id) ? ' (correct)' : ''}</li>)}</ul>}
        </li>)}</ol>
      </section>
      <section aria-labelledby="history-title" className="grid gap-2">
        <h3 id="history-title" className="m-0 text-base">Review history</h3>
        {history.loading && <Skeleton className="h-16" />}
        {history.data && history.data.items.length === 0 && <p className="m-0 text-sm text-muted">No review actions yet.</p>}
        <ol className="m-0 grid list-none gap-2 p-0">{(history.data?.items || []).map((item) => <li key={item.id} className="ui-card p-3 text-sm">
          <p className="m-0"><strong>{item.action}</strong> · {item.from || 'new'} to {item.to} · version {item.version}</p>
          <p className="m-0 text-subtle">{formatDateTime(item.at)}{item.actor?.name ? ` · ${item.actor.name}` : ''}</p>
          {item.reason && <p className="m-0 mt-1">{item.reason}</p>}
        </li>)}</ol>
      </section>
    </div>
  </Modal>;
}

function PreviewSection({ title, children }) {
  return <section className="grid gap-1.5"><h3 className="m-0 text-xs font-semibold uppercase tracking-wide text-subtle">{title}</h3>{children}</section>;
}

/** The question as a reviewer needs to see it: full text, every option with the correct ones marked, and the
 * answer details for its type. Previous/Next move through the questions on the current page. */
function QuestionPreview({ question, index, total, onMove, onClose, canApprove, busy, onApprove }) {
  const options = question.options || [];
  const coding = question.coding;
  const approvable = canApprove && actionsFor(question.status).includes('approve');
  return <Modal open onClose={onClose} size="wide" title="Question preview" description={`Question ${index + 1} of ${total} on this page`}
    footer={<>
      <Button icon={ChevronLeft} disabled={index === 0} onClick={() => onMove(index - 1)}>Previous</Button>
      <Button iconRight={ChevronRight} disabled={index >= total - 1} onClick={() => onMove(index + 1)}>Next</Button>
      {approvable && <Button variant="primary" icon={CheckCircle2} loading={busy} onClick={() => onApprove(question)}>Approve</Button>}
      <Button onClick={onClose}>Close</Button>
    </>}>
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[question.status]}>{question.status}</Badge>
        <Badge tone={DIFFICULTY_TONE[question.difficulty]}>{question.difficulty}</Badge>
        <Badge>{TYPE_LABELS[question.type] || question.type}</Badge>
        <span className="text-xs text-subtle">Version {question.version}</span>
      </div>
      <p className="m-0 whitespace-pre-wrap text-base font-medium [overflow-wrap:anywhere]">{question.prompt}</p>
      {options.length > 0 && <PreviewSection title="Options">
        <ol className="m-0 grid list-none gap-2 p-0">
          {options.map((option, position) => {
            const correct = question.correct_options?.includes(position);
            return <li key={option.id || position} className={`flex items-start gap-3 rounded-lg border p-3 ${correct ? 'border-[var(--success,#027a48)] bg-[color-mix(in_srgb,var(--success,#027a48)_8%,transparent)]' : 'border-[var(--border,#d0d5dd)]'}`}>
              <span className="font-semibold" aria-hidden="true">{String.fromCharCode(65 + position)}.</span>
              <span className="flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{option.text}</span>
              {correct && <span className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--success,#027a48)]"><Check size={15} aria-hidden="true" />Correct</span>}
            </li>;
          })}
        </ol>
      </PreviewSection>}
      {question.type === 'short_answer' && <PreviewSection title="Accepted answers">
        {question.accepted_answers?.length ? <ul className="m-0 pl-5">{question.accepted_answers.map((answer) => <li key={answer}>{answer}</li>)}</ul> : <p className="m-0 text-sm text-muted">None set (evaluated by hand).</p>}
      </PreviewSection>}
      {coding && <PreviewSection title="Coding details">
        <dl className="m-0 grid gap-2 text-sm">
          {[['Language', coding.language], ['Input format', coding.input_format], ['Output format', coding.output_format], ['Constraints', coding.constraints]].filter(([, value]) => value).map(([label, value]) =>
            <div key={label}><dt className="font-semibold">{label}</dt><dd className="m-0 whitespace-pre-wrap">{value}</dd></div>)}
        </dl>
        {coding.samples?.map((sample, position) => <div key={position} className="grid gap-2 sm:grid-cols-2">
          <div><span className="text-xs text-subtle">Sample {position + 1} input</span><pre className="m-0 overflow-x-auto rounded-md bg-[var(--surface-2,#f2f4f7)] p-2 text-sm">{sample.input}</pre></div>
          <div><span className="text-xs text-subtle">Sample {position + 1} output</span><pre className="m-0 overflow-x-auto rounded-md bg-[var(--surface-2,#f2f4f7)] p-2 text-sm">{sample.output}</pre></div>
        </div>)}
      </PreviewSection>}
      {question.rubric && <PreviewSection title="Rubric"><p className="m-0 whitespace-pre-wrap text-sm">{question.rubric}</p></PreviewSection>}
      {question.explanation && <PreviewSection title="Explanation"><p className="m-0 whitespace-pre-wrap text-sm">{question.explanation}</p></PreviewSection>}
      {question.tags?.length > 0 && <PreviewSection title="Tags"><p className="m-0 text-sm">{question.tags.join(' · ')}</p></PreviewSection>}
      {question.status === 'rejected' && question.review_reason && <PreviewSection title="Rejection reason"><p className="m-0 text-sm text-[var(--danger,#b42318)]">{question.review_reason}</p></PreviewSection>}
    </div>
  </Modal>;
}

function BankDetail({ bankId }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { session } = useAuth();
  const canManage = allowed(session, P.QB_MANAGE);
  const canApprove = allowed(session, P.QB_APPROVE);
  const bank = useResource(`/admin/question-banks/${encodeURIComponent(bankId)}`);
  const [filters, setFilters] = useState({ status: '', difficulty: '', type: '', tag: '', q: '' });
  const [page, setPage] = useState(1);
  const list = useResource(`/admin/question-banks/${encodeURIComponent(bankId)}/questions${query({ ...filters, q: filters.q.trim(), tag: filters.tag.trim(), page, page_size: PAGE_SIZE })}`);
  const [selected, setSelected] = useState([]);
  const [editor, setEditor] = useState(null);
  const [importing, setImporting] = useState(false);
  const [versions, setVersions] = useState(null);
  const [rejecting, setRejecting] = useState(null);
  const [previewing, setPreviewing] = useState(null);
  const [busy, setBusy] = useState(false);
  const base = `/admin/question-banks/${encodeURIComponent(bankId)}`;
  const { retry: reloadBank } = bank;
  const { retry: reloadList } = list;

  function reload() { reloadBank(); reloadList(); setSelected([]); }
  const setFilter = (patch) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); setSelected([]); };
  const permitted = (action) => (action === 'approve' || action === 'reject' ? canApprove : canManage);

  async function act(action, ids, reason = '') {
    setBusy(true);
    try {
      await v1.post(`${base}/questions/bulk`, { action, question_ids: ids, ...(reason ? { reason } : {}) });
      toast({ title: `${ids.length} question${ids.length === 1 ? '' : 's'} updated`, description: ACTION_LABEL[action], tone: 'success' });
      setRejecting(null); reload();
    } catch (cause) { toast({ title: 'Action failed', description: errorText(cause), tone: 'danger' }); } finally { setBusy(false); }
  }
  function request(action, ids) { if (action === 'reject') setRejecting(ids); else act(action, ids); }

  const items = list.data?.items || [];
  const selectedItems = items.filter((item) => selected.includes(item.id));
  const common = selectedItems.length ? ['approve', 'submit', 'reject', 'archive', 'restore'].filter((action) => selectedItems.every((item) => actionsFor(item.status).includes(action)) && permitted(action)) : [];
  const toggle = (id, on) => setSelected((current) => (on ? [...new Set([...current, id])] : current.filter((value) => value !== id)));
  const canSelect = canManage || canApprove;
  const allSelected = items.length > 0 && items.every((item) => selected.includes(item.id));
  const previewIndex = previewing ? items.findIndex((item) => item.id === previewing) : -1;

  const columns = [
    { key: 'select', header: 'Select', sortable: false, render: (item) => (canManage || canApprove ? <input type="checkbox" className="h-5 w-5" checked={selected.includes(item.id)} onChange={(event) => toggle(item.id, event.target.checked)} aria-label={`Select question: ${item.prompt.slice(0, 60)}`} /> : null) },
    { key: 'prompt', header: 'Question', render: (item) => <span className="[overflow-wrap:anywhere]"><span className="line-clamp-3">{item.prompt}</span>{item.tags.length > 0 && <span className="mt-1 block text-xs text-subtle">{item.tags.join(' · ')}</span>}{item.status === 'rejected' && item.review_reason && <span className="mt-1 block text-xs text-[var(--danger,#b42318)]">Rejected: {item.review_reason}</span>}</span> },
    { key: 'type', header: 'Type', render: (item) => TYPE_LABELS[item.type] },
    { key: 'difficulty', header: 'Difficulty', render: (item) => <Badge tone={DIFFICULTY_TONE[item.difficulty]}>{item.difficulty}</Badge> },
    { key: 'status', header: 'Status', render: (item) => <Badge tone={STATUS_TONE[item.status]}>{item.status}</Badge> },
    { key: 'version', header: 'Ver.' },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1.5">
      {canManage && <Button size="sm" icon={Pencil} onClick={() => setEditor(item)} aria-label={`Edit question: ${item.prompt.slice(0, 50)}`}>Edit</Button>}
      <Button size="sm" icon={Eye} onClick={() => setPreviewing(item.id)} aria-label={`Preview question: ${item.prompt.slice(0, 50)}`}>Preview</Button>
      <Button size="sm" icon={History} onClick={() => setVersions(item)} aria-label={`Versions of question: ${item.prompt.slice(0, 50)}`}>Versions</Button>
      {actionsFor(item.status).filter(permitted).map((action) => <Button key={action} size="sm" variant={action === 'approve' ? 'primary' : undefined} icon={action === 'approve' ? CheckCircle2 : undefined} disabled={busy} onClick={() => request(action, [item.id])} aria-label={`${ACTION_LABEL[action]}: ${item.prompt.slice(0, 50)}`}>{ACTION_LABEL[action]}</Button>)}
    </div> },
  ];

  async function remove() {
    try { await v1.del(base); toast({ title: 'Bank deleted', tone: 'success' }); navigate('/admin/question-banks'); }
    catch (cause) { toast({ title: 'Could not delete the bank', description: errorText(cause), tone: 'danger' }); }
  }
  const info = bank.data;
  return <>
    <PortalHeading eyebrow="Question bank" title={info?.title || 'Question bank'} description={info?.description}
      actions={<>
        <Button to="/admin/question-banks">All banks</Button>
        {canManage && <Button icon={FileUp} onClick={() => setImporting(true)}>Import</Button>}
        <Button icon={Download} onClick={() => downloadFile(`${base}/export?format=csv`, 'questions.csv').catch((cause) => toast({ title: 'Export failed', description: errorText(cause), tone: 'danger' }))}>Export CSV</Button>
        <Button icon={Download} onClick={() => downloadFile(`${base}/export?format=xlsx`, 'questions.xlsx').catch((cause) => toast({ title: 'Export failed', description: errorText(cause), tone: 'danger' }))}>Export Excel</Button>
        {canManage && <Button variant="primary" icon={Plus} onClick={() => setEditor({})} disabled={info?.archived}>Add question</Button>}
      </>} />
    {bank.error && <ErrorState title="Bank could not be loaded" error={bank.error} onRetry={bank.retry} />}
    {info && <Card className="mb-5 grid gap-3 p-4 sm:grid-cols-2">
      <div className="flex flex-wrap items-center gap-2" aria-label="Questions by status">{STATUSES.map((status) => <Badge key={status} tone={STATUS_TONE[status]}>{status} {info.by_status?.[status] ?? 0}</Badge>)}</div>
      <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-subtle">Approved by difficulty</span><DifficultyCounts counts={info.approved_by_difficulty} /></div>
    </Card>}
    <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <SearchInput className="lg:col-span-2" label="Search questions" placeholder="Search question text" value={filters.q} onChange={(value) => setFilter({ q: value })} />
      <Select label="Status" value={filters.status} onChange={(event) => setFilter({ status: event.target.value })} options={[{ value: '', label: 'Any status' }, ...STATUSES.map((value) => ({ value, label: value }))]} />
      <Select label="Difficulty" value={filters.difficulty} onChange={(event) => setFilter({ difficulty: event.target.value })} options={[{ value: '', label: 'Any difficulty' }, { value: 'easy', label: 'Easy' }, { value: 'medium', label: 'Medium' }, { value: 'hard', label: 'Hard' }]} />
      <Select label="Type" value={filters.type} onChange={(event) => setFilter({ type: event.target.value })} options={[{ value: '', label: 'Any type' }, ...QUESTION_TYPES.map((value) => ({ value, label: TYPE_LABELS[value] }))]} />
      <Input label="Tag" value={filters.tag} maxLength={50} onChange={(event) => setFilter({ tag: event.target.value })} />
    </div>
    {canSelect && items.length > 0 && <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Selection and bulk actions">
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold">
        <input type="checkbox" className="h-5 w-5" checked={allSelected} ref={(node) => { if (node) node.indeterminate = selectedItems.length > 0 && !allSelected; }}
          onChange={(event) => setSelected(event.target.checked ? items.map((item) => item.id) : [])} />
        Select all{items.length < (list.data?.total ?? 0) ? ' on this page' : ''} ({items.length})
      </label>
      {selectedItems.length > 0 && <>
        <span className="text-sm text-muted">{selectedItems.length} selected</span>
        {common.map((action) => <Button key={action} size="sm" variant={action === 'approve' ? 'primary' : undefined} icon={action === 'approve' ? CheckCircle2 : undefined} disabled={busy} onClick={() => request(action, selectedItems.map((item) => item.id))}>{action === 'approve' ? `Approve ${selectedItems.length}` : ACTION_LABEL[action]}</Button>)}
        {common.length === 0 && <span className="text-sm text-muted">No action applies to all selected questions.</span>}
        <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear selection</Button>
      </>}
    </div>}
    {list.loading && <div className="grid gap-3"><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div>}
    {list.error && <ErrorState title="Questions could not be loaded" error={list.error} onRetry={list.retry} />}
    {list.data && <DataTable caption="Questions" columns={columns} rows={items} pageSize={PAGE_SIZE} emptyTitle="No questions found" emptyText={Object.values(filters).some(Boolean) ? 'Try different filters.' : 'Add questions one by one or import a spreadsheet.'} />}
    {list.data && <Pagination className="mt-4" page={list.data.page} pageSize={list.data.page_size} total={list.data.total} onChange={setPage} label="Question pages" />}
    {info && info.question_count === 0 && canManage && <div className="mt-6"><Button variant="danger" icon={Trash2} onClick={remove}>Delete empty bank</Button></div>}
    {editor && <QuestionEditor bankId={bankId} question={editor.id ? editor : null} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); reload(); }} />}
    {importing && <ImportDialog bankId={bankId} onClose={() => setImporting(false)} onImported={() => { setImporting(false); reload(); }} />}
    {versions && <VersionsDialog bankId={bankId} question={versions} onClose={() => setVersions(null)} />}
    {previewIndex >= 0 && <QuestionPreview question={items[previewIndex]} index={previewIndex} total={items.length} onMove={(next) => setPreviewing(items[next]?.id ?? null)}
      onClose={() => setPreviewing(null)} canApprove={canApprove} busy={busy} onApprove={(question) => act('approve', [question.id])} />}
    {rejecting && <RejectDialog count={rejecting.length} onClose={() => setRejecting(null)} onConfirm={(reason) => act('reject', rejecting, reason)} />}
  </>;
}

export default function QuestionBanksPage() {
  const { bankId } = useParams();
  return <PortalShell section="Question Banks" crumbs={bankId ? [{ label: 'Administration', to: '/admin/dashboard' }, { label: 'Question Banks', to: '/admin/question-banks' }, { label: 'Bank' }] : undefined}>
    {bankId ? <BankDetail key={bankId} bankId={bankId} /> : <BankList />}
  </PortalShell>;
}
