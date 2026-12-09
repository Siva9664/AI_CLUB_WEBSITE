import { useState } from 'react';
import { Archive, ArchiveRestore, CheckCircle2, Eye, EyeOff, FilePlus2, Pencil, RefreshCw, Send, Trash2, XCircle } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { formatDateTime } from '../../../site/format';
import ReportView from '../../../site/news/ReportView';
import { REPORT_KINDS, REPORT_STATUS, reportPath } from '../../../site/news/report-format';
import { Badge, Button, Card, DataTable, ErrorState, Input, Modal, Pagination, SearchInput, Select, Skeleton, Textarea, useToast } from '../../../ui';
import { ConfirmDialog } from '../account-shared';
import { errorText, query } from '../api';

export const REPORTS = '/admin/content/news/reports';
const PAGE_SIZE = 20;
const KIND_OPTIONS = Object.entries(REPORT_KINDS).map(([value, label]) => ({ value, label }));
const STATUS_OPTIONS = [{ value: '', label: 'All statuses' }, ...Object.entries(REPORT_STATUS).map(([value, item]) => ({ value, label: item.label }))];
const PERIODIC = new Set(['daily', 'weekly', 'monthly']);
const TEXT_SECTIONS = [
  ['executive_summary', 'Executive summary'], ['developments', 'Important developments'], ['trends', 'Trends'],
  ['education', 'Educational relevance'], ['takeaways', 'Key takeaways'],
];
const RUN_TONE = { succeeded: 'success', fallback: 'warning', failed: 'danger', skipped: 'neutral', running: 'info' };

function istToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}

function StatusBadge({ status }) {
  const item = REPORT_STATUS[status] || { label: status, tone: 'neutral' };
  return <Badge tone={item.tone}>{item.label}</Badge>;
}

