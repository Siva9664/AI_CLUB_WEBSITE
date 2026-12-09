import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Archive, ArchiveRestore, Eye, EyeOff, History, Image as ImageIcon, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { formatDateTime } from '../../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Input, Modal, Pagination, RowActions, SearchInput, Select, Skeleton, Tabs, Textarea, Toggle, useToast } from '../../../ui';
import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import { ConfirmDialog } from '../account-shared';
import { errorText, query } from '../api';
import NewsAnalytics from './NewsAnalytics';
import NewsOverview from './NewsOverview';
import NewsReportSchedules from './NewsReportSchedules';
import NewsReportsAdmin from './NewsReportsAdmin';
import NewsReviewQueue from './NewsReviewQueue';
import { RevisionsDialog, StatusPill } from './shared';

const NEWS = '/admin/content/news';
const PAGE_SIZE = 20;
const tabs = (waiting) => [{ value: 'articles', label: 'Articles' }, { value: 'review', label: waiting ? `Needs review (${waiting})` : 'Needs review' }, { value: 'sources', label: 'Sources' },
  { value: 'categories', label: 'Categories' }, { value: 'reports', label: 'Reports' }, { value: 'analytics', label: 'Analytics' }, { value: 'schedules', label: 'Schedules' },
  { value: 'history', label: 'Refresh history' }];
const TAB_KEYS = new Set(['articles', 'review', 'sources', 'categories', 'reports', 'analytics', 'schedules', 'history']);
const RUN_TONE = { success: 'success', partial: 'warning', failed: 'danger', skipped: 'neutral', running: 'info' };
const RUN_MODE = { daily: 'Full research (feeds and news discovery)', incremental: 'Every-30-minute run', manual: 'Refresh all sources', source: 'One source refreshed' };
const splitList = (text) => String(text || '').split(',').map((part) => part.trim()).filter(Boolean);
const FEED_URL = /^https?:\/\/[^\s/]+\.[^\s/]+\S*$/i;

function summarizeRun(run) {
  const results = run.results || [];
  const inserted = results.reduce((sum, item) => sum + (item.inserted || 0), 0);
  const queued = results.reduce((sum, item) => sum + (item.queued || 0), 0);
  const failed = results.filter((item) => item.status === 'failed').length;
  const review = queued ? `, ${queued} for review` : '';
  const archived = run.archived ? `, ${run.archived} archived` : '';
  return `${inserted} new article${inserted === 1 ? '' : 's'}${review}${failed ? `, ${failed} source${failed === 1 ? '' : 's'} failed` : ''}${archived}`;
}

