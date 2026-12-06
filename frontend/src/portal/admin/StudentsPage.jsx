import { useMemo, useState } from 'react';
import { Download, FileUp, KeyRound, LockOpen, Pencil, Plus, Trash2, UserCheck, UserMinus, UserX, UsersRound } from 'lucide-react';
import StudentBulkUpload from '../../components/StudentBulkUpload';
import { useAuth } from '../../context/useAuth';
import { v1 } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Input, Modal, Pagination, RowActions, SearchInput, Select, Skeleton, Textarea, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { downloadFile, errorText, query } from './api';
import { BulkCredentialsDialog, ConfirmDialog, StatusBadge, TempPasswordDialog } from './account-shared';
import { STATUS_OPTIONS, useDebounced, validateStudent } from './admin-rules';

const PAGE_SIZE = 25;
const EMPTY_FILTERS = { department: '', academic_year: '', batch: '', section: '', group: '', status: '' };
const SORTS = [{ value: 'name', label: 'Name' }, { value: 'member_id', label: 'Member ID' }, { value: 'academic_roll_number', label: 'Register number' }, { value: 'created_at', label: 'Created' }, { value: 'last_login_at', label: 'Last sign-in' }];

function optionList(items, label = (value) => value) {
  return [{ value: '', label: 'All' }, ...(items || []).map((item) => ({ value: String(item.value), label: `${label(item.value)} (${item.count})` }))];
}

