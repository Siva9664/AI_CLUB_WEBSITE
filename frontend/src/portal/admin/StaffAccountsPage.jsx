import { useState } from 'react';
import { KeyRound, LockOpen, Pencil, Plus, ShieldCheck, Trash2, UserCheck, UserMinus, UserX } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { v1 } from '../../lib/apiV1';
import { allowed, P } from '../../lib/permissions';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, ErrorState, Input, Modal, Pagination, RowActions, SearchInput, Select, Skeleton, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { errorText, query } from './api';
import { ConfirmDialog, StatusBadge, TempPasswordDialog } from './account-shared';
import { STATUS_OPTIONS, useDebounced, validateStaff } from './admin-rules';

const PAGE_SIZE = 25;
const SORTS = [{ value: 'name', label: 'Name' }, { value: 'member_id', label: 'Member ID' }, { value: 'email', label: 'Email' }, { value: 'role', label: 'Role' }, { value: 'status', label: 'Status' }, { value: 'created_at', label: 'Created' }, { value: 'last_login_at', label: 'Last sign-in' }];

function StaffForm({ account, roles, onClose, onSaved }) {
  const toast = useToast();
  const creating = !account;
  const [form, setForm] = useState({ member_id: account?.member_id || '', name: account?.name || '', email: account?.email || '', role_key: account?.role_key || '', status: account?.status || 'active', send_email: false });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event?.preventDefault();
    const found = validateStaff(form, { creating });
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true); setFormError('');
    const body = { member_id: form.member_id.trim(), name: form.name.trim(), email: form.email.trim(), role_key: form.role_key.trim() };
    try {
      if (creating) {
        const result = await v1.post('/admin/accounts', { ...body, status: form.status, send_email: form.send_email });
        toast({ title: 'Account created', description: result.account.name, tone: 'success' });
        onSaved(result);
      } else {
        const changes = {};
        for (const [key, value] of Object.entries(body)) if (value !== account[key]) changes[key] = value;
        if (form.status !== account.status) changes.status = form.status;
        if (!Object.keys(changes).length) { onClose(); return; }
        const result = await v1.patch(`/admin/accounts/${encodeURIComponent(account.id)}`, changes);
        toast({ title: 'Account updated', description: result.account.name, tone: 'success' });
        onSaved(result);
      }
    } catch (cause) { setFormError(errorText(cause)); } finally { setSaving(false); }
  }

  return <Modal open onClose={onClose} title={creating ? 'Add administrator account' : 'Edit account'} description={creating ? 'A random temporary password is generated and shown once.' : 'Changing the role changes what this person can do on next sign-in.'}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Create account' : 'Save changes'}</Button></>}>
    <form className="grid gap-4" onSubmit={submit} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Member ID" required maxLength={80} value={form.member_id} onChange={set('member_id')} error={errors.member_id} />
        <Input label="Full name" required maxLength={160} value={form.name} onChange={set('name')} error={errors.name} />
        <Input label="Email" type="email" required maxLength={254} value={form.email} onChange={set('email')} error={errors.email} />
        {roles
          ? <Select label="Role" required value={form.role_key} onChange={set('role_key')} error={errors.role_key} options={[{ value: '', label: 'Choose a role' }, ...roles.map((role) => ({ value: role.key, label: role.name }))]} />
          : <Input label="Role key" required maxLength={41} value={form.role_key} onChange={set('role_key')} error={errors.role_key} />}
        <Select label="Status" value={form.status} onChange={set('status')} options={STATUS_OPTIONS} />
      </div>
      {creating && <Toggle label="Email the sign-in details" checked={form.send_email} onChange={(value) => setForm((current) => ({ ...current, send_email: value }))} />}
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

const ACTION_COPY = {
  suspend: { title: 'Suspend this account?', label: 'Suspend', text: 'The account is signed out and cannot sign in until reactivated.' },
  deactivate: { title: 'Deactivate this account?', label: 'Deactivate', text: 'The account is signed out and cannot sign in until reactivated.' },
  reset: { title: 'Reset this password?', label: 'Reset password', text: 'A new temporary password is generated and every session of the account is signed out.' },
  unlock: { title: 'Unlock sign-in?', label: 'Unlock sign-in', danger: false, text: 'Ends the waiting time caused by recent wrong passwords. The password does not change.' },
  delete: { title: 'Delete this account?', label: 'Delete account', text: 'The account is permanently deleted. Accounts with history cannot be deleted; suspend them instead.' },
};