/** Generate a report or preview it without saving. */
function GenerateDialog({ categories, sources, provider, onClose, onCreated }) {
  const [form, setForm] = useState({ kind: 'daily', date: '', start_date: '', end_date: istToday(), category: '', sources: [], max_articles: '', title: '', method: 'digest' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const set = (key) => (event) => { setForm((current) => ({ ...current, [key]: event.target.value })); setPreview(null); };
  const periodic = PERIODIC.has(form.kind);
  function body() {
    const result = { kind: form.kind, method: form.method };
    if (periodic) { if (form.date) result.date = form.date; } else { result.start_date = form.start_date; result.end_date = form.end_date; }
    if (form.category) result.categories = [form.category];
    if (form.sources.length) result.sources = form.sources;
    if (form.max_articles) result.max_articles = Number(form.max_articles);
    if (form.title.trim()) result.title = form.title.trim();
    return result;
  }
  async function run(kind) {
    if (!periodic && (!form.start_date || !form.end_date)) { setError('Choose a start and an end date.'); return; }
    if (form.kind === 'category' && !form.category) { setError('Choose the category the report covers.'); return; }
    setBusy(kind); setError('');
    try {
      if (kind === 'preview') setPreview(await v1.post(`${REPORTS}/preview`, body()));
      else onCreated(await v1.post(REPORTS, body()));
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(''); }
  }
  const toggleSource = (id) => setForm((current) => ({ ...current, sources: current.sources.includes(id) ? current.sources.filter((item) => item !== id) : [...current.sources, id] }));
  return <Modal open onClose={onClose} size="wide" title="Generate a report"
    description="Reports use only published articles of the period. A headline digest needs no external service; an AI-assisted narrative is checked against its sources and always needs approval before publication."
    footer={<><Button onClick={onClose}>Cancel</Button><Button icon={Eye} loading={busy === 'preview'} disabled={Boolean(busy)} onClick={() => run('preview')}>Preview</Button>
      <Button variant="primary" icon={FilePlus2} loading={busy === 'create'} disabled={Boolean(busy)} onClick={() => run('create')}>Generate draft</Button></>}>
    <div className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Report type" value={form.kind} options={KIND_OPTIONS} onChange={set('kind')} />
        <Select label="Method" value={form.method} onChange={set('method')} options={[{ value: 'digest', label: 'Headline digest (no AI)' },
          { value: 'narrative', label: provider?.configured ? `AI-assisted narrative (${provider.model})` : 'AI-assisted narrative (no provider configured)', disabled: !provider?.configured }]} />
        {periodic ? <Input label="A day in the period (India time)" type="date" value={form.date} max={istToday()} onChange={set('date')}
          hint="Leave empty for the most recent completed period." fieldClassName="sm:col-span-2" />
          : <><Input label="From" type="date" required value={form.start_date} max={istToday()} onChange={set('start_date')} />
            <Input label="To" type="date" required value={form.end_date} max={istToday()} onChange={set('end_date')} /></>}
        <Select label={form.kind === 'category' ? 'Category' : 'Category (optional)'} value={form.category} onChange={set('category')}
          options={[{ value: '', label: form.kind === 'category' ? 'Choose a category' : 'All categories' }, ...categories]} />
        <Input label="Maximum articles (optional)" inputMode="numeric" value={form.max_articles} onChange={set('max_articles')} hint="5 to 100." />
        <Input label="Title (optional)" maxLength={200} value={form.title} onChange={set('title')} fieldClassName="sm:col-span-2" hint="Leave empty for a title from the type and period." />
      </div>
      {sources.length > 0 && <fieldset className="m-0 grid gap-2 rounded-xl border border-line p-3">
        <legend className="px-1 text-sm font-semibold">Publishers (optional; all enabled sources when none is chosen)</legend>
        <div className="grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">
          {sources.filter((item) => item.enabled).map((item) => <label key={item.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.sources.includes(item.id)} onChange={() => { toggleSource(item.id); setPreview(null); }} />{item.name}
          </label>)}
        </div>
      </fieldset>}
      {error && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{error}</p>}
      {preview && <Card className="grid gap-3 p-4" aria-label="Report preview">
        <p className="m-0 font-semibold">Preview: {preview.title}</p>
        {preview.fallback_reason && <p className="m-0 text-sm text-[var(--warning,#b54708)]" role="status">The narrative could not be used, so this is the headline digest: {preview.fallback_reason}</p>}
        <ReportView content={preview.content} citations={preview.citations} idPrefix="preview" />
      </Card>}
    </div>
  </Modal>;
}

/** Edit the title, text sections and editor's note. Sources stay the same; every statement keeps citing them. */
function ReportEditor({ report, onClose, onSaved }) {
  const content = report.version.content;
  const [title, setTitle] = useState(report.title);
  const [sections, setSections] = useState(() => Object.fromEntries(TEXT_SECTIONS.map(([key]) => [key, (content[key] || []).map((item) => ({ ...item }))])));
  const [note, setNote] = useState(content.editor_note || '');
  const [changeNote, setChangeNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const refs = report.version.citations.map((item) => item.ref);
  const update = (section, index, key, value) => setSections((current) => ({ ...current, [section]: current[section].map((item, position) => (position === index ? { ...item, [key]: value } : item)) }));
  const remove = (section, index) => setSections((current) => ({ ...current, [section]: current[section].filter((_, position) => position !== index) }));
  function parseRefs(text) { return String(text).split(/[\s,]+/).filter(Boolean).map(Number); }
  async function save() {
    setSaving(true); setError('');
    try {
      await v1.patch(`${REPORTS}/${encodeURIComponent(report.id)}`, { version: report.current_version, title: title.trim(), ...sections, editor_note: note, note: changeNote.trim() || undefined });
      onSaved();
    } catch (cause) { setError(errorText(cause)); setSaving(false); }
  }
  return <Modal open onClose={onClose} size="wide" title="Edit report" description={`Saving creates version ${report.current_version + 1} as a draft. The published version stays public until you publish the new one.`}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={save}>Save new version</Button></>}>
    <div className="grid gap-5">
      <Input label="Title" required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} />
      <p className="m-0 text-sm text-muted">Each statement must cite at least one of the sources [{refs.join(', ')}]. Statistics computed from the articles are marked and need no source.</p>
      {TEXT_SECTIONS.map(([key, label]) => sections[key].length > 0 && <fieldset key={key} className="m-0 grid gap-3 rounded-xl border border-line p-3">
        <legend className="px-1 text-sm font-semibold">{label}</legend>
        {sections[key].map((item, index) => <div key={index} className="grid gap-2 border-b border-line pb-3 last:border-0 last:pb-0">
          {key === 'developments' && <Input label={`Title ${index + 1}`} maxLength={220} value={item.title || ''} onChange={(event) => update(key, index, 'title', event.target.value)} />}
          <Textarea label={`${key === 'developments' ? 'Summary' : 'Statement'} ${index + 1}${item.kind === 'statistic' ? ' (statistic)' : ''}`} rows={2} maxLength={1200} value={item.text || ''}
            onChange={(event) => update(key, index, 'text', event.target.value)} />
          <div className="flex flex-wrap items-end gap-2">
            {item.kind !== 'statistic' && <Input label="Sources" value={(item.refs || []).join(', ')} onChange={(event) => update(key, index, 'refs', parseRefs(event.target.value))} hint="Numbers, separated by commas." />}
            <Button size="sm" variant="danger" icon={Trash2} aria-label={`Remove ${label} item ${index + 1}`} onClick={() => remove(key, index)}>Remove</Button>
          </div>
        </div>)}
      </fieldset>)}
      <Textarea label="Editor's note (optional)" rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} hint="Shown as the editor's own view, separate from the sourced statements. No links." />
      <Input label="What changed (optional)" maxLength={500} value={changeNote} onChange={(event) => setChangeNote(event.target.value)} />
      {error && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{error}</p>}
    </div>
  </Modal>;
}

