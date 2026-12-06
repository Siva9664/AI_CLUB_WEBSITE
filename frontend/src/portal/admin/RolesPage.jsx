import { useMemo, useState } from 'react';
import { KeyRound, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { v1 } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { Badge, Button, Card, EmptyState, ErrorState, Input, Modal, Skeleton, Textarea, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { errorText } from './api';
import { ConfirmDialog } from './account-shared';
import { validateRole } from './admin-rules';

function RoleForm({ role, catalog, onClose, onSaved }) {
  const toast = useToast();
  const creating = !role;
  const [form, setForm] = useState({ key: role?.key || '', name: role?.name || '', description: role?.description || '' });
  const [granted, setGranted] = useState(() => new Set(role?.permissions || []));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const groups = useMemo(() => {
    const map = new Map();
    for (const item of catalog) map.set(item.group, [...(map.get(item.group) || []), item]);
    return [...map.entries()];
  }, [catalog]);
  const toggle = (key, on) => setGranted((current) => { const next = new Set(current); if (on) next.add(key); else next.delete(key); return next; });

  async function submit(event) {
    event?.preventDefault();
    const found = validateRole(form, { creating });
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true); setFormError('');
    const permissions = [...granted].sort();
    try {
      if (creating) await v1.post('/admin/roles', { key: form.key, name: form.name.trim(), description: form.description.trim(), permissions });
      else await v1.patch(`/admin/roles/${encodeURIComponent(role.key)}`, { name: form.name.trim(), description: form.description.trim(), permissions });
      toast({ title: creating ? 'Role created' : 'Role updated', description: form.name.trim(), tone: 'success' });
      onSaved();
    } catch (cause) { setFormError(errorText(cause)); } finally { setSaving(false); }
  }

  return <Modal open onClose={onClose} size="wide" title={creating ? 'New role' : `Edit role: ${role.name}`} description="Staff can only grant permissions they hold themselves."
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{creating ? 'Create role' : 'Save changes'}</Button></>}>
    <form className="grid gap-4" onSubmit={submit} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Role key" required disabled={!creating} maxLength={41} value={form.key} onChange={(event) => setForm({ ...form, key: event.target.value })} error={errors.key} hint={creating ? 'Cannot be changed later.' : undefined} />
        <Input label="Role name" required maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} error={errors.name} />
      </div>
      <Textarea label="Description" rows={2} maxLength={500} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} />
      <div className="grid max-h-80 gap-4 overflow-auto pr-1">
        {groups.map(([group, items]) => <fieldset key={group} className="m-0 grid gap-2 border-0 p-0">
          <legend className="mb-1 text-sm font-semibold capitalize">{group}</legend>
          {items.map((item) => <label key={item.key} className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-5 w-5 flex-none" checked={granted.has(item.key)} onChange={(event) => toggle(item.key, event.target.checked)} />
            <span className="min-w-0"><span className="font-medium [overflow-wrap:anywhere]">{item.key}</span><span className="block text-xs text-subtle">{item.description}</span></span>
          </label>)}
        </fieldset>)}
      </div>
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)]" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

export default function RolesPage() {
  const toast = useToast();
  const roles = useResource('/admin/roles');
  const permissions = useResource('/admin/permissions');
  const [editor, setEditor] = useState(null);
  const [removing, setRemoving] = useState(null);
  const items = roles.data?.items || [];
  const catalog = permissions.data?.items || [];
  const { retry: reload } = roles;

  async function remove() {
    await v1.del(`/admin/roles/${encodeURIComponent(removing.key)}`);
    toast({ title: 'Role deleted', description: removing.name, tone: 'success' });
    setRemoving(null); reload();
  }

  return <PortalShell section="Roles/Permissions">
    <PortalHeading eyebrow="Administration" title="Roles and permissions" description="Roles bundle permissions. The backend enforces every permission on every request."
      actions={<Button variant="primary" icon={Plus} disabled={!catalog.length} onClick={() => setEditor('new')}>New role</Button>} />
    {(roles.loading || permissions.loading) && <div className="grid gap-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>}
    {roles.error && <ErrorState title="Roles could not be loaded" error={roles.error} onRetry={reload} />}
    {permissions.error && <ErrorState title="The permission list could not be loaded" error={permissions.error} onRetry={permissions.retry} />}
    {roles.data && (items.length === 0 ? <EmptyState icon={KeyRound} title="No roles">Create the first role.</EmptyState> : <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2" aria-label="Roles">
      {items.map((role) => <li key={role.key}><Card className="grid h-full gap-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0"><h2 className="m-0 text-lg [overflow-wrap:anywhere]">{role.name}</h2><p className="m-0 text-xs text-subtle">{role.key}</p></div>
          <span className="inline-flex flex-wrap gap-1">{role.is_system && <Badge>System</Badge>}{role.is_fixed && <Badge tone="violet" icon={Lock}>Fixed</Badge>}</span>
        </div>
        {role.description && <p className="m-0 text-sm text-muted">{role.description}</p>}
        <p className="m-0 text-sm"><strong>{role.user_count}</strong> account{role.user_count === 1 ? '' : 's'} · <strong>{role.permissions.length}</strong> permission{role.permissions.length === 1 ? '' : 's'}</p>
        <details className="text-sm"><summary className="cursor-pointer text-muted">View permissions</summary>
          <ul className="mt-2 flex list-none flex-wrap gap-1 p-0">{role.permissions.map((key) => <li key={key}><Badge>{key}</Badge></li>)}</ul>
        </details>
        <div className="mt-auto flex flex-wrap gap-2">
          {!role.is_fixed && <Button size="sm" icon={Pencil} disabled={!catalog.length} aria-label={`Edit role ${role.name}`} onClick={() => setEditor(role)}>Edit</Button>}
          {!role.is_system && !role.is_fixed && <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete role ${role.name}`} onClick={() => setRemoving(role)}>Delete</Button>}
        </div>
      </Card></li>)}
    </ul>)}
    {editor && <RoleForm role={editor === 'new' ? null : editor} catalog={catalog} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); reload(); }} />}
    {removing && <ConfirmDialog title="Delete this role?" confirmLabel="Delete role" onClose={() => setRemoving(null)} onConfirm={remove}>
      <p className="m-0">The role <strong>{removing.name}</strong> will be deleted.{removing.user_count > 0 ? ` ${removing.user_count} account(s) still use it, so the server may refuse.` : ''}</p>
    </ConfirmDialog>}
  </PortalShell>;
}
