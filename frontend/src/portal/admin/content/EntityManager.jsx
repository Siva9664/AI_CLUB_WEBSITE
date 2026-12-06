import { useState } from 'react';
import { Archive, ArrowDown, ArrowUp, Eye, EyeOff, History, Pencil, Plus, Trash2 } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { Button, Card, DataTable, ErrorState, Pagination, SearchInput, Select, Skeleton, useToast } from '../../../ui';
import { ConfirmDialog } from '../account-shared';
import { errorText, query } from '../api';
import { EntityFormDialog, RevisionsDialog, StatusPill } from './shared';

const PAGE_SIZE = 20;
const lower = (text) => (/^[A-Z]{2,}/.test(text) ? text : text.toLowerCase());
const STATUS_FILTER = [
  { value: '', label: 'All statuses' }, { value: 'draft', label: 'Draft' }, { value: 'published', label: 'Published' }, { value: 'archived', label: 'Archived' },
];

/**
 * Generic administrator list for a CMS entity under /admin/content/{key}:
 * search, status filter, create/edit, publish/unpublish/archive, delete,
 * revision history and (optionally) persisted up/down ordering.
 */
export default function EntityManager({ endpoint, noun, plural = `${noun}s`, fields, columns = [], reorderable = false, filters = [], nameKey = 'title', description, cascade = false, deleteNote }) {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [extra, setExtra] = useState({});
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [history, setHistory] = useState(null);
  const list = useResource(`${endpoint}${query({ q: search.trim(), status, ...extra, page, page_size: reorderable ? 100 : PAGE_SIZE })}`);
  const { retry } = list;
  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const filtered = Boolean(search.trim() || status || Object.values(extra).some(Boolean));

  async function run(item, action) {
    await v1.post(`${endpoint}/${encodeURIComponent(item.id)}/${action}`, action === 'publish' ? {} : undefined);
    toast({ title: `${noun} ${action === 'publish' ? 'published' : action === 'unpublish' ? 'unpublished' : 'archived'}`, description: item[nameKey], tone: 'success' });
    retry();
  }
  async function remove(item) {
    await v1.del(`${endpoint}/${encodeURIComponent(item.id)}${cascade ? '?cascade=true' : ''}`);
    toast({ title: `${noun} deleted`, description: item[nameKey], tone: 'success' });
    setPending(null); retry();
  }
  async function move(index, delta) {
    const ids = items.map((item) => item.id);
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    try { await v1.post(`${endpoint}/reorder`, { ids }); retry(); } catch (cause) { toast({ title: 'Order not saved', description: errorText(cause), tone: 'error' }); }
  }
  async function save(body) {
    if (editor === 'new') {
      await v1.post(endpoint, body);
      toast({ title: `${noun} created`, tone: 'success' });
    } else {
      await v1.patch(`${endpoint}/${encodeURIComponent(editor.id)}`, body);
      toast({ title: `${noun} saved`, tone: 'success' });
    }
    setEditor(null); retry();
  }

  const canOrder = reorderable && !filtered;
  const tableColumns = [
    { key: nameKey, header: noun, sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item[nameKey]}</strong></span> },
    ...columns,
    { key: 'status', header: 'Status', sortable: false, render: (item) => <StatusPill status={item.status} /> },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => {
      const index = items.findIndex((row) => row.id === item.id);
      const name = item[nameKey];
      return <div className="flex flex-wrap gap-1.5">
        {canOrder && <>
          <Button size="sm" icon={ArrowUp} aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => move(index, -1)} />
          <Button size="sm" icon={ArrowDown} aria-label={`Move ${name} down`} disabled={index === items.length - 1} onClick={() => move(index, 1)} />
        </>}
        <Button size="sm" icon={Pencil} aria-label={`Edit ${name}`} onClick={() => setEditor(item)}>Edit</Button>
        {item.status === 'published'
          ? <Button size="sm" icon={EyeOff} aria-label={`Unpublish ${name}`} onClick={() => setPending({ kind: 'unpublish', item })}>Unpublish</Button>
          : <Button size="sm" icon={Eye} aria-label={`Publish ${name}`} onClick={() => setPending({ kind: 'publish', item })}>Publish</Button>}
        {item.status !== 'archived' && <Button size="sm" icon={Archive} aria-label={`Archive ${name}`} onClick={() => setPending({ kind: 'archive', item })}>Archive</Button>}
        <Button size="sm" icon={History} aria-label={`History of ${name}`} onClick={() => setHistory(item)}>History</Button>
        <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${name}`} onClick={() => setPending({ kind: 'delete', item })}>Delete</Button>
      </div>;
    } },
  ];
  const copy = {
    publish: { title: `Publish this ${lower(noun)}?`, label: 'Publish', text: 'It becomes visible according to its audience settings.', danger: false },
    unpublish: { title: `Unpublish this ${lower(noun)}?`, label: 'Unpublish', text: 'It is removed from the website and student portal. It stays here as a draft.', danger: true },
    archive: { title: `Archive this ${lower(noun)}?`, label: 'Archive', text: 'It is hidden from visitors and kept for reference.', danger: true },
    delete: { title: `Delete this ${lower(noun)}?`, label: `Delete ${lower(noun)}`, text: `It is permanently deleted, including its revision history.${deleteNote ? ` ${deleteNote}` : ''}`, danger: true },
  };

  return <div className="grid gap-4">
    {description && <p className="m-0 text-sm text-muted">{description}</p>}
    <Card className="grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput className="sm:col-span-2" label={`Search ${lower(plural)}`} placeholder="Search" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <Select label="Status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} options={STATUS_FILTER} />
        {filters.map((filter) => <Select key={filter.key} label={filter.label} value={extra[filter.key] || ''} options={filter.options}
          onChange={(event) => { setExtra((current) => ({ ...current, [filter.key]: event.target.value })); setPage(1); }} />)}
      </div>
      <div><Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>Add {lower(noun)}</Button></div>
    </Card>
    {list.loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {list.error && <ErrorState title={`${plural} could not be loaded`} error={list.error} onRetry={retry} />}
    {list.data && <div className="grid gap-3">
      <p className="m-0 text-sm text-subtle" aria-live="polite">{total} {total === 1 ? lower(noun) : lower(plural)}{filtered ? ' match the filters' : ''}{reorderable && filtered ? ' (clear filters to reorder)' : ''}</p>
      <DataTable caption={plural} columns={tableColumns} rows={items} pageSize={reorderable ? 100 : PAGE_SIZE} emptyTitle={filtered ? `No ${lower(plural)} match` : `No ${lower(plural)} yet`}
        emptyText={filtered ? 'Try different filters.' : `Add a ${lower(noun)} to get started.`} />
      {!reorderable && <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} label={`${noun} pages`} />}
    </div>}
    {editor && <EntityFormDialog title={editor === 'new' ? `Add ${lower(noun)}` : `Edit ${lower(noun)}`} fields={fields} item={editor === 'new' ? null : editor}
      submitLabel={editor === 'new' ? `Create ${lower(noun)}` : 'Save changes'} onClose={() => setEditor(null)} onSubmit={save} />}
    {pending && <ConfirmDialog title={copy[pending.kind].title} danger={copy[pending.kind].danger} confirmLabel={copy[pending.kind].label} onClose={() => setPending(null)}
      onConfirm={async () => { if (pending.kind === 'delete') await remove(pending.item); else { await run(pending.item, pending.kind); setPending(null); } }}>
      <p className="m-0"><strong>{pending.item[nameKey]}</strong>. {copy[pending.kind].text}</p>
    </ConfirmDialog>}
    {history && <RevisionsDialog path={`${endpoint}/${encodeURIComponent(history.id)}`} name={history[nameKey]} onClose={() => setHistory(null)} onRestored={() => { setHistory(null); retry(); toast({ title: 'Revision restored', tone: 'success' }); }} />}
  </div>;
}
