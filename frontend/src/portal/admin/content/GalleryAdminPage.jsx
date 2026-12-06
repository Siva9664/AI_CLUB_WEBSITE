import { useRef, useState } from 'react';
import { Archive, ArrowDown, ArrowUp, Eye, EyeOff, FileUp, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { Badge, Button, Card, DataTable, ErrorState, Input, Modal, Pagination, SearchInput, Select, Skeleton, Tabs, Textarea, Toggle, useToast } from '../../../ui';
import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import { ConfirmDialog } from '../account-shared';
import { errorText, query } from '../api';
import EntityManager from './EntityManager';
import { VISIBILITY_LABEL, VISIBILITY_OPTIONS } from './form-utils';
import { RevisionsDialog, StatusPill } from './shared';

const ITEMS = '/admin/content/gallery-items';
const PAGE_SIZE = 24;
const ALBUM_FIELDS = [
  { key: 'title', label: 'Album title', type: 'text', required: true, maxLength: 180 },
  { key: 'kind', label: 'Kind', type: 'select', default: 'general', options: [{ value: 'general', label: 'General' }, { value: 'event', label: 'Event' }, { value: 'achievement', label: 'Achievement' }] },
  { key: 'event_date', label: 'Date', type: 'date', nullable: true },
  { key: 'visibility', label: 'Visibility', type: 'select', default: 'BOTH', options: VISIBILITY_OPTIONS },
  { key: 'description', label: 'Description', type: 'textarea', maxLength: 5000, rows: 3, wide: true },
  { key: 'cover_file_id', label: 'Cover image', type: 'image' },
];
const ALBUM_COLUMNS = [
  { key: 'visibility', header: 'Audience', sortable: false, render: (item) => VISIBILITY_LABEL[item.visibility] || item.visibility },
  { key: 'item_count', header: 'Items', sortable: false, render: (item) => item.item_count ?? 0 },
];
const TYPE_OPTIONS = [{ value: 'photo', label: 'Photo' }, { value: 'video', label: 'Video (upload)' }, { value: 'external_video', label: 'Video (YouTube or Vimeo link)' }];

function ItemForm({ item, albums, defaultAlbum, onClose, onSaved }) {
  const creating = !item;
  const picker = useRef(null);
  const [form, setForm] = useState({
    album_id: item?.album_id || defaultAlbum || '', media_type: item?.media_type || 'photo', title: item?.title || '', alt_text: item?.alt_text || '', caption: item?.caption || '',
    description: item?.description || '', event_date: item?.event_date || '', credit: item?.credit || '', visibility: item?.visibility || 'BOTH', featured: Boolean(item?.featured),
    external_url: item?.external_url || '', file_id: null, file_name: '',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true); setFormError('');
    try {
      const body = new FormData();
      body.append('file', file);
      const stored = await v1.post('/admin/content/media', body);
      const wanted = form.media_type === 'photo' ? 'image' : 'video';
      if (stored.kind !== wanted) throw new Error(`Choose ${wanted === 'image' ? 'an image' : 'a video'} file.`);
      setForm((current) => ({ ...current, file_id: stored.id, file_name: stored.original_name }));
    } catch (cause) { setFormError(errorText(cause)); } finally { setUploading(false); }
  }
  async function submit(event) {
    event?.preventDefault();
    const found = {};
    if (!form.title.trim()) found.title = 'Enter a title.';
    if (!form.alt_text.trim()) found.alt_text = 'Describe the media for people who cannot see it.';
    if (creating && form.media_type !== 'external_video' && !form.file_id) found.file = 'Upload a file first.';
    if (form.media_type === 'external_video' && !/^https:\/\/\S+$/.test(form.external_url.trim())) found.external_url = 'Enter the https:// link of the video.';
    setErrors(found);
    if (Object.keys(found).length) return;
    const body = {
      album_id: form.album_id || null, title: form.title.trim(), alt_text: form.alt_text.trim(), caption: form.caption.trim(), description: form.description.trim(),
      event_date: form.event_date || null, credit: form.credit.trim(), visibility: form.visibility, featured: form.featured,
    };
    if (form.media_type === 'external_video') body.external_url = form.external_url.trim();
    setSaving(true); setFormError('');
    try {
      if (creating) await v1.post(ITEMS, { ...body, media_type: form.media_type, ...(form.file_id ? { file_id: form.file_id } : {}) });
      else await v1.patch(`${ITEMS}/${encodeURIComponent(item.id)}`, body);
      onSaved(creating);
    } catch (cause) { setFormError(errorText(cause)); setSaving(false); }
  }
  return <Modal open onClose={onClose} size="wide" title={creating ? 'Add to gallery' : 'Edit gallery item'}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Add item' : 'Save changes'}</Button></>}>
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
      {creating && <Select label="Type" value={form.media_type} options={TYPE_OPTIONS} onChange={(event) => setForm((current) => ({ ...current, media_type: event.target.value, file_id: null, file_name: '' }))} />}
      <Select label="Album" value={form.album_id} onChange={set('album_id')} options={[{ value: '', label: 'No album' }, ...albums.map((album) => ({ value: album.id, label: album.title }))]} />
      {creating && form.media_type !== 'external_video' && <div className="ui-field sm:col-span-2">
        <span className="ui-label">{form.media_type === 'photo' ? 'Photo' : 'Video'} file<span className="ui-required" aria-hidden="true">*</span></span>
        <input ref={picker} type="file" className="sr-only" aria-label="Media file" accept={form.media_type === 'photo' ? 'image/*' : 'video/*'} onChange={upload} />
        <div className="flex flex-wrap items-center gap-3"><Button size="sm" icon={FileUp} loading={uploading} onClick={() => picker.current?.click()}>{form.file_id ? 'Choose another file' : 'Choose file'}</Button>
          {form.file_name && <span className="text-sm [overflow-wrap:anywhere]">{form.file_name}</span>}</div>
        {errors.file && <p className="ui-error m-0" role="alert">{errors.file}</p>}
      </div>}
      {form.media_type === 'external_video' && <Input label="Video link" required type="url" value={form.external_url} error={errors.external_url} onChange={set('external_url')} fieldClassName="sm:col-span-2" hint="YouTube or Vimeo https:// link" />}
      <Input label="Title" required maxLength={200} value={form.title} error={errors.title} onChange={set('title')} />
      <Input label="Alternative text" required maxLength={300} value={form.alt_text} error={errors.alt_text} onChange={set('alt_text')} />
      <Input label="Caption" maxLength={1000} value={form.caption} onChange={set('caption')} fieldClassName="sm:col-span-2" />
      <Textarea label="Description" rows={3} maxLength={5000} value={form.description} onChange={set('description')} fieldClassName="sm:col-span-2" />
      <Input label="Date" type="date" value={form.event_date || ''} onChange={set('event_date')} />
      <Input label="Credit" maxLength={200} value={form.credit} onChange={set('credit')} />
      <Select label="Visibility" value={form.visibility} options={VISIBILITY_OPTIONS} onChange={set('visibility')} />
      <Toggle label="Featured" checked={form.featured} onChange={(value) => setForm((current) => ({ ...current, featured: value }))} />
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)] sm:col-span-2" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

