import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, CheckCircle2, CircleAlert, CircleDashed, DatabaseBackup, FileSpreadsheet, RefreshCw, ShieldCheck, ShieldAlert, Info } from 'lucide-react';
import { apiV1 } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, LoadingState, Skeleton, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { errorText, formatBytes } from './api';
import RecoverUsers from './recovery/RecoverUsers';

const RUN_TONE = { running: 'warning', queued: 'warning', succeeded: 'success', failed: 'danger' };
const KIND_LABEL = { 'backup.create': 'Backup', 'backup.verify': 'Isolated restore check' };
const isActive = (status) => status === 'running' || status === 'queued' || status === 'pending';

export function RunStatus({ status }) {
  const Icon = status === 'succeeded' ? CheckCircle2 : status === 'failed' ? CircleAlert : CircleDashed;
  return <Badge tone={RUN_TONE[status] || 'neutral'} icon={Icon}>{status || 'unknown'}</Badge>;
}

/** Polls `load()` until `done(result)` is true or the component unmounts. */
function usePoll(runId, load, { intervalMs, onUpdate, onDone }) {
  const callbacks = useRef({ load, onUpdate, onDone });
  useEffect(() => { callbacks.current = { load, onUpdate, onDone }; });
  useEffect(() => {
    if (!runId) return undefined;
    let cancelled = false;
    let timer = null;
    async function tick() {
      try {
        const result = await callbacks.current.load(runId);
        if (cancelled) return;
        callbacks.current.onUpdate(result);
        if (callbacks.current.onDone(result)) return;
      } catch { /* try again on the next tick */ }
      if (!cancelled) timer = setTimeout(tick, intervalMs);
    }
    timer = setTimeout(tick, intervalMs);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [runId, intervalMs]);
}

function RunSummary({ run }) {
  if (!run) return null;
  const detail = run.detail || {};
  return <div className="grid gap-1 text-sm" role="status" aria-live="polite" aria-label="Latest operation">
    <p className="m-0 flex flex-wrap items-center gap-2 font-semibold">{KIND_LABEL[run.kind] || run.kind}<RunStatus status={run.status} /></p>
    {run.started_at && <p className="m-0 text-muted">Started {formatDateTime(run.started_at)}{run.finished_at ? `, finished ${formatDateTime(run.finished_at)}` : ''}</p>}
    {run.kind === 'backup.verify' && run.status === 'succeeded' && <p className="m-0 font-semibold">Isolated restore check passed. The live database was not touched.</p>}
    {detail.backup && <p className="m-0 text-muted">Created backup <code>{detail.backup}</code></p>}
    {detail.error && <p className="m-0 text-[var(--danger,#b42318)]">{detail.error}</p>}
    {detail.output && !isActive(run.status) && <details><summary className="cursor-pointer text-muted">Script output</summary><pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-xs">{detail.output}</pre></details>}
  </div>;
}

function RestoreNotice() {
  return <Card className="flex gap-3 p-4" role="note">
    <Info size={20} aria-hidden="true" className="mt-0.5 flex-none text-link" />
    <div className="grid gap-1 text-sm">
      <p className="m-0 font-semibold">Restoring over the live database is not possible from this screen</p>
      <p className="m-0 text-muted">&quot;Verify (isolated restore)&quot; restores the backup into a temporary scratch database, compares its row counts with the backup manifest and then discards it. The live database is never touched. A real restore must be performed by an operator on the server with the restore script.</p>
    </div>
  </Card>;
}

function BackupsSection({ pollMs }) {
  const toast = useToast();
  const { data, error, loading, retry } = useResource('/admin/backups');
  const [label, setLabel] = useState('manual');
  const [busy, setBusy] = useState('');
  const [run, setRun] = useState(null);
  const [labelError, setLabelError] = useState('');
  const active = run && isActive(run.status) ? run.id : null;

  usePoll(active, (id) => apiV1(`/admin/backups/runs/${encodeURIComponent(id)}`), {
    intervalMs: pollMs,
    onUpdate: (result) => setRun(result.run),
    onDone: (result) => {
      if (isActive(result.run.status)) return false;
      toast({ title: result.run.status === 'succeeded' ? 'Operation finished' : 'Operation failed', description: KIND_LABEL[result.run.kind] || '', tone: result.run.status === 'succeeded' ? 'success' : 'danger' });
      retry();
      return true;
    },
  });

  async function start(kind, name) {
    setBusy(kind === 'create' ? 'create' : name);
    try {
      const result = kind === 'create'
        ? await apiV1('/admin/backups', { method: 'POST', body: { label: label.trim() || 'manual' } })
        : await apiV1(`/admin/backups/${encodeURIComponent(name)}/verify`, { method: 'POST' });
      setRun(result.run);
    } catch (cause) {
      toast({ title: cause.status === 409 ? 'Already running' : 'Could not start', description: errorText(cause), tone: 'danger' });
    } finally { setBusy(''); }
  }

  function create(event) {
    event.preventDefault();
    const value = label.trim() || 'manual';
    if (!/^[a-z0-9-]{1,40}$/.test(value)) { setLabelError('Use 1 to 40 lowercase letters, digits or hyphens.'); return; }
    setLabelError('');
    start('create');
  }

  const items = data?.items || [];
  const runs = data?.runs || [];
  const columns = [
    { key: 'name', header: 'Backup', render: (item) => <span className="font-semibold [overflow-wrap:anywhere]">{item.name}{item.label ? <span className="ml-2 text-xs font-normal text-subtle">{item.label}</span> : null}</span> },
    { key: 'created_at', header: 'Created', render: (item) => (item.created_at ? formatDateTime(item.created_at) : '—'), sortValue: (item) => item.created_at || item.name },
    { key: 'size_bytes', header: 'Size', render: (item) => formatBytes(item.size_bytes) },
    { key: 'checksums', header: 'Checksums', sortable: false, render: (item) => (item.has_checksums
      ? <Badge tone="success" icon={ShieldCheck}>SHA-256 sums present</Badge>
      : <Badge tone="warning" icon={ShieldAlert}>No checksums</Badge>) },
    { key: 'complete', header: 'Manifest', sortable: false, render: (item) => (item.complete ? <Badge tone="success">Complete</Badge> : <Badge tone="danger">Incomplete</Badge>) },
    { key: 'actions', header: 'Action', sortable: false, render: (item) => <Button size="sm" icon={ShieldCheck} loading={busy === item.name} disabled={Boolean(active)} aria-label={`Verify ${item.name} (isolated restore)`} onClick={() => start('verify', item.name)}>Verify (isolated restore)</Button> },
  ];
  const runColumns = [
    { key: 'kind', header: 'Operation', render: (item) => KIND_LABEL[item.kind] || item.kind },
    { key: 'status', header: 'Status', render: (item) => <RunStatus status={item.status} /> },
    { key: 'started_at', header: 'Started', render: (item) => formatDateTime(item.started_at) || '—' },
    { key: 'finished_at', header: 'Finished', render: (item) => formatDateTime(item.finished_at) || '—' },
    { key: 'result', header: 'Result', sortable: false, render: (item) => item.detail?.backup || item.detail?.error || '—' },
  ];

  return <section aria-labelledby="backups-title" className="grid gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 id="backups-title" className="m-0 inline-flex items-center gap-2 text-xl"><DatabaseBackup size={20} aria-hidden="true" className="text-link" />Database backups</h2>
      <form onSubmit={create} className="flex flex-wrap items-end gap-2" aria-label="Create a backup">
        <Input label="Backup label" value={label} onChange={(event) => setLabel(event.target.value)} error={labelError} hint="Lowercase letters, digits, hyphens" maxLength={40} fieldClassName="w-52" />
        <Button type="submit" variant="primary" icon={Archive} loading={busy === 'create'} disabled={Boolean(active)}>Create backup</Button>
      </form>
    </div>
    {run && <Card className="p-4"><RunSummary run={run} /></Card>}
    {loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {error && <ErrorState title="Backups could not be loaded" error={error} onRetry={retry} />}
    {data && <>
      <p className="m-0 text-sm text-subtle">Backup directory: <code>{data.directory}</code></p>
      {items.length === 0
        ? <EmptyState icon={Archive} title="No backups yet">Create the first backup with the button above.</EmptyState>
        : <DataTable caption="Backups" columns={columns} rows={items} rowKey="name" pageSize={10} initialSort={{ key: 'created_at', direction: 'desc' }} />}
      {runs.length > 0 && <div className="grid gap-2"><h3 className="m-0 text-base">Recent operations</h3><DataTable caption="Recent backup operations" columns={runColumns} rows={runs} pageSize={5} /></div>}
    </>}
  </section>;
}

const MISSING_LABEL = {
  GOOGLE_SHEETS_ENABLED: 'Turn on Google Sheets sync',
  GOOGLE_SHEETS_SPREADSHEET_ID: 'Spreadsheet ID',
  GOOGLE_SHEETS_CREDENTIALS_FILE: 'Service-account credentials file',
  GOOGLE_SERVICE_ACCOUNT_FILE: 'Service-account credentials file',
  GOOGLE_SHEETS_WORKSHEET: 'Worksheet name',
};

export function SheetsPanel({ pollMs }) {
  const toast = useToast();
  const status = useResource('/admin/backups/sheets');
  const [page, setPage] = useState(1);
  const runsResource = useResource(`/admin/backups/sheets/runs?page=${page}&page_size=10`);
  const [busy, setBusy] = useState('');
  const [watching, setWatching] = useState(null);
  const { retry: reloadStatus } = status;
  const { retry: reloadRuns } = runsResource;

  const refresh = useCallback(() => { reloadStatus(); reloadRuns(); }, [reloadStatus, reloadRuns]);

  usePoll(watching, async () => {
    const result = await apiV1('/admin/backups/sheets/runs?page=1&page_size=10');
    return result;
  }, {
    intervalMs: pollMs,
    onUpdate: () => refresh(),
    onDone: (result) => {
      const item = (result.items || []).find((entry) => String(entry.id ?? entry.run_id) === String(watching));
      if (!item || isActive(item.status)) return false;
      setWatching(null);
      toast({ title: item.status === 'succeeded' ? 'Sync finished' : 'Sync failed', description: item.error || '', tone: item.status === 'succeeded' ? 'success' : 'danger' });
      return true;
    },
  });

  async function sync(kind) {
    setBusy(kind);
    try {
      const result = await apiV1('/admin/backups/sheets/sync', { method: 'POST', body: { kind } });
      setWatching(result.run_id);
      toast({ title: kind === 'reconcile' ? 'Full reconcile started' : 'Sync started', tone: 'success' });
      refresh();
    } catch (cause) {
      toast({ title: cause.status === 409 ? 'A sync is already running' : cause.status === 400 ? 'Google Sheets is not configured' : 'Sync could not start', description: cause.status === 409 || cause.status === 400 ? '' : errorText(cause), tone: cause.status === 409 ? 'warning' : 'danger' });
      refresh();
    } finally { setBusy(''); }
  }

  const info = status.data;
  const ready = Boolean(info?.enabled && info?.configured);
  const runs = runsResource.data;
  const runColumns = [
    { key: 'kind', header: 'Kind', render: (item) => (item.kind === 'reconcile' ? 'Full reconcile' : item.kind === 'incremental' ? 'Incremental' : item.kind || '—') },
    { key: 'status', header: 'Status', render: (item) => <RunStatus status={item.status} /> },
    { key: 'started_at', header: 'Started', render: (item) => formatDateTime(item.started_at || item.created_at) || '—' },
    { key: 'finished_at', header: 'Finished', render: (item) => formatDateTime(item.finished_at) || '—' },
    { key: 'rows', header: 'Rows (written / removed)', render: (item) => (item.rows_upserted == null ? '—' : `${item.rows_upserted} / ${item.rows_removed ?? 0}`) },
    { key: 'error', header: 'Error', sortable: false, render: (item) => item.error || '—' },
  ];

  return <section aria-labelledby="sheets-title" className="grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="sheets-title" className="m-0 inline-flex items-center gap-2 text-xl"><FileSpreadsheet size={20} aria-hidden="true" className="text-link" />Google Sheets sync</h2>
      <Button size="sm" icon={RefreshCw} onClick={refresh}>Refresh status</Button>
    </div>
    {status.loading && <LoadingState label="Loading Google Sheets status…" />}
    {status.error && <ErrorState title="Google Sheets status could not be loaded" error={status.error} onRetry={status.retry} />}
    {info && <Card className="grid gap-4 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={ready ? 'success' : 'warning'}>{ready ? 'Configured' : info.configured ? 'Turned off' : 'Not configured'}</Badge>
        {info.last_status && <RunStatus status={info.last_status} />}
      </div>
      {!ready && <div className="grid gap-2" role="group" aria-label="Setup checklist">
        <p className="m-0 text-sm font-semibold">{info.enabled ? 'Complete the setup to enable syncing' : 'Google Sheets sync is turned off'}</p>
        <ul className="m-0 grid list-none gap-1.5 p-0 text-sm">
          {!info.enabled && <li className="flex items-center gap-2"><CircleDashed size={16} aria-hidden="true" className="text-subtle" />Enable the integration in the server settings</li>}
          {(info.missing || []).map((key) => <li key={key} className="flex items-center gap-2"><CircleAlert size={16} aria-hidden="true" className="text-[var(--warning,#b54708)]" /><span>{MISSING_LABEL[key] || key}</span><Badge tone="warning">Missing</Badge></li>)}
        </ul>
        <p className="m-0 text-xs text-subtle">These values are set in the server environment, never in this panel. Credentials are not shown here.</p>
      </div>}
      <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4">
        <div><dt className="text-xs text-subtle">Spreadsheet</dt><dd className="m-0 font-medium">{info.spreadsheet_id_suffix ? `…${info.spreadsheet_id_suffix}` : '—'}</dd></div>
        <div><dt className="text-xs text-subtle">Worksheet</dt><dd className="m-0 font-medium [overflow-wrap:anywhere]">{info.worksheet || '—'}</dd></div>
        <div><dt className="text-xs text-subtle">Last sync</dt><dd className="m-0 font-medium">{info.last_sync_at ? formatDateTime(info.last_sync_at) : 'Never'}</dd></div>
        <div><dt className="text-xs text-subtle">Last reconciliation</dt><dd className="m-0 font-medium">{info.last_reconciliation_at ? formatDateTime(info.last_reconciliation_at) : 'Never'}</dd></div>
        <div><dt className="text-xs text-subtle">Rows tracked</dt><dd className="m-0 font-medium">{info.rows_tracked ?? 0}</dd></div>
        <div><dt className="text-xs text-subtle">Pending changes</dt><dd className="m-0 font-medium">{info.pending_changes ?? 0}</dd></div>
      </dl>
      {info.last_error && <p className="m-0 rounded-lg bg-surface-2 p-3 text-sm" role="alert"><strong>Last error:</strong> {info.last_error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" icon={RefreshCw} loading={busy === 'incremental'} disabled={!ready || Boolean(busy) || Boolean(watching)} onClick={() => sync('incremental')}>Sync changes now</Button>
        <Button icon={RefreshCw} loading={busy === 'reconcile'} disabled={!ready || Boolean(busy) || Boolean(watching)} onClick={() => sync('reconcile')}>Full reconcile</Button>
      </div>
      {!ready && <p className="m-0 text-xs text-subtle">Manual sync is available once the configuration is complete.</p>}
    </Card>}
    <div className="grid gap-2">
      <h3 className="m-0 text-base">Sync runs</h3>
      {runsResource.loading && <Skeleton className="h-12" />}
      {runsResource.error && <ErrorState title="Sync runs could not be loaded" error={runsResource.error} onRetry={runsResource.retry} />}
      {runs && (runs.items?.length
        ? <DataTable caption="Google Sheets sync runs" columns={runColumns} rows={runs.items.map((item, index) => ({ ...item, id: item.id ?? item.run_id ?? `run-${index}` }))} pageSize={10} />
        : <EmptyState title="No sync runs yet">Runs appear here after the first sync.</EmptyState>)}
      {runs && runs.total > runs.page_size && <div className="flex items-center justify-end gap-2 text-sm">
        <Button size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Newer</Button>
        <span aria-live="polite">Page {page}</span>
        <Button size="sm" disabled={page * runs.page_size >= runs.total} onClick={() => setPage((value) => value + 1)}>Older</Button>
      </div>}
    </div>
  </section>;
}

export default function BackupsPage({ pollMs = 2000 }) {
  return <PortalShell section="Backup/Restore">
    <PortalHeading eyebrow="System" title="Backup/Restore" description="Create database backups, check that they can be restored, and keep the member list mirrored to Google Sheets." />
    <div className="grid gap-10">
      <RestoreNotice />
      <BackupsSection pollMs={pollMs} />
      <SheetsPanel pollMs={pollMs} />
      <RecoverUsers />
    </div>
  </PortalShell>;
}