function ArticleForm({ item, categories, onClose, onSaved }) {
  const creating = !item;
  const manual = creating || item.is_manual;
  const [form, setForm] = useState({
    title: item?.title || '', summary: item?.summary || '', body: item?.body || '', category: item?.category || 'ai-news', source_url: item?.original_url || '',
    featured: Boolean(item?.featured), trending: Boolean(item?.trending), tags: (item?.tags || []).join(', '),
    figure: item?.figure ? JSON.stringify(item.figure, null, 2) : '',
  });
  const options = categories.some((option) => option.value === form.category) || !item ? categories
    : [...categories, { value: item.category, label: `${item.category_label} (switched off)` }];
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
    const tags = splitList(form.tags);
    if (tags.some((tag) => tag.length > 40)) { setErrors({ tags: 'Each tag has at most 40 characters.' }); return; }
    const body = { title: form.title.trim(), summary: form.summary.trim(), category: form.category, featured: form.featured, trending: form.trending, tags };
    if (manual) {
      body.body = form.body; body.source_url = form.source_url.trim() || null;
      try { body.figure = form.figure.trim() ? JSON.parse(form.figure) : null; } catch { setErrors({ figure: 'The figure is not valid JSON.' }); return; }
    }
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
      <Select label="Category" value={form.category} options={options} onChange={set('category')} />
      <Input label="Tags" maxLength={400} value={form.tags} error={errors.tags} onChange={set('tags')} hint="Separate tags with commas, for example: Robotics, Research. At most 8." />
      {manual && <Textarea label="Verified data figure (optional, JSON)" rows={6} maxLength={8000} value={form.figure} error={errors.figure} onChange={set('figure')}
        hint={'Shown as an interactive 3D bar chart with its table. Enter only numbers copied from a published source: {"title", "description", "source": {"name", "url"}, "x": {"label", "categories"}, "z": {"label", "categories"}, "value": {"label", "unit"}, "values": [[one row per z category]]}. Needs 2+ categories on both axes.'} />}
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
  const [archived, setArchived] = useState('active');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [history, setHistory] = useState(null);
  const list = useResource(`${NEWS}/items${query({ q: search.trim(), status, category, source, archived, page, page_size: PAGE_SIZE })}`);
  const { retry } = list;
  const items = list.data?.items || [];
  const filtered = Boolean(search.trim() || status || category || source || archived !== 'active');
  const reset = (setter) => (event) => { setter(event.target.value); setPage(1); };

  async function run() {
    const { kind, item } = pending;
    const base = `${NEWS}/items/${encodeURIComponent(item.id)}`;
    if (kind === 'delete') await v1.del(base); else await v1.post(`${base}/${kind}`);
    const done = { delete: 'Article deleted', publish: 'Article published', unpublish: 'Article unpublished', archive: 'Article archived', unarchive: 'Article restored from the archive' };
    toast({ title: done[kind], description: item.title, tone: 'success' });
    setPending(null); retry(); onChanged();
  }
  const columns = [
    { key: 'title', header: 'Article', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.title}</strong>
      <span className="block text-xs text-subtle">{item.category_label}{item.tags?.length ? ` · ${item.tags.map((tag) => `#${tag}`).join(' ')}` : ''}{item.archived ? ' · Archived' : ''}</span></span> },
    { key: 'source', header: 'Source', sortable: false, render: (item) => item.source_name },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <StatusPill status={item.status} /> },
    { key: 'published_at', header: 'Published', sortable: false, render: (item) => (item.published_at ? formatDateTime(item.published_at) : '—') },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <RowActions subject={item.title}
      primary={{ label: 'Edit', icon: Pencil, ariaLabel: `Edit ${item.title}`, onClick: () => setEditor(item) }} items={[
        item.status === 'published'
          ? { label: 'Unpublish', icon: EyeOff, onClick: () => setPending({ kind: 'unpublish', item }) }
          : { label: 'Publish', icon: Eye, onClick: () => setPending({ kind: 'publish', item }) },
        item.archived
          ? { label: 'Restore from archive', icon: ArchiveRestore, onClick: () => setPending({ kind: 'unarchive', item }) }
          : { label: 'Archive', icon: Archive, onClick: () => setPending({ kind: 'archive', item }) },
        { label: 'History', icon: History, onClick: () => setHistory(item) },
        { label: 'Delete', icon: Trash2, danger: true, onClick: () => setPending({ kind: 'delete', item }) },
      ]} /> },
  ];
  const copy = {
    publish: ['Publish this article?', 'Publish', false, 'It appears on the public news page.'],
    unpublish: ['Unpublish this article?', 'Unpublish', true, 'It is removed from the public news page. Collection will not publish it again.'],
    delete: ['Delete this article?', 'Delete article', true, 'It is permanently deleted. A later refresh may collect it again if its source still lists it.'],
    archive: ['Archive this article?', 'Archive', false, 'It leaves the latest news and appears in the public archive. Nothing is deleted.'],
    unarchive: ['Restore this article from the archive?', 'Restore', false, 'It returns to the latest news, and automatic archiving is switched off for it.'],
  };
  const sourceOptions = [{ value: '', label: 'All sources' }, { value: 'manual', label: 'Added manually' }, ...sources.map((item) => ({ value: item.id, label: item.name }))];
  return <div className="grid gap-4">
    <Card className="grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <SearchInput className="sm:col-span-2 lg:col-span-1" label="Search articles" placeholder="Search title or summary" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <Select label="Status" value={status} onChange={reset(setStatus)} options={[{ value: '', label: 'All statuses' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Unpublished' }, { value: 'hidden', label: 'Hidden' }]} />
        <Select label="Category" value={category} onChange={reset(setCategory)} options={[{ value: '', label: 'All categories' }, ...categories]} />
        <Select label="Source" value={source} onChange={reset(setSource)} options={sourceOptions} />
        <Select label="Archive" value={archived} onChange={reset(setArchived)} options={[{ value: 'active', label: 'Current articles' }, { value: 'archived', label: 'Archived articles' }, { value: '', label: 'Current and archived' }]} />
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
    show_images: Boolean(source?.show_images),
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
    const body = { name: form.name.trim(), url: form.url.trim(), homepage: form.homepage.trim() || null, category: form.category, interval_hours: Number(form.interval_hours), attribution: form.attribution.trim() || null, enabled: form.enabled, show_images: form.show_images };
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
      <Toggle label="Publisher permits showing feed images" description="Only switch on when the publisher's terms allow it. Images are copied to this site and re-encoded." checked={form.show_images}
        onChange={(value) => setForm((current) => ({ ...current, show_images: value }))} />
      <div className="grid gap-2 sm:col-span-2">
        <div><Button icon={RefreshCw} loading={testing} onClick={test}>Test feed</Button></div>
        {probe && <div className="rounded-lg bg-surface-2 p-3 text-sm" role="status">
          {probe.ok ? <>
            <p className="m-0 font-medium">The feed works: {probe.items} entr{probe.items === 1 ? 'y' : 'ies'} found.</p>
            <ul className="mb-0 mt-2 grid list-none gap-1 p-0">{probe.sample.map((entry) => <li key={entry.url} className="[overflow-wrap:anywhere]">{entry.title}
              {entry.tags?.length > 0 && <span className="block text-xs text-subtle">{entry.tags.map((tag) => `#${tag}`).join(' ')}{entry.image ? ' · has an image' : ''}</span>}</li>)}</ul>
          </> : <p className="m-0 font-medium text-[var(--danger,#b42318)]">The feed could not be used: {probe.error}</p>}
        </div>}
      </div>
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)] sm:col-span-2" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