const ACTION_COPY = {
  submit: ['Submit for review?', 'Submit', false, 'An editor reviews the report before it is published.'],
  approve: ['Approve this version?', 'Approve', false, 'Approve only after checking every statement against its sources.'],
  publish: ['Publish this version?', 'Publish', false, 'It appears on the public reports page and in the student portal.'],
  unpublish: ['Unpublish this report?', 'Unpublish', true, 'It is removed from the public site and the student portal at once.'],
  archive: ['Archive this report?', 'Archive', false, 'It leaves the current reports. A published report stays readable in the public archive.'],
  restore: ['Restore this report?', 'Restore', false, 'It returns to the current reports.'],
};

const DONE = { submit: 'Submitted for review', approve: 'Report approved', reject: 'Report rejected', publish: 'Report published', unpublish: 'Report unpublished',
  archive: 'Report archived', restore: 'Report restored' };

function ReportDetail({ reportId, provider, onClose, onChanged }) {
  const toast = useToast();
  const [version, setVersion] = useState(null);
  const [pending, setPending] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [regenerating, setRegenerating] = useState('');
  const detail = useResource(`${REPORTS}/${encodeURIComponent(reportId)}${version ? `?version=${version}` : ''}`);
  const report = detail.data;
  const viewingCurrent = report && report.version.version === report.current_version;
  async function act(action, body = {}) {
    await v1.post(`${REPORTS}/${encodeURIComponent(reportId)}/${action}`, { version: report.current_version, ...body });
    toast({ title: DONE[action], description: report.title, tone: 'success' });
    setPending(null); setRejecting(false); setVersion(null); detail.retry(); onChanged();
  }
  async function regenerate(method) {
    setRegenerating(method);
    try {
      const result = await v1.post(`${REPORTS}/${encodeURIComponent(reportId)}/regenerate`, { method, version: report.current_version });
      toast(result.fallback_reason ? { title: 'Regenerated as a headline digest', description: result.fallback_reason, tone: 'warning' } : { title: `Version ${result.current_version} generated`, tone: 'success' });
      setVersion(null); detail.retry(); onChanged();
    } catch (cause) { toast({ title: 'Not regenerated', description: errorText(cause), tone: 'error' }); } finally { setRegenerating(''); }
  }
  const status = report?.status;
  const narrative = report?.version?.narrative;
  const actions = report && viewingCurrent ? [
    ['draft', 'rejected', 'unpublished'].includes(status) && <Button key="submit" icon={Send} onClick={() => setPending('submit')}>Submit for review</Button>,
    status === 'in_review' && <Button key="approve" variant="primary" icon={CheckCircle2} onClick={() => setPending('approve')}>Approve</Button>,
    ['in_review', 'approved'].includes(status) && <Button key="reject" variant="danger" icon={XCircle} onClick={() => { setRejectNote(''); setRejecting(true); }}>Reject</Button>,
    (status === 'approved' || (!narrative && ['draft', 'in_review', 'unpublished'].includes(status))) && <Button key="publish" variant="primary" icon={Eye} onClick={() => setPending('publish')}>Publish</Button>,
    report.published_version && !['archived', 'unpublished'].includes(status) && <Button key="unpublish" icon={EyeOff} onClick={() => setPending('unpublish')}>Unpublish</Button>,
    status !== 'archived' && <Button key="edit" icon={Pencil} onClick={() => setEditing(true)}>Edit</Button>,
    status !== 'archived' && <Button key="regen" icon={RefreshCw} loading={regenerating === 'digest'} disabled={Boolean(regenerating)} onClick={() => regenerate('digest')}>Regenerate digest</Button>,
    status !== 'archived' && provider?.configured && <Button key="regen-ai" icon={RefreshCw} loading={regenerating === 'narrative'} disabled={Boolean(regenerating)} onClick={() => regenerate('narrative')}>Regenerate with AI</Button>,
    status !== 'archived' ? <Button key="archive" icon={Archive} onClick={() => setPending('archive')}>Archive</Button> : <Button key="restore" icon={ArchiveRestore} onClick={() => setPending('restore')}>Restore</Button>,
  ].filter(Boolean) : [];
  return <Modal open onClose={onClose} size="wide" title={report?.title || 'Report'} description={report ? `${REPORT_KINDS[report.kind]} · ${report.period.label} (India time)` : undefined}
    footer={<Button onClick={onClose}>Close</Button>}>
    {detail.loading && !report && <Skeleton className="h-64" />}
    {detail.error && <ErrorState title="The report could not be loaded" error={detail.error} onRetry={detail.retry} />}
    {report && <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={report.status} />
        <Badge tone={narrative ? 'info' : 'neutral'}>{narrative ? 'AI-assisted narrative' : 'Headline digest'}</Badge>
        <span className="text-subtle">Working version {report.current_version}{report.published_version ? ` · public version ${report.published_version}` : ' · not public'}</span>
        {report.published_version && <a href={reportPath(report.slug)} target="_blank" rel="noreferrer" className="font-semibold text-link">Open public page</a>}
      </div>
      {report.review_note && <p className="m-0 rounded-lg bg-surface-2 p-3 text-sm" role="status"><strong>Review note{report.reviewed_by_name ? ` from ${report.reviewed_by_name}` : ''}:</strong> {report.review_note}</p>}
      {narrative && status !== 'published' && <p className="m-0 text-sm text-muted">This version contains AI-written text: submit it for review and approve it before publishing. Check each statement against its sources.</p>}
      {actions.length > 0 && <div className="flex flex-wrap gap-2">{actions}</div>}
      {!viewingCurrent && <p className="m-0 rounded-lg bg-surface-2 p-3 text-sm" role="status">You are viewing version {report.version.version}. <button type="button" className="font-semibold text-link" onClick={() => setVersion(null)}>Show the working version</button></p>}
      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer text-sm font-semibold">Version history ({report.versions.length})</summary>
        <ul className="m-0 mt-2 grid list-none gap-1 p-0 text-sm">
          {report.versions.map((item) => <li key={item.version} className="flex flex-wrap items-center gap-2">
            <button type="button" className="font-semibold text-link" onClick={() => setVersion(item.version)} aria-current={item.version === report.version.version}>Version {item.version}</button>
            <span className="text-subtle">{item.method === 'edited' ? 'Edited' : item.narrative ? `AI narrative${item.model ? ` (${item.model})` : ''}` : 'Headline digest'} · {formatDateTime(item.created_at)}{item.created_by_name ? ` · ${item.created_by_name}` : ''}{item.note ? ` · ${item.note}` : ''}</span>
          </li>)}
        </ul>
      </details>
      {report.runs.length > 0 && <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer text-sm font-semibold">Generation history</summary>
        <ul className="m-0 mt-2 grid list-none gap-1 p-0 text-sm">{report.runs.map((run) => <li key={run.id}><Badge tone={RUN_TONE[run.status] || 'neutral'}>{run.status}</Badge>{' '}
          {formatDateTime(run.started_at)} · {run.requested_method}{run.provider ? ` via ${run.provider}` : ''}{run.input_tokens ? ` · ${run.input_tokens}+${run.output_tokens} tokens` : ''}{run.error ? ` · ${run.error}` : ''}</li>)}</ul>
      </details>}
      <ReportView content={report.version.content} citations={report.version.citations} idPrefix={`admin-${report.id}-${report.version.version}`} />
    </div>}
    {pending && <ConfirmDialog title={ACTION_COPY[pending][0]} confirmLabel={ACTION_COPY[pending][1]} danger={ACTION_COPY[pending][2]} onClose={() => setPending(null)} onConfirm={() => act(pending)}>
      <p className="m-0"><strong>{report.title}</strong>, version {report.current_version}. {ACTION_COPY[pending][3]}</p>
    </ConfirmDialog>}
    {rejecting && <ConfirmDialog title="Reject this version?" confirmLabel="Reject" onClose={() => setRejecting(false)} onConfirm={() => act('reject', { note: rejectNote })}>
      <Textarea label="Reason (shown to the editor)" required rows={3} maxLength={1000} value={rejectNote} onChange={(event) => setRejectNote(event.target.value)} />
    </ConfirmDialog>}
    {editing && <ReportEditor report={report} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setVersion(null); toast({ title: 'New version saved as a draft', tone: 'success' }); detail.retry(); onChanged(); }} />}
  </Modal>;
}

