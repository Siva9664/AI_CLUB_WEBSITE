import { useState } from 'react';
import { Eye, EyeOff, History, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { formatDateTime } from '../../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Input, Modal, Pagination, SearchInput, Select, Skeleton, Tabs, Textarea, Toggle, useToast } from '../../../ui';
import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import { ConfirmDialog } from '../account-shared';
import { errorText, query } from '../api';
import { RevisionsDialog, StatusPill } from './shared';

const NEWS = '/admin/content/news';
const PAGE_SIZE = 20;
const TABS = [{ value: 'articles', label: 'Articles' }, { value: 'sources', label: 'Sources' }, { value: 'history', label: 'Refresh history' }];
const RUN_TONE = { success: 'success', partial: 'warning', failed: 'danger', skipped: 'neutral', running: 'info' };
const FEED_URL = /^https?:\/\/[^\s/]+\.[^\s/]+\S*$/i;

function summarizeRun(run) {
  const results = run.results || [];
  const inserted = results.reduce((sum, item) => sum + (item.inserted || 0), 0);
  const failed = results.filter((item) => item.status === 'failed').length;
  return `${inserted} new article${inserted === 1 ? '' : 's'}${failed ? `, ${failed} source${failed === 1 ? '' : 's'} failed` : ''}`;
}

function ArticleForm({ item, categories, onClose, onSaved }) {
  const creating = !item;
  const manual = creating || item.is_manual;
  const [form, setForm] = useState({
    title: item?.title || '', summary: item?.summary || '', body: item?.body || '', category: item?.category || 'ai-news', source_url: item?.original_url || '',
    featured: Boolean(item?.featured), trending: Boolean(item?.trending),
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  async function submit(event) {
    event?.preventDefault();
    const found = {};
    if (!form.title.trim()) found.title = 'Enter a title.';
    if (manual && form.source_url.trim() && !/^https:\/\/\S+$/.test(form.source_url.trim())) found.source_url = 'Enter a link starting with https://.';
    setErrors(found);
    if (Object.keys(found).length) return;
    const body = { title: form.title.trim(), summary: form.summary.trim(), category: form.category, featured: form.featured, trending: form.trending };
    if (manual) { body.body = form.body; body.source_url = form.source_url.trim() || null; }
    setSaving(true); setFormError('');
    try {
      if (creating) await v1.post(`${NEWS}/items`, body); else await v1.patch(`${NEWS}/items/${encodeURIComponent(item.id)}`, body);
      onSaved(creating);
    } catch (cause) { setFormError(errorText(cause)); setSaving(false); }
  }
  return <Modal open onClose={onClose} size="wide" title={creating ? 'Add article' : 'Edit article'}
    description={manual ? undefined : 'Collected articles keep their original link and carry only a short summary.'}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Create article' : 'Save changes'}</Button></>}>
    <form className="grid gap-4" onSubmit={submit} noValidate>
      <Input label="Title" required maxLength={220} value={form.title} error={errors.title} onChange={set('title')} />
      <Textarea label="Summary" rows={3} maxLength={600} value={form.summary} onChange={set('summary')} />
      {manual && <Textarea label="Text" rows={5} maxLength={10000} value={form.body} onChange={set('body')} />}
      <Select label="Category" value={form.category} options={categories} onChange={set('category')} />
      {manual && <Input label="Original link" type="url" maxLength={2000} value={form.source_url} error={errors.source_url} onChange={set('source_url')} hint="Must start with https://" />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Toggle label="Featured" checked={form.featured} onChange={(value) => setForm((current) => ({ ...current, featured: value }))} />
        <Toggle label="Trending" checked={form.trending} onChange={(value) => setForm((current) => ({ ...current, trending: value }))} />
      </div>
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

function Articles({ categories, sources, onChanged }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [category, setCategory] = useState('');
  const [source, setSource] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [history, setHistory] = useState(null);
  const list = useResource(`${NEWS}/items${query({ q: search.trim(), status, category, source, page, page_size: PAGE_SIZE })}`);
  const { retry } = list;
  const items = list.data?.items || [];
  const filtered = Boolean(search.trim() || status || category || source);
  const reset = (setter) => (event) => { setter(event.target.value); setPage(1); };

  async function run() {
    const { kind, item } = pending;
    const base = `${NEWS}/items/${encodeURIComponent(item.id)}`;
    if (kind === 'delete') await v1.del(base); else await v1.post(`${base}/${kind}`);
    toast({ title: kind === 'delete' ? 'Article deleted' : kind === 'publish' ? 'Article published' : 'Article unpublished', description: item.title, tone: 'success' });
    setPending(null); retry(); onChanged();
  }
  const columns = [
    { key: 'title', header: 'Article', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.title}</strong><span className="block text-xs text-subtle">{item.category_label}</span></span> },
    { key: 'source', header: 'Source', sortable: false, render: (item) => item.source_name },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <StatusPill status={item.status} /> },
    { key: 'published_at', header: 'Published', sortable: false, render: (item) => (item.published_at ? formatDateTime(item.published_at) : '—') },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1.5">
      <Button size="sm" icon={Pencil} aria-label={`Edit ${item.title}`} onClick={() => setEditor(item)}>Edit</Button>
      {item.status === 'published'
        ? <Button size="sm" icon={EyeOff} aria-label={`Unpublish ${item.title}`} onClick={() => setPending({ kind: 'unpublish', item })}>Unpublish</Button>
        : <Button size="sm" icon={Eye} aria-label={`Publish ${item.title}`} onClick={() => setPending({ kind: 'publish', item })}>Publish</Button>}
      <Button size="sm" icon={History} aria-label={`History of ${item.title}`} onClick={() => setHistory(item)}>History</Button>
      <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${item.title}`} onClick={() => setPending({ kind: 'delete', item })}>Delete</Button>
    </div> },
  ];
  const copy = {
    publish: ['Publish this article?', 'Publish', false, 'It appears on the public news page.'],
    unpublish: ['Unpublish this article?', 'Unpublish', true, 'It is removed from the public news page. Collection will not publish it again.'],
    delete: ['Delete this article?', 'Delete article', true, 'It is permanently deleted. A later refresh may collect it again if its source still lists it.'],
  };
  const sourceOptions = [{ value: '', label: 'All sources' }, { value: 'manual', label: 'Added manually' }, ...sources.map((item) => ({ value: item.id, label: item.name }))];
  return <div className="grid gap-4">
    <Card className="grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput className="sm:col-span-2" label="Search articles" placeholder="Search title or summary" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <Select label="Status" value={status} onChange={reset(setStatus)} options={[{ value: '', label: 'All statuses' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Unpublished' }, { value: 'hidden', label: 'Hidden' }]} />
        <Select label="Category" value={category} onChange={reset(setCategory)} options={[{ value: '', label: 'All categories' }, ...categories]} />
        <Select label="Source" value={source} onChange={reset(setSource)} options={sourceOptions} />
      </div>
      <div><Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>Add article</Button></div>
    </Card>
    {list.loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {list.error && <ErrorState title="Articles could not be loaded" error={list.error} onRetry={retry} />}
    {list.data && <div className="grid gap-3">
      <p className="m-0 text-sm text-subtle" aria-live="polite">{list.data.total} article{list.data.total === 1 ? '' : 's'}{filtered ? ' match the filters' : ''}</p>
      <DataTable caption="News articles" columns={columns} rows={items} pageSize={PAGE_SIZE} emptyTitle={filtered ? 'No articles match' : 'No articles yet'}
        emptyText={filtered ? 'Try different filters.' : 'Enable a source and refresh, or add an article manually.'} />
      <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total || 0} onChange={setPage} label="Article pages" />
    </div>}
    {editor && <ArticleForm item={editor === 'new' ? null : editor} categories={categories} onClose={() => setEditor(null)}
      onSaved={(created) => { setEditor(null); toast({ title: created ? 'Article created as a draft' : 'Article saved', tone: 'success' }); retry(); onChanged(); }} />}
    {pending && <ConfirmDialog title={copy[pending.kind][0]} confirmLabel={copy[pending.kind][1]} danger={copy[pending.kind][2]} onClose={() => setPending(null)} onConfirm={run}>
      <p className="m-0"><strong>{pending.item.title}</strong>. {copy[pending.kind][3]}</p>
    </ConfirmDialog>}
    {history && <RevisionsDialog path={`${NEWS}/items/${encodeURIComponent(history.id)}`} name={history.title} onClose={() => setHistory(null)}
      onRestored={() => { setHistory(null); retry(); toast({ title: 'Revision restored', tone: 'success' }); }} />}
  </div>;
}

function SourceForm({ source, categories, onClose, onSaved }) {
  const toast = useToast();
  const creating = !source;
  const [form, setForm] = useState({
    name: source?.name || '', url: source?.url || '', homepage: source?.homepage || '', category: source ? source.category_key || 'ai-news' : 'ai-news',
    interval_hours: String(source?.interval_hours || 6), attribution: source?.attribution || '', enabled: source ? source.enabled : true,
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [probe, setProbe] = useState(null);
  const [testing, setTesting] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  function check() {
    const found = {};
    if (form.name.trim().length < 2) found.name = 'Enter a name.';
    if (!FEED_URL.test(form.url.trim())) found.url = 'Enter an http:// or https:// feed address on a public domain.';
    if (form.homepage.trim() && !FEED_URL.test(form.homepage.trim())) found.homepage = 'Enter an http:// or https:// address.';
    const hours = Number(form.interval_hours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) found.interval_hours = 'Use a whole number of hours from 1 to 168.';
    setErrors(found);
    return Object.keys(found).length === 0;
  }
  async function test() {
    if (!FEED_URL.test(form.url.trim())) { setErrors({ url: 'Enter an http:// or https:// feed address on a public domain.' }); return; }
    setTesting(true); setProbe(null); setFormError('');
    try { setProbe(await v1.post(`${NEWS}/sources/test`, { url: form.url.trim() })); } catch (cause) { setFormError(errorText(cause)); } finally { setTesting(false); }
  }
  async function submit(event) {
    event?.preventDefault();
    if (!check()) return;
    const body = { name: form.name.trim(), url: form.url.trim(), homepage: form.homepage.trim() || null, category: form.category, interval_hours: Number(form.interval_hours), attribution: form.attribution.trim() || null, enabled: form.enabled };
    setSaving(true); setFormError('');
    try {
      if (creating) await v1.post(`${NEWS}/sources`, body); else await v1.patch(`${NEWS}/sources/${encodeURIComponent(source.id)}`, body);
      toast({ title: creating ? 'Source added' : 'Source saved', description: body.name, tone: 'success' });
      onSaved();
    } catch (cause) { setFormError(errorText(cause)); setSaving(false); }
  }
  return <Modal open onClose={onClose} size="wide" title={creating ? 'Add news source' : 'Edit news source'} description="RSS or Atom feeds only. Only titles, short summaries, attribution and the original link are kept."
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Add source' : 'Save changes'}</Button></>}>
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
      <Input label="Name" required maxLength={100} value={form.name} error={errors.name} onChange={set('name')} />
      <Select label="Category" value={form.category} options={categories} onChange={set('category')} />
      <Input label="Feed address" required type="url" maxLength={500} value={form.url} error={errors.url} onChange={set('url')} fieldClassName="sm:col-span-2"
        hint="Public http:// or https:// RSS/Atom address. Private and local addresses are refused." />
      <Input label="Website (optional)" type="url" maxLength={500} value={form.homepage} error={errors.homepage} onChange={set('homepage')} />
      <Input label="Attribution (optional)" maxLength={200} value={form.attribution} onChange={set('attribution')} hint="Shown with each article. Defaults to the source name." />
      <Input label="Minimum hours between checks" inputMode="numeric" value={form.interval_hours} error={errors.interval_hours} onChange={set('interval_hours')} />
      <Toggle label="Enabled" description="Collect from this source on every refresh." checked={form.enabled} onChange={(value) => setForm((current) => ({ ...current, enabled: value }))} />
      <div className="grid gap-2 sm:col-span-2">
        <div><Button icon={RefreshCw} loading={testing} onClick={test}>Test feed</Button></div>
        {probe && <div className="rounded-lg bg-surface-2 p-3 text-sm" role="status">
          {probe.ok ? <>
            <p className="m-0 font-medium">The feed works: {probe.items} entr{probe.items === 1 ? 'y' : 'ies'} found.</p>
            <ul className="mb-0 mt-2 grid list-none gap-1 p-0">{probe.sample.map((entry) => <li key={entry.url} className="[overflow-wrap:anywhere]">{entry.title}</li>)}</ul>
          </> : <p className="m-0 font-medium text-[var(--danger,#b42318)]">The feed could not be used: {probe.error}</p>}
        </div>}
      </div>
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)] sm:col-span-2" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

function Sources({ sources, categories, reload }) {
  const toast = useToast();
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  async function toggle(item) {
    try { await v1.put(`${NEWS}/sources/${encodeURIComponent(item.id)}`, { enabled: !item.enabled }); toast({ title: item.enabled ? 'Source disabled' : 'Source enabled', description: item.name, tone: 'success' }); reload(); }
    catch (cause) { toast({ title: 'Source not changed', description: errorText(cause), tone: 'error' }); }
  }
  async function remove() {
    await v1.del(`${NEWS}/sources/${encodeURIComponent(pending.id)}`);
    toast({ title: 'Source deleted', description: pending.name, tone: 'success' });
    setPending(null); reload();
  }
  const columns = [
    { key: 'name', header: 'Source', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.name}</strong><span className="block text-xs text-subtle">{item.url || 'No feed address'}</span></span> },
    { key: 'type', header: 'Type', sortable: false, render: (item) => <Badge tone={item.custom ? 'info' : 'neutral'}>{item.custom ? 'Added by an administrator' : item.verified ? 'Reviewed' : 'Not reviewed'}</Badge> },
    { key: 'enabled', header: 'Status', sortable: false, render: (item) => <Badge tone={item.enabled ? 'success' : 'neutral'}>{item.enabled ? 'Enabled' : 'Disabled'}</Badge> },
    { key: 'last_run', header: 'Last result', sortable: false, render: (item) => {
      const result = item.last_run?.result;
      if (!result) return 'Never collected';
      return <span className="block [overflow-wrap:anywhere]">{formatDateTime(item.last_run.at)}<span className="block text-xs text-subtle">{result.status === 'failed' ? `Failed: ${result.error}` : result.status === 'skipped' ? 'Skipped' : `${result.inserted || 0} new, ${result.duplicate || 0} duplicates`}</span></span>;
    } },
    { key: 'item_count', header: 'Articles', sortable: false, render: (item) => item.item_count },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1.5">
      <Button size="sm" aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.name}`} disabled={!item.enabled && !item.verified} onClick={() => toggle(item)}>{item.enabled ? 'Disable' : 'Enable'}</Button>
      {item.custom && <Button size="sm" icon={Pencil} aria-label={`Edit ${item.name}`} onClick={() => setEditor(item)}>Edit</Button>}
      {item.custom && <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${item.name}`} onClick={() => setPending(item)}>Delete</Button>}
    </div> },
  ];
  return <div className="grid gap-4">
    <div><Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>Add source</Button></div>
    <DataTable caption="News sources" columns={columns} rows={sources} pageSize={50} emptyTitle="No sources" />
    {editor && <SourceForm source={editor === 'new' ? null : editor} categories={categories} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); reload(); }} />}
    {pending && <ConfirmDialog title="Delete this source?" confirmLabel="Delete source" onClose={() => setPending(null)} onConfirm={remove}>
      <p className="m-0"><strong>{pending.name}</strong> is removed. A source that already has collected articles cannot be deleted; disable it instead.</p>
    </ConfirmDialog>}
  </div>;
}

function RunHistory({ runs, total, page, onPage }) {
  if (!runs.length) return <Card className="p-4 text-sm text-muted">No refreshes yet. Collection runs every day at 06:00 India time, or on demand with Refresh now.</Card>;
  return <div className="grid gap-3">
    <ul className="m-0 grid list-none gap-3 p-0">
      {runs.map((run) => <li key={run.id}><Card className="grid gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={RUN_TONE[run.status] || 'neutral'}>{run.status}</Badge>
          <strong>{formatDateTime(run.started_at)}</strong>
          <span className="text-sm text-subtle">{run.trigger_type === 'admin' ? `Manual${run.actor_name ? ` by ${run.actor_name}` : ''}` : 'Scheduled'} · {summarizeRun(run)}</span>
        </div>
        {(run.results || []).length > 0 && <ul className="m-0 grid list-none gap-1 p-0 text-sm">
          {run.results.map((result, index) => <li key={`${result.source_id || index}`} className="[overflow-wrap:anywhere]">
            <strong>{result.source_id || 'Run'}</strong>: {result.status === 'failed' || !result.status ? <span className="text-[var(--danger,#b42318)]">{result.error || 'Failed'}</span>
              : result.status === 'skipped' ? `skipped (${result.reason})` : `${result.fetched} fetched, ${result.inserted} new, ${result.duplicate} duplicates, ${result.rejected} rejected`}
          </li>)}
        </ul>}
      </Card></li>)}
    </ul>
    <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={onPage} label="History pages" />
  </div>;
}

export default function NewsAdminPage() {
  const toast = useToast();
  const [tab, setTab] = useState('articles');
  const [runPage, setRunPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);
  const categoriesData = useResource(`${NEWS}/categories`);
  const sources = useResource(`${NEWS}/sources`);
  const runs = useResource(`${NEWS}/runs${query({ page: runPage, page_size: PAGE_SIZE })}`);
  const categories = (categoriesData.data?.items || []).map((item) => ({ value: item.key, label: item.label }));
  const sourceItems = (sources.data?.items || []).map((item) => ({ ...item, category_key: String(item.category || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }));
  const { retry: reloadSources } = sources;
  const { retry: reloadRuns } = runs;

  async function refresh() {
    setRefreshing(true);
    try {
      const result = await v1.post(`${NEWS}/collect`);
      const inserted = (result.results || []).reduce((sum, item) => sum + (item.inserted || 0), 0);
      const failed = (result.results || []).filter((item) => item.status === 'failed').length;
      toast({ title: failed ? 'Refresh finished with errors' : 'Refresh finished', description: `${inserted} new article${inserted === 1 ? '' : 's'}${failed ? `, ${failed} source${failed === 1 ? '' : 's'} failed` : ''}.`, tone: failed ? 'warning' : 'success' });
    } catch (cause) { toast({ title: 'Refresh not started', description: errorText(cause), tone: 'error' }); } finally { setRefreshing(false); reloadSources(); reloadRuns(); }
  }

  return <PortalShell section="News">
    <PortalHeading eyebrow="Content" title="News" description="Articles are collected every day at 06:00 India time and published automatically. You can edit, unpublish or delete any article."
      actions={<Button variant="primary" icon={RefreshCw} loading={refreshing} onClick={refresh}>Refresh now</Button>} />
    <div className="mb-4"><Tabs items={TABS} value={tab} onChange={setTab} label="News sections" asFilter /></div>
    {tab === 'articles' && <Articles categories={categories} sources={sourceItems} onChanged={reloadSources} />}
    {tab === 'sources' && (sources.loading ? <Skeleton className="h-24" /> : sources.error ? <ErrorState title="Sources could not be loaded" error={sources.error} onRetry={reloadSources} />
      : <Sources sources={sourceItems} categories={categories} reload={reloadSources} />)}
    {tab === 'history' && (runs.loading ? <Skeleton className="h-24" /> : runs.error ? <ErrorState title="History could not be loaded" error={runs.error} onRetry={reloadRuns} />
      : <RunHistory runs={runs.data?.items || []} total={runs.data?.total || 0} page={runPage} onPage={setRunPage} />)}
  </PortalShell>;
}
