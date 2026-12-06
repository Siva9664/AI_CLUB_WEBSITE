import { useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { v1 } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Pagination, Skeleton, Tabs, Textarea, Toggle, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { LONG, groupFor, parseDraft } from './admin-rules';
import { errorText, formatBytes, query } from './api';

const HISTORY_SIZE = 20;

const draftOf = (setting) => (setting.type === 'array' ? JSON.stringify(setting.value ?? [], null, 2) : setting.type === 'boolean' ? Boolean(setting.value) : String(setting.value ?? ''));

function SettingRow({ setting, onSaved }) {
  const toast = useToast();
  const [draft, setDraft] = useState(() => draftOf(setting));
  const [isPublic, setIsPublic] = useState(setting.is_public);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = draft !== draftOf(setting) || isPublic !== setting.is_public;
  const id = `setting-${setting.key}`;

  async function save() {
    let value;
    try { value = setting.type === 'boolean' ? draft : parseDraft(setting, draft); } catch (cause) { setError(cause.message); return; }
    setSaving(true); setError('');
    try {
      const result = await v1.put(`/admin/settings/${encodeURIComponent(setting.key)}`, { value, is_public: isPublic });
      toast({ title: result.setting.changed ? 'Setting saved' : 'No changes to save', description: setting.key, tone: 'success' });
      onSaved();
    } catch (cause) { setError(errorText(cause)); } finally { setSaving(false); }
  }

  return <div className="grid gap-2 border-t border-[var(--line,rgba(127,127,127,.25))] py-4 first:border-t-0">
    {setting.type === 'boolean'
      ? <Toggle id={id} label={setting.description} description={setting.key} checked={draft} onChange={setDraft} />
      : setting.type === 'array' || LONG.test(setting.key)
        ? <Textarea id={id} label={setting.description} hint={setting.key} rows={setting.type === 'array' ? 6 : 3} value={draft} onChange={(event) => setDraft(event.target.value)} error={error || undefined} className={setting.type === 'array' ? 'font-mono text-xs' : undefined} />
        : <Input id={id} label={setting.description} hint={setting.key} value={draft} onChange={(event) => setDraft(event.target.value)} error={error || undefined} />}
    {error && setting.type === 'boolean' && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
    <div className="flex flex-wrap items-center gap-3">
      <Toggle label="Visible on the public site" checked={isPublic} onChange={setIsPublic} />
      <Button size="sm" variant="primary" icon={Save} loading={saving} disabled={!dirty} aria-label={`Save ${setting.description}`} onClick={save}>Save</Button>
      {setting.updated_at && <span className="text-xs text-subtle">Updated {formatDateTime(setting.updated_at)}{setting.updated_by_name ? ` by ${setting.updated_by_name}` : ''}</span>}
    </div>
  </div>;
}

function History() {
  const [page, setPage] = useState(1);
  const [key, setKey] = useState('');
  const history = useResource(`/admin/settings/history${query({ key, page, page_size: HISTORY_SIZE })}`);
  const show = (value) => (value === null || value === undefined ? '—' : typeof value === 'string' ? (value || '(empty)') : JSON.stringify(value));
  const columns = [
    { key: 'changed_at', header: 'When', sortable: false, render: (item) => formatDateTime(item.changed_at) },
    { key: 'key', header: 'Setting', sortable: false, render: (item) => <code className="[overflow-wrap:anywhere]">{item.key}</code> },
    { key: 'old_value', header: 'From', sortable: false, render: (item) => <span className="line-clamp-3 [overflow-wrap:anywhere]">{show(item.old_value)}</span> },
    { key: 'new_value', header: 'To', sortable: false, render: (item) => <span className="line-clamp-3 [overflow-wrap:anywhere]">{show(item.new_value)}</span> },
    { key: 'changed_by_name', header: 'Changed by', sortable: false, render: (item) => item.changed_by_name || 'System' },
  ];
  return <div className="grid gap-3">
    <Input label="Filter by setting key" placeholder="for example site.name" fieldClassName="max-w-sm" value={key} onChange={(event) => { setKey(event.target.value.trim()); setPage(1); }} />
    {history.loading && <Skeleton className="h-16" />}
    {history.error && <ErrorState title="History could not be loaded" error={history.error} onRetry={history.retry} />}
    {history.data && <>
      <DataTable caption="Settings change history" columns={columns} rows={history.data.items} pageSize={HISTORY_SIZE} emptyTitle="No changes yet" emptyText="Edits to settings are recorded here." />
      <Pagination page={page} pageSize={HISTORY_SIZE} total={history.data.total} onChange={setPage} label="History pages" />
    </>}
  </div>;
}

export default function SettingsPage() {
  const settings = useResource('/admin/settings');
  const [tab, setTab] = useState('settings');
  const grouped = useMemo(() => {
    const map = new Map();
    for (const item of (settings.data?.items || []).filter((entry) => entry.managed)) map.set(groupFor(item.key), [...(map.get(groupFor(item.key)) || []), item]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [settings.data]);
  const limits = settings.data?.upload_limits;
  const { retry } = settings;

  return <PortalShell section="Settings">
    <PortalHeading eyebrow="System" title="Settings" description="Site-wide settings. Every change is recorded in the history and the audit log. Secrets are never stored here." />
    <Tabs asFilter label="Settings views" value={tab} onChange={setTab} className="mb-5" items={[{ value: 'settings', label: 'Settings' }, { value: 'history', label: 'Change history' }]} />
    {tab === 'history' ? <History /> : <>
      {settings.loading && <div className="grid gap-3"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>}
      {settings.error && <ErrorState title="Settings could not be loaded" error={settings.error} onRetry={retry} />}
      {settings.data && <div className="grid gap-5">
        {grouped.length === 0 && <EmptyState title="No settings available" />}
        {grouped.map(([name, items]) => <Card key={name} as="section" aria-label={name} className="p-5">
          <h2 className="m-0 mb-2 text-lg">{name}</h2>
          {items.map((setting) => <SettingRow key={`${setting.key}:${setting.updated_at || ''}`} setting={setting} onSaved={retry} />)}
        </Card>)}
        {limits && <Card as="section" aria-label="Upload limits" className="grid gap-2 p-5">
          <h2 className="m-0 text-lg">Upload limits</h2>
          <p className="m-0 text-sm text-muted">Set by the server configuration and shown for reference.</p>
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-2 text-sm md:grid-cols-4">
            <div><dt className="text-xs text-subtle">Images</dt><dd className="m-0 font-medium">{formatBytes(limits.max_image_bytes)}</dd></div>
            <div><dt className="text-xs text-subtle">Documents</dt><dd className="m-0 font-medium">{formatBytes(limits.max_document_bytes)}</dd></div>
            <div><dt className="text-xs text-subtle">Videos</dt><dd className="m-0 font-medium">{formatBytes(limits.max_video_bytes)}</dd></div>
            <div><dt className="text-xs text-subtle">Student import</dt><dd className="m-0 font-medium">{formatBytes(limits.student_import_max_bytes)}, {limits.student_import_max_rows} rows</dd></div>
          </dl>
        </Card>}
        {(settings.data.items || []).some((entry) => !entry.managed) && <p className="m-0 text-sm text-subtle"><Badge>Note</Badge> Some stored keys are not managed by this API and are hidden.</p>}
      </div>}
    </>}
  </PortalShell>;
}
