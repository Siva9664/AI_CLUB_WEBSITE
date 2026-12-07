import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, CheckCircle2, CircleAlert, CircleDashed, DatabaseBackup, FileSpreadsheet, RefreshCw, ShieldCheck, Info } from 'lucide-react';
import { apiV1 } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, LoadingState, Skeleton, useToast } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { errorText, formatBytes } from './api';
import RecoverUsers from './recovery/RecoverUsers';

const RUN_TONE = { running: 'warning', queued: 'warning', succeeded: 'success', passed: 'success', failed: 'danger', blocked: 'warning', skipped: 'neutral' };
const STEP_LABEL = {
  queued: 'Queued', preparing: 'Preparing', snapshot: 'Taking a consistent snapshot', 'dumping database': 'Backing up the database',
  'archiving media': 'Archiving uploaded files', 'reading changes': 'Reading changes since the last backup',
  'writing changes': 'Writing changed records', 'archiving changed media': 'Archiving changed files', sealing: 'Encrypting and checksumming',
};
const isActive = (status) => status === 'running' || status === 'queued' || status === 'pending';
const KIND_LABEL = { full: 'Full', incremental: 'Incremental' };

export function RunStatus({ status, label }) {
  const Icon = status === 'succeeded' || status === 'passed' ? CheckCircle2 : status === 'failed' ? CircleAlert : CircleDashed;
  return <Badge tone={RUN_TONE[status] || 'neutral'} icon={Icon}>{label || status || 'unknown'}</Badge>;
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

/** True while any part of a run (database, Sheets step or restore test) is still in progress. */
function runInProgress(run) {
  if (!run) return false;
  if (isActive(run.status) || run.verify_status === 'running') return true;
  return Boolean(run.sync_sheets && run.status === 'succeeded' && (run.sheets_status == null || run.sheets_status === 'running'));
}

const totalsText = (totals) => (totals ? `${totals.new ?? 0} new, ${totals.modified ?? 0} modified, ${totals.deleted ?? 0} deleted` : '—');

function RunProgress({ run }) {
  if (!run) return null;
  const running = isActive(run.status);
  return <div className="grid gap-1 text-sm" role="status" aria-live="polite" aria-label="Backup progress">
    <p className="m-0 flex flex-wrap items-center gap-2 font-semibold">{KIND_LABEL[run.kind] || run.kind} backup<RunStatus status={run.status} /></p>
    {running && <p className="m-0 text-muted">{STEP_LABEL[run.step] || run.step || 'Working'}…</p>}
    {run.note && <p className="m-0 text-muted">{run.note}</p>}
    {run.status === 'succeeded' && <p className="m-0">Captured: {totalsText(run.counts?.totals)}{run.size_bytes ? ` · ${formatBytes(run.size_bytes)}` : ''}{run.encrypted ? ' · encrypted' : ''}</p>}
    {run.error && <p className="m-0 text-[var(--danger,#b42318)]">{run.error}</p>}
    {run.sync_sheets && run.status === 'succeeded' && <p className="m-0 flex flex-wrap items-center gap-2">Google Sheets: <RunStatus status={run.sheets_status || 'running'} label={run.sheets_status || 'waiting'} />{run.sheets_error && <span className="text-muted">{run.sheets_error}</span>}</p>}
  </div>;
}

function Stat({ label, children }) {
  return <div><dt className="text-xs text-subtle">{label}</dt><dd className="m-0 font-medium">{children}</dd></div>;
}

function RestoreNotice() {
  return <Card className="flex min-w-0 max-w-full gap-3 p-4" role="note">
    <Info size={20} aria-hidden="true" className="mt-0.5 flex-none text-link" />
    <div className="grid min-w-0 flex-1 gap-1 text-sm [overflow-wrap:anywhere]">
      <p className="m-0 font-semibold">Restoring over the live database is not possible from this screen</p>
      <p className="m-0 text-muted">&quot;Test restore&quot; restores the backup chain (the full backup and every incremental backup after it) into a temporary scratch database, compares every table&apos;s row count with the backup and then discards it. The live database is never touched. A real restore is performed by an operator on the server.</p>
    </div>
  </Card>;
}

function Overview({ data }) {
  const pending = data.pending || {};
  const tables = Object.entries(pending.tables || {});
  return <Card className="grid gap-4 p-5" aria-label="Backup status">
    <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-4">
      <Stat label="Last successful backup">{data.last_success_at ? formatDateTime(data.last_success_at) : 'Never'}</Stat>
      <Stat label="Type">{data.last_backup ? KIND_LABEL[data.last_backup.kind] : '—'}</Stat>
      <Stat label="Pending changes">{pending.since_last_backup ? totalsText(pending.totals) : 'Everything (no backup yet)'}</Stat>
      <Stat label="Encryption">{data.encryption?.enabled ? 'On (GPG public key)' : data.encryption?.required ? 'Required — key missing' : 'Off'}</Stat>
    </dl>
    {tables.length > 0 && <details>
      <summary className="cursor-pointer text-sm text-muted">Changes by table ({tables.length})</summary>
      <ul className="m-0 mt-2 grid list-none gap-1 p-0 text-sm">
        {tables.map(([name, counts]) => <li key={name}><code>{name}</code>: {totalsText(counts)}{counts.truncated ? ', emptied' : ''}</li>)}
      </ul>
    </details>}
    {(pending.tracking_gaps || []).length > 0 && <p className="m-0 rounded-lg bg-surface-2 p-3 text-sm" role="alert">
      <strong>Change tracking gap:</strong> {pending.tracking_gaps.join(', ')} — incremental backups cannot see changes to these tables. Take a full backup and ask an operator to run the database migrations.
    </p>}
    {!data.restore_test?.available && <p className="m-0 text-xs text-subtle">Restore tests need a restore database role on the server (RESTORE_ADMIN_URL); until then they report “blocked” after checking file integrity.</p>}
    {data.restore_test?.available && data.encryption?.enabled && !data.restore_test?.can_decrypt && <p className="m-0 text-xs text-subtle">The backup secret key is not on this server, so restore tests of encrypted backups stop after the integrity check (“blocked”).</p>}
  </Card>;
}

function TakeBackupForm({ disabled, busy, onStart, sheetsReady }) {
  const [kind, setKind] = useState('incremental');
  const [syncSheets, setSyncSheets] = useState(true);
  const [fullResync, setFullResync] = useState(false);
  function submit(event) {
    event.preventDefault();
    onStart({ kind, sync_sheets: syncSheets, full_resync: syncSheets && fullResync });
  }
  return <form onSubmit={submit} className="grid gap-3" aria-label="Take a backup">
    <fieldset className="m-0 flex flex-wrap gap-4 border-0 p-0">
      <legend className="mb-1 text-sm font-semibold">Backup type</legend>
      {[['incremental', 'Incremental', 'Only records added, changed or deleted since the last successful backup.'],
        ['full', 'Full', 'The complete database and every uploaded file.']].map(([value, label, hint]) => (
        <label key={value} className="flex max-w-xs items-start gap-2 text-sm">
          <input type="radio" name="backup-kind" value={value} checked={kind === value} onChange={() => setKind(value)} className="mt-1 h-4 w-4 flex-none" />
          <span><span className="font-semibold">{label}</span><span className="block text-muted">{hint}</span></span>
        </label>))}
    </fieldset>
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4" checked={syncSheets} onChange={(event) => setSyncSheets(event.target.checked)} />
      Also update Google Sheets (essential member details only){sheetsReady ? '' : ' — not configured, will be skipped'}
    </label>
    {syncSheets && <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4" checked={fullResync} onChange={(event) => setFullResync(event.target.checked)} />
      Rebuild the spreadsheet in full instead of sending only changes
    </label>}
    <div><Button type="submit" variant="primary" icon={Archive} loading={busy} disabled={disabled}>Take Backup</Button></div>
  </form>;
}

function BackupsSection({ pollMs }) {
  const toast = useToast();
  const overview = useResource('/admin/backups');
  const [page, setPage] = useState(1);
  const history = useResource(`/admin/backups/runs?page=${page}&page_size=10`);
  const [busy, setBusy] = useState('');
  const [watched, setWatched] = useState(null);
  const [mode, setMode] = useState('backup');
  const { retry: reloadOverview } = overview;
  const { retry: reloadHistory } = history;
  const refresh = useCallback(() => { reloadOverview(); reloadHistory(); }, [reloadOverview, reloadHistory]);
  const running = overview.data?.running;
  const watchId = watched && runInProgress(watched) ? watched.id : (running ? running.id : null);

  usePoll(watchId, (id) => apiV1(`/admin/backups/runs/${encodeURIComponent(id)}`), {
    intervalMs: pollMs,
    onUpdate: (result) => setWatched(result.run),
    onDone: (result) => {
      if (runInProgress(result.run)) return false;
      const run = result.run;
      if (mode === 'verify') {
        toast({ title: `Restore test ${run.verify_status}`, description: run.verify_detail?.error || run.verify_detail?.reason || '',
          tone: run.verify_status === 'passed' ? 'success' : run.verify_status === 'blocked' ? 'warning' : 'danger' });
      } else {
        toast({ title: run.status === 'succeeded' ? 'Backup finished' : 'Backup failed', description: run.error || run.sheets_error || '',
          tone: run.status === 'succeeded' ? 'success' : 'danger' });
      }
      refresh();
      return true;
    },
  });

  async function act(key, path, body) {
    setBusy(key);
    try {
      const result = await apiV1(path, { method: 'POST', body });
      setMode(key === 'verify' ? 'verify' : 'backup');
      setWatched(key === 'verify' ? { ...result.run, verify_status: 'running' } : result.run);
      refresh();
    } catch (cause) {
      toast({ title: cause.status === 409 ? 'Not possible right now' : 'Could not start', description: errorText(cause), tone: 'danger' });
    } finally { setBusy(''); }
  }

  const active = Boolean(watchId);
  const data = overview.data;
  const runs = history.data;
  const columns = [
    { key: 'started_at', header: 'Started', render: (item) => formatDateTime(item.started_at) || '—' },
    { key: 'kind', header: 'Type', render: (item) => <span>{KIND_LABEL[item.kind] || item.kind}{item.requested_kind !== item.kind ? <span className="block text-xs text-subtle">requested {item.requested_kind}</span> : null}</span> },
    { key: 'status', header: 'Status', render: (item) => <RunStatus status={item.status} /> },
    { key: 'changes', header: 'New / modified / deleted', sortable: false, render: (item) => (item.counts?.totals ? `${item.counts.totals.new} / ${item.counts.totals.modified} / ${item.counts.totals.deleted}` : '—') },
    { key: 'size', header: 'Size', render: (item) => (item.size_bytes ? `${formatBytes(item.size_bytes)}${item.encrypted ? ' · encrypted' : ''}` : '—') },
    { key: 'sheets', header: 'Google Sheets', sortable: false, render: (item) => (item.sync_sheets ? <RunStatus status={item.sheets_status || (item.status === 'failed' ? 'skipped' : 'running')} label={item.sheets_status || (item.status === 'failed' ? 'not run' : 'waiting')} /> : 'Not requested') },
    { key: 'verify', header: 'Restore test', sortable: false, render: (item) => (item.verify_status ? <RunStatus status={item.verify_status} /> : 'Not tested') },
    { key: 'actions', header: 'Actions', sortable: false, render: (item) => <div className="flex flex-wrap gap-1">
      {item.status === 'failed' && <Button size="sm" icon={RefreshCw} disabled={active} loading={busy === `retry-${item.id}`} onClick={() => act(`retry-${item.id}`, `/admin/backups/runs/${item.id}/retry`)}>Retry</Button>}
      {item.status === 'succeeded' && <Button size="sm" icon={ShieldCheck} disabled={active} loading={busy === 'verify'} aria-label={`Test restore of the backup started ${formatDateTime(item.started_at)}`} onClick={() => act('verify', `/admin/backups/runs/${item.id}/verify`)}>Test restore</Button>}
      {item.status === 'succeeded' && item.sync_sheets && ['failed', 'skipped'].includes(item.sheets_status) && <Button size="sm" icon={FileSpreadsheet} disabled={active} onClick={() => act(`sheets-${item.id}`, `/admin/backups/runs/${item.id}/sheets/retry`)}>Retry Sheets</Button>}
    </div> },
    { key: 'detail', header: 'Details', sortable: false, render: (item) => <span className="text-xs text-muted [overflow-wrap:anywhere]">{item.error || item.verify_detail?.error || item.verify_detail?.reason || item.note || (item.verify_detail?.restore === 'passed' ? `Restored ${item.verify_detail.rows} rows in ${item.verify_detail.tables} tables` : '')}</span> },
  ];

  return <section aria-labelledby="backups-title" className="grid gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="backups-title" className="m-0 inline-flex items-center gap-2 text-xl"><DatabaseBackup size={20} aria-hidden="true" className="text-link" />Database backups</h2>
      <Button size="sm" icon={RefreshCw} onClick={refresh}>Refresh</Button>
    </div>
    {overview.loading && <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>}
    {overview.error && <ErrorState title="Backups could not be loaded" error={overview.error} onRetry={overview.retry} />}
    {data && <>
      <Overview data={data} />
      <Card className="grid gap-4 p-5">
        <TakeBackupForm disabled={active || Boolean(busy)} busy={busy === 'take'} sheetsReady={data.sheets?.state === 'ready'} onStart={(body) => act('take', '/admin/backups', body)} />
        {(watched || running) && <RunProgress run={watched || running} />}
      </Card>
      <p className="m-0 text-sm text-subtle">Backups are written to <code>{data.directory}</code>. Backups run only when an administrator takes one; nothing is scheduled.</p>
    </>}
    <div className="grid gap-2">
      <h3 className="m-0 text-base">Backup history</h3>
      {history.loading && <Skeleton className="h-12" />}
      {history.error && <ErrorState title="Backup history could not be loaded" error={history.error} onRetry={history.retry} />}
      {runs && (runs.items?.length
        ? <DataTable caption="Backup history" columns={columns} rows={runs.items} pageSize={10} />
        : <EmptyState icon={Archive} title="No backups yet">Take the first backup with the form above. The first backup is always a full backup.</EmptyState>)}
      {runs && runs.total > runs.page_size && <div className="flex items-center justify-end gap-2 text-sm">
        <Button size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Newer</Button>
        <span aria-live="polite">Page {page}</span>
        <Button size="sm" disabled={page * runs.page_size >= runs.total} onClick={() => setPage((value) => value + 1)}>Older</Button>
      </div>}
    </div>
  </section>;
}

const SHEET_LABEL = { students: 'Students', administrators: 'Administrators', groups: 'Groups' };

const MISSING_LABEL = {
  GOOGLE_SHEETS_ENABLED: 'Turn on Google Sheets sync',
  GOOGLE_SHEETS_SPREADSHEET_ID: 'Spreadsheet link (or ID)',
  GOOGLE_SHEETS_CREDENTIALS_FILE: 'Service-account credentials file',
  GOOGLE_SERVICE_ACCOUNT_FILE: 'Service-account credentials file',
  GOOGLE_SHEETS_SPREADSHEET_URL: 'Spreadsheet URL',
};

export function SheetsPanel() {
  const status = useResource('/admin/backups/sheets');
  const [page, setPage] = useState(1);
  const runsResource = useResource(`/admin/backups/sheets/runs?page=${page}&page_size=10`);
  const { retry: reloadStatus } = status;
  const { retry: reloadRuns } = runsResource;
  const refresh = useCallback(() => { reloadStatus(); reloadRuns(); }, [reloadStatus, reloadRuns]);

  const info = status.data;
  const ready = Boolean(info?.enabled && info?.configured);
  const runs = runsResource.data;
  const runColumns = [
    { key: 'kind', header: 'Kind', render: (item) => (item.kind === 'reconcile' ? 'Full reconcile' : item.kind === 'incremental' ? 'Incremental' : item.kind || '—') },
    { key: 'status', header: 'Status', render: (item) => <RunStatus status={item.status} /> },
    { key: 'started_at', header: 'Started', render: (item) => formatDateTime(item.started_at || item.created_at) || '—' },
    { key: 'finished_at', header: 'Finished', render: (item) => formatDateTime(item.finished_at) || '—' },
    { key: 'rows', header: 'Rows (written / removed)', render: (item) => (item.rows_upserted == null ? '—' : `${item.rows_upserted} / ${item.rows_removed ?? 0}`) },
    { key: 'per_sheet', header: 'By worksheet', sortable: false, render: (item) => (item.per_sheet && Object.keys(item.per_sheet).length
      ? Object.entries(item.per_sheet).map(([sheet, c]) => `${SHEET_LABEL[sheet] || sheet} ${c.written}/${c.removed}`).join(' · ') : '—') },
    { key: 'backup', header: 'Backup', sortable: false, render: (item) => (item.backup_run_id ? 'With backup' : 'Before backups') },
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
        <div><dt className="text-xs text-subtle">Worksheets</dt><dd className="m-0 font-medium [overflow-wrap:anywhere]">{info.worksheets ? [info.worksheets.students, info.worksheets.administrators, info.worksheets.groups].join(', ') : '—'}</dd></div>
        <div><dt className="text-xs text-subtle">Last sync</dt><dd className="m-0 font-medium">{info.last_sync_at ? formatDateTime(info.last_sync_at) : 'Never'}</dd></div>
        <div><dt className="text-xs text-subtle">Last reconciliation</dt><dd className="m-0 font-medium">{info.last_reconciliation_at ? formatDateTime(info.last_reconciliation_at) : 'Never'}</dd></div>
        <div><dt className="text-xs text-subtle">Rows tracked</dt><dd className="m-0 font-medium">{info.rows_tracked ?? 0}</dd></div>
        <div><dt className="text-xs text-subtle">Pending changes</dt><dd className="m-0 font-medium">{info.pending_changes ?? 0}</dd></div>
      </dl>
      {info.last_error && <p className="m-0 rounded-lg bg-surface-2 p-3 text-sm" role="alert"><strong>Last error:</strong> {info.last_error}</p>}
      <p className="m-0 text-sm text-muted">The spreadsheet is updated only as part of <strong>Take Backup</strong>: the first synchronisation sends every member, later ones send only changes. Passwords, tokens, access codes and answers are never sent.</p>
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
    <PortalHeading eyebrow="System" title="Backup/Restore" description="Take full or incremental backups, test that they restore, and keep essential member details in Google Sheets." />
    <div className="grid gap-10">
      <RestoreNotice />
      <BackupsSection pollMs={pollMs} />
      <SheetsPanel />
      <RecoverUsers />
    </div>
  </PortalShell>;
}
