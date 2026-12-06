import { useState } from 'react';
import { Download } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Input, Pagination, SearchInput, Select, Skeleton, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { downloadFile, errorText, query } from './api';
import { useDebounced } from './admin-rules';

const PAGE_SIZE = 50;
const STATUS_TONE = { success: 'success', failure: 'danger', blocked: 'warning' };
const SORTS = [{ value: 'created_at', label: 'Time' }, { value: 'action', label: 'Action' }, { value: 'actor', label: 'Actor' }, { value: 'entity_type', label: 'Entity type' }, { value: 'status', label: 'Status' }];
const EMPTY = { action: '', entity_type: '', status: '', from: '', to: '' };

export default function AuditLogsPage() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [filters, setFilters] = useState(EMPTY);
  const [sort, setSort] = useState('created_at');
  const [order, setOrder] = useState('desc');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState('');
  const range = filters.from && filters.to && filters.from > filters.to ? 'The start date must not be after the end date.' : '';
  const params = { q, ...filters, ...(range ? { from: '', to: '' } : {}) };
  const list = useResource(`/admin/audit-logs${query({ ...params, sort, order, page, page_size: PAGE_SIZE })}`);
  const facets = useResource('/admin/audit-logs/facets');
  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const hasFilters = Boolean(q || Object.values(filters).some(Boolean));
  const setFilter = (patch) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); };

  async function exportLog(format) {
    setExporting(format);
    try { await downloadFile(`/admin/audit-logs/export${query({ format, ...params })}`, `audit-log.${format}`); } catch (cause) { toast({ title: 'Export failed', description: errorText(cause), tone: 'error' }); } finally { setExporting(''); }
  }

  const columns = [
    { key: 'created_at', header: 'Time', sortable: false, render: (item) => formatDateTime(item.created_at) },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <Badge tone={STATUS_TONE[item.status] || 'neutral'}>{item.status}</Badge> },
    { key: 'action', header: 'Action', sortable: false, render: (item) => <code className="[overflow-wrap:anywhere]">{item.action}</code> },
    { key: 'actor', header: 'Actor', sortable: false, render: (item) => (item.actor_name ? <span className="[overflow-wrap:anywhere]">{item.actor_name}<span className="block text-xs text-subtle">{item.actor_member_id}</span></span> : 'System') },
    { key: 'entity_type', header: 'Entity', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]">{item.entity_type}{item.entity_id && <span className="block text-xs text-subtle">{item.entity_id}</span>}</span> },
    { key: 'details', header: 'Details', sortable: false, render: (item) => (Object.keys(item.details || {}).length
      ? <details><summary className="cursor-pointer text-muted">View</summary><pre className="mt-2 max-h-48 max-w-full overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-2 text-xs">{JSON.stringify(item.details, null, 2)}</pre></details>
      : '—') },
  ];

  return <PortalShell section="Audit Logs">
    <PortalHeading eyebrow="System" title="Audit logs" description="A record of administrative and security-relevant actions. Exporting the log is itself recorded."
      actions={<><Button icon={Download} loading={exporting === 'csv'} onClick={() => exportLog('csv')}>Export CSV</Button><Button icon={Download} loading={exporting === 'xlsx'} onClick={() => exportLog('xlsx')}>Export Excel</Button></>} />
    <Card className="mb-4 grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput className="sm:col-span-2" label="Search audit logs" placeholder="Search action, entity ID or person" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <Select label="Action" value={filters.action} onChange={(event) => setFilter({ action: event.target.value })} options={[{ value: '', label: 'All actions' }, ...(facets.data?.actions || []).map((item) => ({ value: item.action, label: `${item.action} (${item.count})` }))]} />
        <Select label="Entity type" value={filters.entity_type} onChange={(event) => setFilter({ entity_type: event.target.value })} options={[{ value: '', label: 'All types' }, ...(facets.data?.entity_types || []).map((item) => ({ value: item.entity_type, label: `${item.entity_type} (${item.count})` }))]} />
        <Select label="Status" value={filters.status} onChange={(event) => setFilter({ status: event.target.value })} options={[{ value: '', label: 'All' }, ...['success', 'failure', 'blocked'].map((value) => ({ value, label: value }))]} />
        <Input label="From" type="date" value={filters.from} onChange={(event) => setFilter({ from: event.target.value })} />
        <Input label="To" type="date" value={filters.to} onChange={(event) => setFilter({ to: event.target.value })} error={range || undefined} />
        <Select label="Sort by" value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }} options={SORTS} />
        <Select label="Order" value={order} onChange={(event) => { setOrder(event.target.value); setPage(1); }} options={[{ value: 'desc', label: 'Newest first' }, { value: 'asc', label: 'Oldest first' }]} />
        {hasFilters && <div className="flex items-end"><Button onClick={() => { setSearch(''); setFilters(EMPTY); setPage(1); }}>Clear filters</Button></div>}
      </div>
    </Card>
    {list.loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {list.error && <ErrorState title="Audit logs could not be loaded" error={list.error} onRetry={list.retry} />}
    {list.data && <div className="grid gap-3">
      <p className="m-0 text-sm text-subtle" aria-live="polite">{total} entr{total === 1 ? 'y' : 'ies'}</p>
      <DataTable caption="Audit log entries" columns={columns} rows={items} pageSize={PAGE_SIZE} emptyTitle="No log entries" emptyText={hasFilters ? 'No entries match the filters.' : 'Actions will appear here once they happen.'} />
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} label="Audit log pages" />
    </div>}
  </PortalShell>;
}
