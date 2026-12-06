import { useState } from 'react';
import { Download, Inbox, MailOpen, RefreshCw } from 'lucide-react';
import { v1 } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Modal, Pagination, SearchInput, Select, Skeleton, Textarea, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { downloadFile, errorText, query } from './api';

const PAGE_SIZE = 20;
const STATUSES = [
  { value: '', label: 'All statuses' },
  { value: 'new', label: 'New' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'spam', label: 'Spam' },
];
const TONES = { new: 'cyan', in_progress: 'warning', resolved: 'success', spam: 'danger' };
const labelFor = (status) => STATUSES.find((item) => item.value === status)?.label || status;

export default function ContactEnquiriesPage() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [editStatus, setEditStatus] = useState('new');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState('');
  const [detailError, setDetailError] = useState('');
  const params = { q: search.trim(), status, archived, page, page_size: PAGE_SIZE };
  const list = useResource(`/admin/contact-enquiries${query(params)}`, { revalidate: 30000 });
  const items = list.data?.items || [];

  function inspect(item) {
    setSelected(item);
    setEditStatus(item.status);
    setNotes(item.admin_notes || '');
    setDetailError('');
  }

  async function save() {
    if (!selected) return;
    setBusy('save'); setDetailError('');
    try {
      const updated = await v1.patch(`/admin/contact-enquiries/${encodeURIComponent(selected.id)}`, {
        status: editStatus,
        admin_notes: notes,
      });
      setSelected(updated);
      toast({ title: 'Enquiry updated', tone: 'success' });
      list.retry();
    } catch (cause) { setDetailError(errorText(cause)); }
    finally { setBusy(''); }
  }

  async function changeArchive() {
    if (!selected) return;
    setBusy('archive'); setDetailError('');
    const action = selected.archived_at ? 'unarchive' : 'archive';
    try {
      await v1.post(`/admin/contact-enquiries/${encodeURIComponent(selected.id)}/${action}`, {});
      toast({ title: action === 'archive' ? 'Enquiry archived' : 'Enquiry restored', tone: 'success' });
      setSelected(null);
      list.retry();
    } catch (cause) { setDetailError(errorText(cause)); }
    finally { setBusy(''); }
  }

  async function exportEnquiries() {
    setBusy('export');
    try {
      await downloadFile(`/admin/contact-enquiries/export${query({ q: search.trim(), status, archived })}`, 'contact-enquiries.csv');
    } catch (cause) { toast({ title: 'Export failed', description: errorText(cause), tone: 'danger' }); }
    finally { setBusy(''); }
  }

  const columns = [
    { key: 'created_at', header: 'Received', render: (item) => formatDateTime(item.created_at) || '—' },
    { key: 'name', header: 'From', render: (item) => <span className="break-all"><strong>{item.name}</strong><span className="block text-xs text-subtle">{item.email}</span></span> },
    { key: 'subject', header: 'Subject', render: (item) => <span className="[overflow-wrap:anywhere]">{item.subject}</span> },
    { key: 'status', header: 'Status', render: (item) => <Badge tone={TONES[item.status] || 'neutral'}>{labelFor(item.status)}</Badge> },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <Button size="sm" icon={MailOpen} onClick={() => inspect(item)} aria-label={`View enquiry from ${item.name}`}>View</Button> },
  ];

  return <PortalShell section="Contact Enquiries">
    <PortalHeading eyebrow="Communication" title="Contact enquiries" description="Review public messages, track follow-up and archive resolved conversations."
      actions={<><Button icon={RefreshCw} onClick={list.retry}>Refresh</Button><Button icon={Download} loading={busy === 'export'} onClick={exportEnquiries}>Export CSV</Button></>} />
    <Card className="mb-5 grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_12rem_12rem]">
      <SearchInput label="Find enquiries" placeholder="Search name, email, subject or message" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
      <Select label="Status" value={status} options={STATUSES} onChange={(event) => { setStatus(event.target.value); setPage(1); }} />
      <Select label="Inbox" value={archived ? 'archived' : 'active'} options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]} onChange={(event) => { setArchived(event.target.value === 'archived'); setPage(1); }} />
    </Card>
    {list.loading && <div className="grid gap-3"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>}
    {list.error && <ErrorState title="Unable to load contact enquiries" error={list.error} onRetry={list.retry} />}
    {list.data && (items.length ? <DataTable caption="Contact enquiries" columns={columns} rows={items} pageSize={PAGE_SIZE} /> :
      <EmptyState icon={Inbox} title={search || status ? 'No matching enquiries' : 'No enquiries yet'}>Messages sent from Contact Us will appear here.</EmptyState>)}
    {list.data && <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total || 0} onChange={setPage} label="Enquiry pages" />}
    <Modal open={Boolean(selected)} onClose={() => { if (!busy) setSelected(null); }} title={selected?.subject || 'Contact enquiry'}
      description={selected ? `From ${selected.name} · ${formatDateTime(selected.created_at)}` : ''}
      footer={<><Button onClick={() => setSelected(null)} disabled={Boolean(busy)}>Close</Button><Button variant="outline" loading={busy === 'archive'} onClick={changeArchive}>{selected?.archived_at ? 'Restore' : 'Archive'}</Button><Button variant="primary" loading={busy === 'save'} onClick={save}>Save changes</Button></>}>
      {selected && <div className="grid gap-4">
        <div className="grid gap-1 text-sm">
          <span><strong>Name:</strong> {selected.name}</span>
          <span><strong>Email:</strong> <a href={`mailto:${selected.email}`} className="underline">{selected.email}</a></span>
          {selected.phone && <span><strong>Phone:</strong> {selected.phone}</span>}
        </div>
        <p className="m-0 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-3 text-sm">{selected.message}</p>
        <Select label="Follow-up status" value={editStatus} options={STATUSES.filter((item) => item.value)} onChange={(event) => setEditStatus(event.target.value)} />
        <Textarea label="Private administrator notes" rows={4} maxLength={5000} value={notes} onChange={(event) => setNotes(event.target.value)} />
        {detailError && <p role="alert" className="m-0 text-sm text-[var(--danger,#b42318)]">{detailError}</p>}
      </div>}
    </Modal>
  </PortalShell>;
}