function Items({ albums }) {
  const toast = useToast();
  const replacer = useRef(null);
  const [album, setAlbum] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [history, setHistory] = useState(null);
  const [replacing, setReplacing] = useState(null);
  const canOrder = Boolean(album) && !search.trim() && !status;
  const list = useResource(`${ITEMS}${query({ album_id: album, q: search.trim(), status, page, page_size: canOrder ? 100 : PAGE_SIZE })}`);
  const { retry } = list;
  const items = list.data?.items || [];
  const filtered = Boolean(album || search.trim() || status);

  async function run() {
    const { kind, item } = pending;
    const base = `${ITEMS}/${encodeURIComponent(item.id)}`;
    if (kind === 'delete') await v1.del(base); else await v1.post(base + '/' + kind, kind === 'publish' ? {} : undefined);
    toast({ title: kind === 'delete' ? 'Item deleted' : `Item ${kind === 'publish' ? 'published' : kind === 'unpublish' ? 'unpublished' : 'archived'}`, description: item.title, tone: 'success' });
    setPending(null); retry();
  }
  async function move(index, delta) {
    const ids = items.map((item) => item.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    try { await v1.post(`${ITEMS}/reorder`, { ids }); retry(); } catch (cause) { toast({ title: 'Order not saved', description: errorText(cause), tone: 'error' }); }
  }
  async function replaceFile(event) {
    const file = event.target.files?.[0];
    const item = replacing;
    event.target.value = '';
    if (!file || !item) return;
    const body = new FormData();
    body.append('file', file);
    try {
      await v1.post(`${ITEMS}/${encodeURIComponent(item.id)}/replace`, body);
      toast({ title: 'File replaced', description: `${item.title}. The previous file is kept in the revision history.`, tone: 'success' });
      retry();
    } catch (cause) { toast({ title: 'File not replaced', description: errorText(cause), tone: 'error' }); } finally { setReplacing(null); }
  }
  const albumName = Object.fromEntries(albums.map((entry) => [entry.id, entry.title]));
  const columns = [
    { key: 'preview', header: 'Preview', sortable: false, render: (item) => (item.file_url && item.media_type === 'photo' ? <img src={item.file_url} alt={item.alt_text} className="h-12 w-12 rounded object-cover" loading="lazy" /> : <Badge>{item.media_type === 'photo' ? 'No file' : 'Video'}</Badge>) },
    { key: 'title', header: 'Item', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.title}</strong><span className="block text-xs text-subtle">{albumName[item.album_id] || 'No album'}</span></span> },
    { key: 'visibility', header: 'Audience', sortable: false, render: (item) => VISIBILITY_LABEL[item.visibility] || item.visibility },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <StatusPill status={item.status} /> },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => {
      const index = items.findIndex((row) => row.id === item.id);
      return <div className="flex flex-wrap gap-1.5">
        {canOrder && <>
          <Button size="sm" icon={ArrowUp} aria-label={`Move ${item.title} up`} disabled={index === 0} onClick={() => move(index, -1)} />
          <Button size="sm" icon={ArrowDown} aria-label={`Move ${item.title} down`} disabled={index === items.length - 1} onClick={() => move(index, 1)} />
        </>}
        <Button size="sm" icon={Pencil} aria-label={`Edit ${item.title}`} onClick={() => setEditor(item)}>Edit</Button>
        {item.media_type !== 'external_video' && <Button size="sm" icon={FileUp} aria-label={`Replace file of ${item.title}`} onClick={() => { setReplacing(item); replacer.current?.click(); }}>Replace file</Button>}
        {item.status === 'published'
          ? <Button size="sm" icon={EyeOff} aria-label={`Unpublish ${item.title}`} onClick={() => setPending({ kind: 'unpublish', item })}>Unpublish</Button>
          : <Button size="sm" icon={Eye} aria-label={`Publish ${item.title}`} onClick={() => setPending({ kind: 'publish', item })}>Publish</Button>}
        {item.status !== 'archived' && <Button size="sm" icon={Archive} aria-label={`Archive ${item.title}`} onClick={() => setPending({ kind: 'archive', item })}>Archive</Button>}
        <Button size="sm" icon={History} aria-label={`History of ${item.title}`} onClick={() => setHistory(item)}>History</Button>
        <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${item.title}`} onClick={() => setPending({ kind: 'delete', item })}>Delete</Button>
      </div>;
    } },
  ];
  const copy = {
    publish: ['Publish this item?', 'Publish', false, 'It becomes visible to the audience chosen for it.'],
    unpublish: ['Unpublish this item?', 'Unpublish', true, 'It is removed from the website and student portal.'],
    archive: ['Archive this item?', 'Archive', true, 'It is hidden from visitors and kept for reference.'],
    delete: ['Delete this item?', 'Delete item', true, 'It is permanently deleted, including its revision history.'],
  };
  return <div className="grid gap-4">
    <Card className="grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput className="sm:col-span-2" label="Search items" placeholder="Search title, caption or description" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <Select label="Album" value={album} onChange={(event) => { setAlbum(event.target.value); setPage(1); }} options={[{ value: '', label: 'All albums' }, ...albums.map((entry) => ({ value: entry.id, label: entry.title }))]} />
        <Select label="Status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} options={[{ value: '', label: 'All statuses' }, { value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }, { value: 'archived', label: 'Archived' }]} />
      </div>
      <div className="flex flex-wrap items-center gap-3"><Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>Add item</Button>
        {!canOrder && <span className="text-sm text-subtle">Choose an album and clear other filters to reorder its items.</span>}</div>
    </Card>
    <input ref={replacer} type="file" className="sr-only" aria-label="Replacement file" accept="image/*,video/*" onChange={replaceFile} />
    {list.loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {list.error && <ErrorState title="Gallery items could not be loaded" error={list.error} onRetry={retry} />}
    {list.data && <div className="grid gap-3">
      <DataTable caption="Gallery items" columns={columns} rows={items} pageSize={canOrder ? 100 : PAGE_SIZE} emptyTitle={filtered ? 'No items match' : 'No gallery items yet'} emptyText={filtered ? 'Try different filters.' : 'Upload a photo or video to get started.'} />
      {!canOrder && <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total || 0} onChange={setPage} label="Gallery pages" />}
    </div>}
    {editor && <ItemForm item={editor === 'new' ? null : editor} albums={albums} defaultAlbum={album} onClose={() => setEditor(null)}
      onSaved={(created) => { setEditor(null); toast({ title: created ? 'Item added as a draft' : 'Item saved', tone: 'success' }); retry(); }} />}
    {pending && <ConfirmDialog title={copy[pending.kind][0]} confirmLabel={copy[pending.kind][1]} danger={copy[pending.kind][2]} onClose={() => setPending(null)} onConfirm={run}>
      <p className="m-0"><strong>{pending.item.title}</strong>. {copy[pending.kind][3]}</p>
    </ConfirmDialog>}
    {history && <RevisionsDialog path={`${ITEMS}/${encodeURIComponent(history.id)}`} name={history.title} onClose={() => setHistory(null)}
      onRestored={() => { setHistory(null); retry(); toast({ title: 'Revision restored', tone: 'success' }); }} />}
  </div>;
}

export default function GalleryAdminPage() {
  const [tab, setTab] = useState('albums');
  const albums = useResource('/admin/content/albums?page_size=100');
  return <PortalShell section="Gallery">
    <PortalHeading eyebrow="Content" title="Gallery" description="Albums, photos and videos stored on this server. Every administrator with gallery access can manage any album or item." />
    <div className="mb-4"><Tabs items={[{ value: 'albums', label: 'Albums' }, { value: 'items', label: 'Photos and videos' }]} value={tab} onChange={setTab} label="Gallery sections" asFilter /></div>
    {tab === 'albums' && <EntityManager endpoint="/admin/content/albums" noun="Album" fields={ALBUM_FIELDS} columns={ALBUM_COLUMNS} reorderable cascade
      deleteNote="Photos and videos inside the album are deleted too." />}
    {tab === 'items' && (albums.error ? <ErrorState title="Albums could not be loaded" error={albums.error} onRetry={albums.retry} /> : <Items albums={albums.data?.items || []} />)}
  </PortalShell>;
}