function health(item) {
  const state = item.health || {};
  if (state.consecutive_failures > 0) {
    return <span className="block text-xs text-[var(--danger,#b42318)]">{state.consecutive_failures} failed run{state.consecutive_failures === 1 ? '' : 's'} in a row
      {state.next_check_after ? ` · next try after ${formatDateTime(state.next_check_after)}` : ''}</span>;
  }
  return state.last_success_at ? <span className="block text-xs text-subtle">Last success {formatDateTime(state.last_success_at)}</span> : null;
}

function Sources({ sources, categories, reload, onCollected }) {
  const toast = useToast();
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [imageChange, setImageChange] = useState(null);
  const [busy, setBusy] = useState('');
  async function refreshOne(item) {
    setBusy(item.id);
    try {
      const result = await v1.post(`${NEWS}/sources/${encodeURIComponent(item.id)}/collect`);
      const entry = (result.results || [])[0] || {};
      toast(entry.status === 'failed' ? { title: `${item.name} failed`, description: entry.error, tone: 'error' }
        : { title: `${item.name} refreshed`, description: `${entry.inserted || 0} new, ${entry.duplicate || 0} duplicates.`, tone: 'success' });
    } catch (cause) { toast({ title: 'Refresh not started', description: errorText(cause), tone: 'error' }); } finally { setBusy(''); reload(); onCollected(); }
  }
  async function changeImages() {
    await v1.put(`${NEWS}/sources/${encodeURIComponent(imageChange.id)}/images`, { show_images: !imageChange.show_images });
    toast({ title: imageChange.show_images ? 'Images hidden' : 'Images allowed', description: imageChange.name, tone: 'success' });
    setImageChange(null); reload();
  }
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
      return <span className="block [overflow-wrap:anywhere]">{formatDateTime(item.last_run.at)}<span className="block text-xs text-subtle">{result.status === 'failed' ? `Failed: ${result.error}` : result.status === 'skipped' ? 'Skipped' : `${result.inserted || 0} new, ${result.duplicate || 0} duplicates`}</span>{health(item)}</span>;
    } },
    { key: 'item_count', header: 'Articles', sortable: false, render: (item) => item.item_count },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1.5">
      <Button size="sm" aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.name}`} disabled={!item.enabled && !item.verified} onClick={() => toggle(item)}>{item.enabled ? 'Disable' : 'Enable'}</Button>
      {item.enabled && <Button size="sm" icon={RefreshCw} loading={busy === item.id} aria-label={`Refresh ${item.name} now`} onClick={() => refreshOne(item)}>Refresh</Button>}
      {(item.verified || item.custom) && <Button size="sm" icon={ImageIcon} aria-label={`${item.show_images ? 'Hide' : 'Allow'} images from ${item.name}`} onClick={() => setImageChange(item)}>{item.show_images ? 'Hide images' : 'Allow images'}</Button>}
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
    {imageChange && <ConfirmDialog title={imageChange.show_images ? 'Hide images from this source?' : 'Allow images from this source?'} danger={false}
      confirmLabel={imageChange.show_images ? 'Hide images' : 'Allow images'} onClose={() => setImageChange(null)} onConfirm={changeImages}>
      {imageChange.show_images
        ? <p className="m-0">Images from <strong>{imageChange.name}</strong> stop being shown at once.</p>
        : <p className="m-0">Only continue if <strong>{imageChange.name}</strong> permits other sites to show the images in its feed. New articles from this source will then show the publisher's image, copied to this site and re-encoded; article pages are never copied.</p>}
    </ConfirmDialog>}
  </div>;
}

function CategoryForm({ category, onClose, onSaved }) {
  const creating = !category;
  const [form, setForm] = useState({ label: category?.label || '', description: category?.description || '', keywords: (category?.keywords || []).join(', '),
    sort_order: String(category?.sort_order ?? 100), enabled: category ? category.enabled : true });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  async function submit(event) {
    event?.preventDefault();
    const found = {};
    if (form.label.trim().length < 2) found.label = 'Enter a name of at least 2 characters.';
    const order = Number(form.sort_order);
    if (!Number.isInteger(order) || order < 0 || order > 10000) found.sort_order = 'Use a whole number from 0 to 10000.';
    setErrors(found);
    if (Object.keys(found).length) return;
    const body = { label: form.label.trim(), description: form.description.trim() || null, keywords: splitList(form.keywords), sort_order: order, enabled: form.enabled };
    setSaving(true); setFormError('');
    try {
      if (creating) await v1.post(`${NEWS}/categories`, body); else await v1.patch(`${NEWS}/categories/${encodeURIComponent(category.key)}`, body);
      onSaved(creating ? 'Category added' : 'Category saved', body.label);
    } catch (cause) { setFormError(errorText(cause)); setSaving(false); }
  }
  return <Modal open onClose={onClose} size="wide" title={creating ? 'Add news category' : 'Edit news category'}
    description="Keywords sort collected articles into this category: the category whose keywords appear most often in the title, feed categories and summary is chosen."
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Add category' : 'Save changes'}</Button></>}>
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
      <Input label="Name" required maxLength={60} value={form.label} error={errors.label} onChange={set('label')} disabled={category?.builtin}
        hint={category?.builtin ? 'Built-in categories keep their name.' : undefined} />
      <Input label="Order" inputMode="numeric" value={form.sort_order} error={errors.sort_order} onChange={set('sort_order')} hint="Lower numbers come first." />
      <Textarea label="Description (optional)" rows={2} maxLength={300} value={form.description} onChange={set('description')} fieldClassName="sm:col-span-2" />
      <Textarea label="Keywords" rows={2} maxLength={1500} value={form.keywords} onChange={set('keywords')} fieldClassName="sm:col-span-2"
        hint="Separate with commas, for example: satellite, rocket, space station. Leave empty to assign this category only by hand." />
      <Toggle label="Available" description="Offered for new articles and used for automatic sorting." checked={form.enabled} onChange={(value) => setForm((current) => ({ ...current, enabled: value }))} />
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)] sm:col-span-2" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

function Categories({ items, reload }) {
  const toast = useToast();
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [target, setTarget] = useState('');
  const others = items.filter((item) => item.enabled && item.key !== pending?.key).map((item) => ({ value: item.key, label: item.label }));
  async function remove() {
    const inUse = pending.article_count > 0;
    if (inUse && !target) throw new Error('Choose the category that receives its articles.');
    const result = await v1.del(`${NEWS}/categories/${encodeURIComponent(pending.key)}${inUse ? query({ reassign_to: target }) : ''}`);
    toast({ title: 'Category deleted', description: result?.moved_to ? `${result.moved_articles} article(s) moved to ${result.moved_to}.` : pending.label, tone: 'success' });
    setPending(null); setTarget(''); reload();
  }
  const columns = [
    { key: 'label', header: 'Category', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.label}</strong>
      {item.description && <span className="block text-xs text-subtle">{item.description}</span>}</span> },
    { key: 'type', header: 'Type', sortable: false, render: (item) => <Badge tone={item.builtin ? 'neutral' : 'info'}>{item.builtin ? 'Built-in' : 'Added by an administrator'}</Badge> },
    { key: 'enabled', header: 'Status', sortable: false, render: (item) => <Badge tone={item.enabled ? 'success' : 'neutral'}>{item.enabled ? 'Available' : 'Switched off'}</Badge> },
    { key: 'keywords', header: 'Keywords', sortable: false, render: (item) => <span className="text-sm [overflow-wrap:anywhere]">{item.keywords.length ? item.keywords.join(', ') : '—'}</span> },
    { key: 'article_count', header: 'Articles', sortable: false, render: (item) => item.article_count },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1.5">
      <Button size="sm" icon={Pencil} aria-label={`Edit ${item.label}`} onClick={() => setEditor(item)}>Edit</Button>
      {!item.builtin && <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${item.label}`} onClick={() => { setTarget(''); setPending(item); }}>Delete</Button>}
    </div> },
  ];
  return <div className="grid gap-4">
    <div><Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>Add category</Button></div>
    <DataTable caption="News categories" columns={columns} rows={items.map((item) => ({ ...item, id: item.key }))} pageSize={50} emptyTitle="No categories" />
    {editor && <CategoryForm category={editor === 'new' ? null : editor} onClose={() => setEditor(null)}
      onSaved={(title, label) => { setEditor(null); toast({ title, description: label, tone: 'success' }); reload(); }} />}
    {pending && <ConfirmDialog title="Delete this category?" confirmLabel="Delete category" onClose={() => setPending(null)} onConfirm={remove}>
      {pending.article_count > 0 ? <>
        <p className="m-0"><strong>{pending.label}</strong> has {pending.article_count} article{pending.article_count === 1 ? '' : 's'}. They and any sources using it move to the category you choose.</p>
        <Select label="Move articles to" value={target} onChange={(event) => setTarget(event.target.value)} options={[{ value: '', label: 'Choose a category' }, ...others]} />
      </> : <p className="m-0"><strong>{pending.label}</strong> is not used by any article and is removed.</p>}
    </ConfirmDialog>}
  </div>;
}