function RunsList() {
  const [page, setPage] = useState(1);
  const runs = useResource(`${REPORTS}/runs${query({ page, page_size: PAGE_SIZE })}`);
  if (runs.loading) return <Skeleton className="h-16" />;
  if (runs.error) return <ErrorState title="Generation history could not be loaded" error={runs.error} onRetry={runs.retry} />;
  const items = runs.data?.items || [];
  if (!items.length) return <Card className="p-4 text-sm text-muted">No reports have been generated yet.</Card>;
  return <div className="grid gap-3">
    <ul className="m-0 grid list-none gap-2 p-0">{items.map((run) => <li key={run.id}><Card className="flex flex-wrap items-center gap-2 p-3 text-sm">
      <Badge tone={RUN_TONE[run.status] || 'neutral'}>{run.status}</Badge>
      <strong>{formatDateTime(run.started_at)}</strong>
      <span className="text-subtle">{REPORT_KINDS[run.kind]} · {run.period.label} · {run.trigger_type === 'scheduler' ? 'scheduled' : `by ${run.actor_name || 'an administrator'}`}{run.preview ? ' (preview)' : ''}
        · {run.requested_method}{run.method && run.method !== run.requested_method ? ` → ${run.method}` : ''}{run.provider ? ` via ${run.provider}` : ''}{run.input_articles ? ` · ${run.input_articles} articles` : ''}
        {run.duration_ms !== null && run.duration_ms !== undefined ? ` · ${(run.duration_ms / 1000).toFixed(1)} s` : ''}</span>
      {run.error && <span className="w-full text-[var(--danger,#b42318)] [overflow-wrap:anywhere]">{run.error}</span>}
    </Card></li>)}</ul>
    <Pagination page={page} pageSize={PAGE_SIZE} total={runs.data?.total || 0} onChange={setPage} label="Generation history pages" />
  </div>;
}