export default function StaffAccountsPage() {
  const toast = useToast();
  const { session } = useAuth();
  const canRoles = allowed(session, P.ROLES);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [roleKey, setRoleKey] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('name');
  const [order, setOrder] = useState('asc');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [pending, setPending] = useState(null);
  const [secret, setSecret] = useState(null);
  const list = useResource(`/admin/accounts${query({ q, role_key: roleKey, status, sort, order, page, page_size: PAGE_SIZE })}`);
  const rolesResource = useResource('/admin/roles', { enabled: canRoles });
  const roles = rolesResource.data?.items || null;
  const items = list.data?.items || [];
  const total = list.data?.total || 0;
  const hasFilters = Boolean(q || roleKey || status);
  const { retry: reload } = list;

  async function runAction() {
    const { kind, account } = pending;
    const base = `/admin/accounts/${encodeURIComponent(account.id)}`;
    if (kind === 'suspend') await v1.post(`${base}/suspend`);
    else if (kind === 'deactivate') await v1.patch(base, { status: 'inactive' });
    else if (kind === 'reactivate') await v1.post(`${base}/reactivate`);
    else if (kind === 'delete') await v1.del(base);
    else if (kind === 'unlock') await v1.post(`${base}/unlock`);
    else if (kind === 'reset') {
      const result = await v1.post(`${base}/reset-password`);
      setSecret({ password: result.temporary_password, subject: `${account.name} (${account.member_id})` });
    }
    if (kind !== 'reset') toast({ title: kind === 'delete' ? 'Account deleted' : kind === 'unlock' ? 'Sign-in unlocked' : 'Account updated', description: account.name, tone: 'success' });
    setPending(null); reload();
  }

  const columns = [
    { key: 'name', header: 'Account', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]"><strong>{item.name}</strong><span className="block text-xs text-subtle">{item.email}</span></span> },
    { key: 'member_id', header: 'Member ID', sortable: false, render: (item) => <span className="[overflow-wrap:anywhere]">{item.member_id}</span> },
    { key: 'role', header: 'Role', sortable: false, render: (item) => <span className="inline-flex flex-wrap items-center gap-1">{item.role_name || item.role_key}{item.is_super_admin && <Badge tone="violet" icon={ShieldCheck}>Super admin</Badge>}</span> },
    { key: 'status', header: 'Status', sortable: false, render: (item) => <StatusBadge status={item.status} /> },
    { key: 'last_login_at', header: 'Last sign-in', sortable: false, render: (item) => (item.last_login_at ? formatDateTime(item.last_login_at) : 'Never') },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => {
      // Your own account is changed from your profile, so only Edit is offered here.
      const own = item.id === session?.id;
      return <RowActions subject={item.name}
        primary={{ label: 'Edit', icon: Pencil, ariaLabel: `Edit ${item.name}`, onClick: () => setEditor(item) }}
        items={own ? [] : [
          { label: 'Reset password', icon: KeyRound, onClick: () => setPending({ kind: 'reset', account: item }) },
          { label: 'Unlock sign-in', icon: LockOpen, onClick: () => setPending({ kind: 'unlock', account: item }) },
          item.status === 'active' && { label: 'Deactivate', icon: UserMinus, onClick: () => setPending({ kind: 'deactivate', account: item }) },
          item.status === 'active' && { label: 'Suspend', icon: UserX, onClick: () => setPending({ kind: 'suspend', account: item }) },
          item.status !== 'active' && { label: 'Reactivate', icon: UserCheck, onClick: () => setPending({ kind: 'reactivate', account: item }) },
          { label: 'Delete', icon: Trash2, danger: true, onClick: () => setPending({ kind: 'delete', account: item }) },
        ]} />;
    } },
  ];
  const copy = pending && ACTION_COPY[pending.kind];

  return <PortalShell section="Accounts">
    <PortalHeading eyebrow="Administration" title="Administrator accounts" description="Create staff accounts, assign roles and manage access. The last active Super Administrator can never lose access."
      actions={<Button variant="primary" icon={Plus} onClick={() => setEditor('new')}>Add account</Button>} />
    <Card className="mb-4 grid gap-3 p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput className="sm:col-span-2" label="Search accounts" placeholder="Search name, member ID or email" value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        {roles
          ? <Select label="Role" value={roleKey} onChange={(event) => { setRoleKey(event.target.value); setPage(1); }} options={[{ value: '', label: 'All roles' }, ...roles.map((role) => ({ value: role.key, label: role.name }))]} />
          : <Input label="Role key" value={roleKey} onChange={(event) => { setRoleKey(event.target.value); setPage(1); }} />}
        <Select label="Status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} options={[{ value: '', label: 'All' }, ...STATUS_OPTIONS]} />
        <Select label="Sort by" value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }} options={SORTS} />
        <Select label="Order" value={order} onChange={(event) => { setOrder(event.target.value); setPage(1); }} options={[{ value: 'asc', label: 'Ascending' }, { value: 'desc', label: 'Descending' }]} />
        {hasFilters && <div className="flex items-end"><Button onClick={() => { setSearch(''); setRoleKey(''); setStatus(''); setPage(1); }}>Clear filters</Button></div>}
      </div>
    </Card>
    {list.loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {list.error && <ErrorState title="Accounts could not be loaded" error={list.error} onRetry={reload} />}
    {list.data && <div className="grid gap-3">
      <p className="m-0 text-sm text-subtle" aria-live="polite">{total} account{total === 1 ? '' : 's'}</p>
      <DataTable caption="Administrator accounts" columns={columns} rows={items} pageSize={PAGE_SIZE} emptyTitle={hasFilters ? 'No accounts match' : 'No accounts yet'} emptyText={hasFilters ? 'Try different filters.' : 'Add the first administrator account.'} />
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} label="Account pages" />
    </div>}

    {editor && <StaffForm account={editor === 'new' ? null : editor} roles={roles} onClose={() => setEditor(null)}
      onSaved={(result) => { const created = editor === 'new'; setEditor(null); reload(); if (created && result.temporary_password) setSecret({ password: result.temporary_password, subject: `${result.account.name} (${result.account.member_id})` }); }} />}
    {pending && (pending.kind === 'reactivate'
      ? <ConfirmDialog title="Reactivate this account?" danger={false} confirmLabel="Reactivate" onClose={() => setPending(null)} onConfirm={runAction}><p className="m-0"><strong>{pending.account.name}</strong> will be able to sign in again.</p></ConfirmDialog>
      : <ConfirmDialog title={copy.title} danger={copy.danger !== false} confirmLabel={copy.label} onClose={() => setPending(null)} onConfirm={runAction}><p className="m-0"><strong>{pending.account.name}</strong> ({pending.account.member_id}). {copy.text}</p></ConfirmDialog>)}
    {secret && <TempPasswordDialog subject={secret.subject} password={secret.password} onClose={() => setSecret(null)} />}
  </PortalShell>;
}