function RunHistory({ runs, total, page, onPage }) {
  if (!runs.length) return <Card className="p-4 text-sm text-muted">No refreshes yet. Collection runs every 30 minutes and in full every day at 06:00 India time, or on demand with Refresh all sources or Research news now.</Card>;
  return <div className="grid gap-3">
    <ul className="m-0 grid list-none gap-3 p-0">
      {runs.map((run) => <li key={run.id}><Card className="grid gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={RUN_TONE[run.status] || 'neutral'}>{run.status}</Badge>
          <strong>{formatDateTime(run.started_at)}</strong>
          <span className="text-sm text-subtle">{RUN_MODE[run.mode] || 'Run'}{run.trigger_type === 'admin' && run.actor_name ? ` by ${run.actor_name}` : run.trigger_type === 'cron' ? ' (external scheduler)' : ''} · {summarizeRun(run)}</span>
        </div>
        {(run.results || []).length > 0 && <ul className="m-0 grid list-none gap-1 p-0 text-sm">
          {run.results.map((result, index) => <li key={`${result.source_id || index}`} className="[overflow-wrap:anywhere]">
            <strong>{result.source_id || 'Run'}</strong>: {result.status === 'failed' || !result.status ? <span className="text-[var(--danger,#b42318)]">{result.error || 'Failed'}</span>
              : result.status === 'skipped' ? `skipped (${result.reason})` : `${result.fetched} fetched, ${result.inserted} new, ${result.queued ? `${result.queued} for review, ` : ''}${result.duplicate} duplicates, ${result.rejected} rejected${result.images ? `, ${result.images} images` : ''}${result.attempts > 1 ? ` (after ${result.attempts} attempts)` : ''}`}
          </li>)}
        </ul>}
      </Card></li>)}
    </ul>
    <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={onPage} label="History pages" />
  </div>;
}

