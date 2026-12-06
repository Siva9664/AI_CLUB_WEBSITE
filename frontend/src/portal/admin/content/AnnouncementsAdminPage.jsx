import { useState } from 'react';
import { Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { formatDateTime } from '../../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Modal, Pagination, Select, Skeleton, Textarea, Input, Toggle, useToast } from '../../../ui';
import PortalHeading from '../../PortalHeading';
import PortalShell from '../../PortalShell';
import { ConfirmDialog } from '../account-shared';
import { errorText, query } from '../api';

const PAGE_SIZE = 20;
const AUDIENCES = [{ value: 'all_students', label: 'All students' }, { value: 'staff', label: 'Staff' }, { value: 'everyone', label: 'Everyone' }];
const STATUSES = [{ value: '', label: 'All statuses' }, { value: 'draft', label: 'Draft' }, { value: 'scheduled', label: 'Scheduled' }, { value: 'published', label: 'Published' }, { value: 'unpublished', label: 'Unpublished' }];
const TONE = { published: 'success', scheduled: 'info', draft: 'neutral', unpublished: 'warning' };

function AnnouncementForm({ item, onClose, onSaved }) {
  const creating = !item;
  const [form, setForm] = useState({ title: item?.title || '', body: item?.body || '', scope: item?.audience?.scope || 'all_students', send_email: item?.send_email || false, publish_now: false });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(event) {
    event?.preventDefault();
    const found = {};
    if (form.title.trim().length < 3) found.title = 'Enter a title of at least 3 characters.';
    if (!form.body.trim()) found.body = 'Enter the announcement text.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true); setFormError('');
    try {
      if (creating) await v1.post('/admin/announcements', { title: form.title.trim(), body: form.body.trim(), audience: { scope: form.scope }, send_email: form.send_email, publish_now: form.publish_now });
      else await v1.patch(`/admin/announcements/${encodeURIComponent(item.id)}`, { title: form.title.trim(), body: form.body.trim() });
      onSaved();
    } catch (cause) { setFormError(errorText(cause)); setSaving(false); }
  }
  return <Modal open onClose={onClose} size="wide" title={creating ? 'New announcement' : 'Edit announcement'}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Create announcement' : 'Save changes'}</Button></>}>
    <form className="grid gap-4" onSubmit={submit} noValidate>
      <Input label="Title" required maxLength={180} value={form.title} error={errors.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
      <Textarea label="Text" required rows={5} maxLength={5000} value={form.body} error={errors.body} onChange={(event) => setForm({ ...form, body: event.target.value })} />
      {creating && <>
        <Select label="Audience" value={form.scope} options={AUDIENCES} onChange={(event) => setForm({ ...form, scope: event.target.value })} />
        <Toggle label="Also send by email" checked={form.send_email} onChange={(value) => setForm({ ...form, send_email: value })} />
        <Toggle label="Publish immediately" description="Otherwise it is saved as a draft." checked={form.publish_now} onChange={(value) => setForm({ ...form, publish_now: value })} />
      </>}
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

export default function AnnouncementsAdminPage() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const list = useResource(`/admin/announcements${query({ status, page, page_size: PAGE_SIZE })}`);
  const { retry } = list;
  const items = list.data?.items || [];

  async function run() {
    const { kind, item } = pending;
    const base = `/admin/announcements/${encodeURIComponent(item.id)}`;
    if (kind === 'delete') await v1.del(base); else await v1.post(`${base}/${kind}`);
    toast({ title: kind === 'delete' ? 'Announcement deleted' : kind === 'publish' ? 'Announcement published' : 'Announcement unpublished', description: item.title, tone: 'success' });
    setPending(null); retry();
  }
  const columns = [
    { key: 'title', header: 'Announcement', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.title}</strong><span className="block text-xs text-subtle">{item.audience_label}</span></span> },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <Badge tone={TONE[item.status] || 'neutral'}>{item.status}</Badge> },
    { key: 'published_at', header: 'Published', sortable: false, render: (item) => (item.published_at ? formatDateTime(item.published_at) : '—') },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1.5">
      <Button size="sm" icon={Pencil} aria-label={`Edit ${item.title}`} onClick={() => setEditor(item)}>Edit</Button>
      {item.status === 'published'
        ? <Button size="sm" icon={EyeOff} aria-label={`Unpublish ${item.title}`} onClick={() => setPending({ kind: 'unpublish', item })}>Unpublish</Button>
        : <Button size="sm" icon={Eye} aria-label={`Publish ${item.title}`} onClick={() => setPending({ kind: 'publish', item })}>Publish</Button>}
      <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${item.title}`} onClick={() => setPending({ kind: 'delete', item })}>Delete</Button>
    </div> },
  ];
  const copy = {
    publish: ['Publish this announcement?', 'Publish', false, 'It is delivered to the inbox of everyone in its audience.'],
    unpublish: ['Unpublish this announcement?', 'Unpublish', true, 'It is removed from inboxes. Emails already queued are not recalled.'],
    delete: ['Delete this announcement?', 'Delete announcement', true, 'It is permanently deleted.'],
  };
  return <PortalShell section="Announcements">
    <PortalHeading eyebrow="Content" title="Announcements" description="Notices delivered to student and staff inboxes." actions={<Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>New announcement</Button>} />
    <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-3"><Select label="Status" value={status} options={STATUSES} onChange={(event) => { setStatus(event.target.value); setPage(1); }} /></Card>
    {list.loading && <Skeleton className="h-24" />}
    {list.error && <ErrorState title="Announcements could not be loaded" error={list.error} onRetry={retry} />}
    {list.data && <div className="grid gap-3">
      <DataTable caption="Announcements" columns={columns} rows={items} pageSize={PAGE_SIZE} emptyTitle="No announcements yet" emptyText="Create an announcement to notify students." />
      <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total || 0} onChange={setPage} label="Announcement pages" />
    </div>}
    {editor && <AnnouncementForm item={editor === 'new' ? null : editor} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); toast({ title: 'Announcement saved', tone: 'success' }); retry(); }} />}
    {pending && <ConfirmDialog title={copy[pending.kind][0]} confirmLabel={copy[pending.kind][1]} danger={copy[pending.kind][2]} onClose={() => setPending(null)} onConfirm={run}>
      <p className="m-0"><strong>{pending.item.title}</strong>. {copy[pending.kind][3]}</p>
    </ConfirmDialog>}
  </PortalShell>;
}