/** The Reports tab of Admin > News. */
export default function NewsReportsAdmin({ categories, sources }) {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [generating, setGenerating] = useState(false);
  const [open, setOpen] = useState(null);
  const list = useResource(`${REPORTS}${query({ status, kind, q: search.trim(), page, page_size: PAGE_SIZE })}`);
  const settings = useResource(`${REPORTS}/schedules`);
  const provider = settings.data?.provider;
  const items = list.data?.items || [];
  const columns = [
    { key: 'title', header: 'Report', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><button type="button" className="text-left font-semibold text-ink hover:text-link" onClick={() => setOpen(item.id)}>{item.title}</button>
      <span className="block text-xs text-subtle">{REPORT_KINDS[item.kind]} · {item.period.label}{item.origin === 'schedule' ? ' · scheduled' : ''}</span></span> },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <StatusBadge status={item.status} /> },
    { key: 'method', header: 'Method', sortable: false, render: (item) => (item.narrative ? 'AI narrative' : 'Headline digest') },
    { key: 'version', header: 'Version', sortable: false, render: (item) => `${item.current_version}${item.published_version ? ` (public: ${item.published_version})` : ''}` },
    { key: 'updated_at', header: 'Updated', sortable: false, render: (item) => formatDateTime(item.updated_at) },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <Button size="sm" icon={Eye} aria-label={`Open ${item.title}`} onClick={() => setOpen(item.id)}>Open</Button> },
  ];
  const reset = (setter) => (event) => { setter(event.target.value); setPage(1); };
  return <div className="grid gap-4">
    <Card className="grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <SearchInput label="Search reports" placeholder="Search titles" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <Select label="Status" value={status} onChange={reset(setStatus)} options={STATUS_OPTIONS} />
        <Select label="Type" value={kind} onChange={reset(setKind)} options={[{ value: '', label: 'All types' }, ...KIND_OPTIONS]} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" icon={FilePlus2} onClick={() => setGenerating(true)}>Generate report</Button>
        <span className="text-sm text-subtle">{provider?.configured ? `AI narratives available (${provider.model}; ${provider.calls_last_day} of ${provider.daily_call_limit} provider calls used in the last 24 hours).` : 'AI narratives are off: no provider is configured on the server. Headline digests work without one.'}</span>
      </div>
    </Card>
    {list.loading && <Skeleton className="h-24" />}
    {list.error && <ErrorState title="Reports could not be loaded" error={list.error} onRetry={list.retry} />}
    {list.data && <div className="grid gap-3">
      <p className="m-0 text-sm text-subtle" aria-live="polite">{list.data.total} report{list.data.total === 1 ? '' : 's'}</p>
      <DataTable caption="News reports" columns={columns} rows={items} pageSize={PAGE_SIZE} emptyTitle="No reports yet" emptyText="Generate one now, or wait for the scheduled drafts at 07:00 India time." />
      <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total || 0} onChange={setPage} label="Report pages" />
    </div>}
    <section aria-label="Generation history" className="grid gap-3">
      <h2 className="m-0 text-lg">Generation history</h2>
      <RunsList key={list.data ? `${list.data.total}` : 'runs'} />
    </section>
    {generating && <GenerateDialog categories={categories} sources={sources} provider={provider} onClose={() => setGenerating(false)}
      onCreated={(report) => { setGenerating(false); toast(report.fallback_reason ? { title: 'Draft created as a headline digest', description: report.fallback_reason, tone: 'warning' } : { title: 'Draft created', description: report.title, tone: 'success' }); list.retry(); setOpen(report.id); }} />}
    {open && <ReportDetail reportId={open} provider={provider} onClose={() => setOpen(null)} onChanged={list.retry} />}
  </div>;
}