export default function NewsAdminPage() {
  const toast = useToast();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const segment = pathname.replace(/^\/admin\/news\/?/, '').split('/')[0];
  const tab = TAB_KEYS.has(segment) ? segment : 'articles';
  // Each section has its own address (/admin/news/reports …), so it can be bookmarked and survives a reload.
  const setTab = (value) => navigate(value === 'articles' ? '/admin/news' : `/admin/news/${value}`);
  const [runPage, setRunPage] = useState(1);
  const [running, setRunning] = useState('');
  const overview = useResource(`${NEWS}/overview`);
  const { retry: reloadOverview } = overview;
  const categoriesData = useResource(`${NEWS}/categories`);
  const sources = useResource(`${NEWS}/sources`);
  const runs = useResource(`${NEWS}/runs${query({ page: runPage, page_size: PAGE_SIZE })}`);
  const categoryItems = categoriesData.data?.items || [];
  const categories = categoryItems.filter((item) => item.enabled !== false).map((item) => ({ value: item.key, label: item.label }));
  const { retry: reloadCategories } = categoriesData;
  const sourceItems = (sources.data?.items || []).map((item) => ({ ...item, category_key: String(item.category || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') }));
  const { retry: reloadSources } = sources;
  const { retry: reloadRuns } = runs;
  const domains = useResource(`${NEWS}/discovery/domains`);
  const { retry: reloadDomains } = domains;
  const waiting = domains.data?.pending || 0;

  function changed() { reloadSources(); reloadRuns(); reloadDomains(); reloadOverview(); }

  // refresh: sources whose polling interval has passed; research: the full daily run now, with news discovery.
  async function collect(mode) {
    const research = mode === 'research';
    setRunning(mode);
    try {
      const result = await v1.post(`${NEWS}/collect`, { mode });
      const inserted = (result.results || []).reduce((sum, item) => sum + (item.inserted || 0), 0);
      const failed = (result.results || []).filter((item) => item.status === 'failed').length;
      const queued = (result.results || []).reduce((sum, item) => sum + (item.queued || 0), 0);
      const label = research ? 'Research' : 'Refresh';
      toast({ title: failed ? `${label} finished with errors` : `${label} finished`, description: `${inserted} new article${inserted === 1 ? '' : 's'}${queued ? `, ${queued} for review` : ''}${failed ? `, ${failed} source${failed === 1 ? '' : 's'} failed` : ''}.`, tone: failed ? 'warning' : 'success' });
    } catch (cause) { toast({ title: research ? 'Research not started' : 'Refresh not started', description: errorText(cause), tone: 'error' }); } finally { setRunning(''); changed(); }
  }

  return <PortalShell section="News">
    <PortalHeading eyebrow="Content" title="News" description="Technology news (AI, cybersecurity, cloud, software, data science, robotics and IoT, semiconductors and VLSI, AR and VR) is collected from reviewed sources every 30 minutes (each source keeps its own minimum interval) and in full every day at 06:00 India time, then published automatically. Each morning a search also finds news worldwide: articles from allowlisted publishers, or confirmed by two of them, are published; the rest wait in Needs review. Articles are archived after 90 days, never deleted automatically. You can edit, unpublish, archive or delete any article."
      actions={<>
        <Button icon={RefreshCw} loading={running === 'refresh'} disabled={Boolean(running)} onClick={() => collect('refresh')}>Refresh all sources</Button>
        <Button variant="primary" icon={Search} loading={running === 'research'} disabled={Boolean(running)} onClick={() => collect('research')}>Research news now</Button>
      </>} />
    <NewsOverview overview={overview} />
    <div className="mb-4"><Tabs items={tabs(waiting)} value={tab} onChange={setTab} label="News sections" asFilter /></div>
    {tab === 'articles' && <Articles categories={categories} sources={sourceItems} onChanged={() => { reloadSources(); reloadOverview(); }} />}
    {tab === 'review' && <NewsReviewQueue domains={domains} onChanged={() => { reloadDomains(); reloadOverview(); }} />}
    {tab === 'sources' && (sources.loading ? <Skeleton className="h-24" /> : sources.error ? <ErrorState title="Sources could not be loaded" error={sources.error} onRetry={reloadSources} />
      : <Sources sources={sourceItems} categories={categories} reload={() => { reloadSources(); reloadOverview(); }} onCollected={() => { reloadRuns(); reloadOverview(); }} />)}
    {tab === 'categories' && (categoriesData.loading ? <Skeleton className="h-24" /> : categoriesData.error ? <ErrorState title="Categories could not be loaded" error={categoriesData.error} onRetry={reloadCategories} />
      : <Categories items={categoryItems} reload={reloadCategories} />)}
    {tab === 'reports' && <NewsReportsAdmin categories={categories} sources={sourceItems} />}
    {tab === 'analytics' && <NewsAnalytics />}
    {tab === 'schedules' && <NewsReportSchedules overview={overview} />}
    {tab === 'history' && (runs.loading ? <Skeleton className="h-24" /> : runs.error ? <ErrorState title="History could not be loaded" error={runs.error} onRetry={reloadRuns} />
      : <RunHistory runs={runs.data?.items || []} total={runs.data?.total || 0} page={runPage} onPage={setRunPage} />)}
  </PortalShell>;
}