function StudentForm({ student, canSetStatus, onClose, onSaved }) {
  const toast = useToast();
  const creating = !student;
  const [form, setForm] = useState({
    member_id: student?.member_id || '', academic_roll_number: student?.academic_roll_number || '', name: student?.name || '', email: student?.email || '',
    department: student?.department || '', academic_year: student?.academic_year ? String(student.academic_year) : '', batch: student?.batch || '',
    section: student?.section || '', group: student?.group || '', status: student?.status || 'active', send_email: false,
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event?.preventDefault();
    const found = validateStudent(form, { creating });
    setErrors(found);
    if (Object.keys(found).length) return;
    const body = {
      member_id: form.member_id.trim(), academic_roll_number: form.academic_roll_number.trim(), name: form.name.trim(), email: form.email.trim(),
      department: form.department.trim(), academic_year: form.academic_year ? Number(form.academic_year) : null, batch: form.batch.trim(),
      section: form.section.trim(), group: form.group.trim(),
    };
    setSaving(true); setFormError('');
    try {
      if (creating) {
        if (!body.email) delete body.email;
        const result = await v1.post('/admin/students', { ...body, status: form.status, send_email: form.send_email });
        toast({ title: 'Student created', description: result.student.name, tone: 'success' });
        onSaved(result);
      } else {
        const changes = {};
        for (const [key, value] of Object.entries(body)) {
          const current = key === 'academic_year' ? student.academic_year ?? null : student[key] ?? '';
          if (value !== current) changes[key] = value;
        }
        if (canSetStatus && form.status !== student.status) changes.status = form.status;
        if (!Object.keys(changes).length) { onClose(); return; }
        const result = await v1.patch(`/admin/students/${encodeURIComponent(student.id)}`, changes);
        toast({ title: 'Student updated', description: result.student.name, tone: 'success' });
        onSaved(result);
      }
    } catch (cause) { setFormError(errorText(cause)); } finally { setSaving(false); }
  }

  return <Modal open onClose={onClose} size="wide" title={creating ? 'Add student' : 'Edit student'} description={creating ? 'A random temporary password is generated and shown once.' : 'Identity fields are protected from students and can only be changed here.'}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Create student' : 'Save changes'}</Button></>}>
    <form className="grid gap-4" onSubmit={submit} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Member ID" required maxLength={80} value={form.member_id} onChange={set('member_id')} error={errors.member_id} />
        <Input label="Register number" required maxLength={40} value={form.academic_roll_number} onChange={set('academic_roll_number')} error={errors.academic_roll_number} />
        <Input label="Full name" required maxLength={160} value={form.name} onChange={set('name')} error={errors.name} />
        <Input label="Email" type="email" maxLength={254} value={form.email} onChange={set('email')} error={errors.email} />
        <Input label="Department" maxLength={120} value={form.department} onChange={set('department')} />
        <Select label="Academic year" value={form.academic_year} onChange={set('academic_year')} error={errors.academic_year} options={[{ value: '', label: 'Not set' }, ...[1, 2, 3, 4, 5, 6].map((year) => ({ value: String(year), label: `Year ${year}` }))]} />
        <Input label="Batch" maxLength={40} value={form.batch} onChange={set('batch')} />
        <Input label="Section" maxLength={20} value={form.section} onChange={set('section')} />
        <Input label="Group" maxLength={60} value={form.group} onChange={set('group')} />
        {(creating || canSetStatus) && <Select label="Status" value={form.status} onChange={set('status')} options={STATUS_OPTIONS} />}
      </div>
      {creating && <Toggle label="Email the sign-in details" description="Requires an email address." checked={form.send_email} onChange={(value) => setForm((current) => ({ ...current, send_email: value }))} />}
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

function GroupsDialog({ canManage, onClose }) {
  const toast = useToast();
  const groups = useResource('/admin/student-groups');
  const [form, setForm] = useState({ name: '', description: '', batch: '', identifiers: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(null);

  async function create(event) {
    event.preventDefault();
    if (!form.name.trim()) { setError('Enter a group name.'); return; }
    setSaving(true); setError('');
    try {
      await v1.post('/admin/student-groups', { name: form.name.trim(), description: form.description.trim(), batch: form.batch.trim(), identifiers: form.identifiers.split(/[\s,;]+/).filter(Boolean) });
      toast({ title: 'Group created', tone: 'success' });
      setForm({ name: '', description: '', batch: '', identifiers: '' });
      groups.retry();
    } catch (cause) { setError(errorText(cause)); } finally { setSaving(false); }
  }
  async function remove(group) {
    await v1.del(`/admin/student-groups/${encodeURIComponent(group.id)}`);
    toast({ title: 'Group deleted', description: group.name, tone: 'success' });
    setRemoving(null); groups.retry();
  }
  const items = groups.data?.items || [];
  return <>
    <Modal open onClose={onClose} size="wide" title="Student groups" description="Groups can be used to decide who may take an assessment." footer={<Button onClick={onClose}>Close</Button>}>
      <div className="grid gap-5">
        {groups.loading && <Skeleton className="h-16" />}
        {groups.error && <ErrorState title="Groups could not be loaded" error={groups.error} onRetry={groups.retry} />}
        {groups.data && (items.length === 0 ? <p className="m-0 text-sm text-muted">No groups yet.</p> : <ul className="m-0 grid list-none gap-2 p-0">
          {items.map((group) => <li key={group.id} className="ui-card flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]"><strong>{group.name}</strong>{group.batch ? ` · ${group.batch}` : ''} · {group.member_count} member{group.member_count === 1 ? '' : 's'}{group.description && <span className="block text-muted">{group.description}</span>}</span>
            {canManage && <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete group ${group.name}`} onClick={() => setRemoving(group)}>Delete</Button>}
          </li>)}
        </ul>)}
        {canManage && <form onSubmit={create} className="grid gap-3" aria-label="Create a group" noValidate>
          <h3 className="m-0 text-base">New group</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Group name" required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} error={error && !form.name.trim() ? error : undefined} />
            <Input label="Batch" maxLength={60} value={form.batch} onChange={(event) => setForm({ ...form, batch: event.target.value })} />
          </div>
          <Input label="Description" maxLength={1000} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
          <Textarea label="Members (member IDs or register numbers)" rows={3} value={form.identifiers} onChange={(event) => setForm({ ...form, identifiers: event.target.value })} hint="Separate with spaces, commas or new lines." />
          {error && form.name.trim() && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
          <div><Button type="submit" variant="primary" icon={Plus} loading={saving}>Create group</Button></div>
        </form>}
      </div>
    </Modal>
    {removing && <ConfirmDialog title="Delete this group?" confirmLabel="Delete group" onClose={() => setRemoving(null)} onConfirm={() => remove(removing)}>
      <p className="m-0">The group <strong>{removing.name}</strong> will be deleted. Students are not deleted.</p>
    </ConfirmDialog>}
  </>;
}

function AssignGroupDialog({ count, groups, onClose, onConfirm }) {
  const [group, setGroup] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event?.preventDefault();
    setBusy(true); setError('');
    try { await onConfirm(group.trim()); } catch (cause) { setError(errorText(cause)); setBusy(false); }
  }
  return <Modal open onClose={onClose} title="Assign group" description={`${count} selected student${count === 1 ? '' : 's'}`}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Assign</Button></>}>
    <form onSubmit={submit} className="grid gap-3" noValidate>
      <Input label="Group name" maxLength={60} list="student-group-names" value={group} onChange={(event) => setGroup(event.target.value)} hint="Leave empty to remove the selected students from their group." />
      <datalist id="student-group-names">{groups.map((item) => <option key={item.value} value={item.value} />)}</datalist>
      {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Assign</button>
    </form>
  </Modal>;
}

const ACTION_COPY = {
  suspend: { title: 'Suspend this student?', label: 'Suspend', text: 'The student is signed out and cannot sign in until reactivated.' },
  deactivate: { title: 'Deactivate this student?', label: 'Deactivate', text: 'The student is signed out and cannot sign in until reactivated.' },
  reset: { title: 'Reset this password?', label: 'Reset password', text: 'A new temporary password is generated and every session of the student is signed out.' },
  unlock: { title: 'Unlock sign-in?', label: 'Unlock sign-in', danger: false, text: 'Ends the waiting time caused by recent wrong passwords (for example a classmate guessing). The password does not change.' },
  delete: { title: 'Delete this student?', label: 'Delete student', text: 'The account is permanently deleted. Accounts with assessment attempts or achievements cannot be deleted; suspend them instead.' },
};
const BULK_COPY = {
  activate: { label: 'Activate', danger: false, text: 'will be able to sign in.' },
  deactivate: { label: 'Deactivate', danger: true, text: 'will be signed out and unable to sign in.' },
  suspend: { label: 'Suspend', danger: true, text: 'will be signed out and unable to sign in.' },
  reset_password: { label: 'Reset passwords', danger: true, text: 'will receive new temporary passwords and be signed out.' },
};

export default function StudentsPage() {
  const toast = useToast();
  const { session } = useAuth();
  const canManage = allowed(session, P.STUDENTS);
  const canGroups = allowed(session, [P.ASSESS_MANAGE, P.ASSESS_MONITOR]);
  const canManageGroups = allowed(session, P.ASSESS_MANAGE);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [sort, setSort] = useState('name');
  const [order, setOrder] = useState('asc');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState([]);
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [bulk, setBulk] = useState(null);
  const [assigning, setAssigning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [showGroups, setShowGroups] = useState(false);
  const [secret, setSecret] = useState(null);
  const [bulkSecret, setBulkSecret] = useState(null);
  const [exporting, setExporting] = useState('');

  const filterQuery = { q, ...filters };
  const list = useResource(`/admin/students${query({ ...filterQuery, sort, order, page, page_size: PAGE_SIZE })}`);
  const facets = useResource('/admin/students/facets');
  const { retry: reloadList } = list;
  const { retry: reloadFacets } = facets;
  const items = useMemo(() => list.data?.items || [], [list.data]);
  const total = list.data?.total || 0;
  const hasFilters = Boolean(q || Object.values(filters).some(Boolean));

  const reload = () => { reloadList(); reloadFacets(); setSelected([]); };
  const setFilter = (patch) => { setFilters((current) => ({ ...current, ...patch })); setPage(1); setSelected([]); };
  const fail = (title, cause) => toast({ title, description: errorText(cause), tone: 'error' });

  async function runAction() {
    const { kind, student } = pending;
    const base = `/admin/students/${encodeURIComponent(student.id)}`;
    if (kind === 'suspend') await v1.post(`${base}/suspend`);
    else if (kind === 'deactivate') await v1.patch(base, { status: 'inactive' });
    else if (kind === 'reactivate') await v1.post(`${base}/reactivate`);
    else if (kind === 'delete') await v1.del(base);
    else if (kind === 'unlock') await v1.post(`${base}/unlock`);
    else if (kind === 'reset') {
      const result = await v1.post(`${base}/reset-password`);
      setSecret({ password: result.temporary_password, subject: `${student.name} (${student.member_id})` });
    }
    if (kind !== 'reset') toast({ title: kind === 'delete' ? 'Student deleted' : kind === 'unlock' ? 'Sign-in unlocked' : 'Student updated', description: student.name, tone: 'success' });
    setPending(null); reload();
  }

  async function runBulk(action, group) {
    const result = await v1.post('/admin/students/bulk', { action, user_ids: selected, ...(action === 'assign_group' ? { group } : {}) });
    setBulk(null); setAssigning(false);
    if (action === 'reset_password') setBulkSecret(result);
    else toast({ title: 'Bulk action finished', description: `${result.updated} of ${result.matched} students updated.`, tone: 'success' });
    reload();
  }

  async function exportList(format) {
    setExporting(format);
    try { await downloadFile(`/admin/students/export${query({ format, ...filterQuery })}`, `students.${format}`); } catch (cause) { fail('Export failed', cause); } finally { setExporting(''); }
  }

  const toggle = (id, on) => setSelected((current) => (on ? [...new Set([...current, id])] : current.filter((value) => value !== id)));
  const allOnPage = items.length > 0 && items.every((item) => selected.includes(item.id));
  const columns = [
    ...(canManage ? [{ key: 'select', header: 'Select', sortable: false, render: (item) => <input type="checkbox" className="h-5 w-5" checked={selected.includes(item.id)} onChange={(event) => toggle(item.id, event.target.checked)} aria-label={`Select ${item.name}`} /> }] : []),
    { key: 'name', header: 'Student', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.name}</strong><span className="block text-xs text-subtle">{item.email || 'No email'}</span></span> },
    { key: 'member_id', header: 'Member ID', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]">{item.member_id}<span className="block text-xs text-subtle">{item.academic_roll_number || '—'}</span></span> },
    { key: 'department', header: 'Class', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]">{[item.department, item.academic_year ? `Year ${item.academic_year}` : '', item.batch, item.section && `Sec ${item.section}`].filter(Boolean).join(' · ') || '—'}{item.group && <span className="block text-xs text-subtle">Group {item.group}</span>}</span> },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <span className="inline-flex flex-wrap gap-1"><StatusBadge status={item.status} />{item.must_change_password && <Badge tone="warning">Password change due</Badge>}</span> },
    { key: 'last_login_at', header: 'Last sign-in', sortable: false, render: (item) => (item.last_login_at ? formatDateTime(item.last_login_at) : 'Never') },
    ...(canManage ? [{ key: 'actions', header: 'Actions', sortable: false, render: (item) => <RowActions subject={item.name}
      primary={{ label: 'Edit', icon: Pencil, ariaLabel: `Edit ${item.name}`, onClick: () => setEditor(item) }}
      items={[
        { label: 'Reset password', icon: KeyRound, onClick: () => setPending({ kind: 'reset', student: item }) },
        { label: 'Unlock sign-in', icon: LockOpen, onClick: () => setPending({ kind: 'unlock', student: item }) },
        item.status === 'active' && { label: 'Deactivate', icon: UserMinus, onClick: () => setPending({ kind: 'deactivate', student: item }) },
        item.status === 'active' && { label: 'Suspend', icon: UserX, onClick: () => setPending({ kind: 'suspend', student: item }) },
        item.status !== 'active' && { label: 'Reactivate', icon: UserCheck, onClick: () => setPending({ kind: 'reactivate', student: item }) },
        { label: 'Delete', icon: Trash2, danger: true, onClick: () => setPending({ kind: 'delete', student: item }) },
      ]} /> }] : []),
  ];

  const actions = <>
    {canManage && <Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>Add student</Button>}
    {canManage && <Button icon={FileUp} onClick={() => setImporting(true)}>Import</Button>}
    {canManage && <Button icon={Download} loading={exporting === 'csv'} onClick={() => exportList('csv')}>Export CSV</Button>}
    {canManage && <Button icon={Download} loading={exporting === 'xlsx'} onClick={() => exportList('xlsx')}>Export Excel</Button>}
    {canGroups && <Button icon={UsersRound} onClick={() => setShowGroups(true)}>Groups</Button>}
  </>;
  const copy = pending && ACTION_COPY[pending.kind];

  return <PortalShell section="Students">
    <PortalHeading eyebrow="People" title="Students" description="Create and manage student accounts, groups and temporary passwords." actions={actions} />
    <Card className="mb-4 grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput className="sm:col-span-2" label="Search students" placeholder="Search name, member ID, register number or email" value={search} onChange={(value) => { setSearch(value); setPage(1); setSelected([]); }} />
        <Select label="Sort by" value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }} options={SORTS} />
        <Select label="Order" value={order} onChange={(event) => { setOrder(event.target.value); setPage(1); }} options={[{ value: 'asc', label: 'Ascending' }, { value: 'desc', label: 'Descending' }]} />
        <Select label="Department" value={filters.department} onChange={(event) => setFilter({ department: event.target.value })} options={optionList(facets.data?.department)} />
        <Select label="Academic year" value={filters.academic_year} onChange={(event) => setFilter({ academic_year: event.target.value })} options={optionList(facets.data?.academic_year, (value) => `Year ${value}`)} />
        <Select label="Batch" value={filters.batch} onChange={(event) => setFilter({ batch: event.target.value })} options={optionList(facets.data?.batch)} />
        <Select label="Section" value={filters.section} onChange={(event) => setFilter({ section: event.target.value })} options={optionList(facets.data?.section)} />
        <Select label="Group" value={filters.group} onChange={(event) => setFilter({ group: event.target.value })} options={optionList(facets.data?.group)} />
        <Select label="Status" value={filters.status} onChange={(event) => setFilter({ status: event.target.value })} options={[{ value: '', label: 'All' }, ...STATUS_OPTIONS]} />
        {hasFilters && <div className="flex items-end"><Button onClick={() => { setSearch(''); setFilters(EMPTY_FILTERS); setPage(1); setSelected([]); }}>Clear filters</Button></div>}
      </div>
    </Card>
    {canManage && selected.length > 0 && <Card className="mb-4 flex flex-wrap items-center gap-2 p-3" role="region" aria-label="Bulk actions">
      <strong className="mr-2 text-sm" aria-live="polite">{selected.length} selected</strong>
      <Button size="sm" onClick={() => setBulk('activate')}>Activate</Button>
      <Button size="sm" onClick={() => setBulk('deactivate')}>Deactivate</Button>
      <Button size="sm" onClick={() => setBulk('suspend')}>Suspend</Button>
      <Button size="sm" onClick={() => setAssigning(true)}>Assign group</Button>
      <Button size="sm" icon={KeyRound} onClick={() => setBulk('reset_password')}>Reset passwords</Button>
      <Button size="sm" variant="ghost" onClick={() => setSelected([])}>Clear selection</Button>
    </Card>}
    {list.loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {list.error && <ErrorState title="Students could not be loaded" error={list.error} onRetry={reloadList} />}
    {list.data && <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-sm text-subtle" aria-live="polite">{total} student{total === 1 ? '' : 's'}{hasFilters ? ' match the filters' : ''}</p>
        {canManage && items.length > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={allOnPage} onChange={(event) => setSelected(event.target.checked ? items.map((item) => item.id) : [])} />Select all on this page</label>}
      </div>
      <DataTable caption="Students" columns={columns} rows={items} pageSize={PAGE_SIZE} emptyTitle={hasFilters ? 'No students match' : 'No students yet'} emptyText={hasFilters ? 'Try different filters or clear the search.' : 'Add a student or import a file to get started.'} />
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={(next) => { setPage(next); setSelected([]); }} label="Student pages" />
    </div>}

    {editor && <StudentForm student={editor === 'new' ? null : editor} canSetStatus={canManage} onClose={() => setEditor(null)}
      onSaved={(result) => { const created = editor === 'new'; setEditor(null); reload(); if (created && result.temporary_password) setSecret({ password: result.temporary_password, subject: `${result.student.name} (${result.student.member_id})` }); }} />}
    {pending && (pending.kind === 'reactivate'
      ? <ConfirmDialog title="Reactivate this student?" danger={false} confirmLabel="Reactivate" onClose={() => setPending(null)} onConfirm={runAction}><p className="m-0"><strong>{pending.student.name}</strong> will be able to sign in again.</p></ConfirmDialog>
      : <ConfirmDialog title={copy.title} danger={copy.danger !== false} confirmLabel={copy.label} onClose={() => setPending(null)} onConfirm={runAction}><p className="m-0"><strong>{pending.student.name}</strong> ({pending.student.member_id}). {copy.text}</p></ConfirmDialog>)}
    {bulk && <ConfirmDialog title={`${BULK_COPY[bulk].label} for ${selected.length} student${selected.length === 1 ? '' : 's'}?`} danger={BULK_COPY[bulk].danger} confirmLabel={BULK_COPY[bulk].label} onClose={() => setBulk(null)} onConfirm={() => runBulk(bulk)}>
      <p className="m-0">The {selected.length} selected student{selected.length === 1 ? '' : 's'} {BULK_COPY[bulk].text}</p>
    </ConfirmDialog>}
    {assigning && <AssignGroupDialog count={selected.length} groups={facets.data?.group || []} onClose={() => setAssigning(false)} onConfirm={(group) => runBulk('assign_group', group)} />}
    {importing && <StudentBulkUpload onClose={() => setImporting(false)} onCreated={async () => { reload(); }} />}
    {showGroups && <GroupsDialog canManage={canManageGroups} onClose={() => setShowGroups(false)} />}
    {secret && <TempPasswordDialog subject={secret.subject} password={secret.password} onClose={() => setSecret(null)} />}
    {bulkSecret && <BulkCredentialsDialog result={bulkSecret} onClose={() => setBulkSecret(null)} />}
  </PortalShell>;
}
