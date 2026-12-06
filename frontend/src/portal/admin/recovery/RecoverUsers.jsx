import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, FileUp, UsersRound } from 'lucide-react';
import { apiV1 } from '../../../lib/apiV1';
import { useResource } from '../../../lib/useResource';
import { Button, Card } from '../../../ui';
import { errorText } from '../api';
import RecoveryConfirm from './RecoveryConfirm';
import RecoveryPreview from './RecoveryPreview';
import RecoveryResults from './RecoveryResults';
import { rowKey } from './recovery-shared';

/** Recover user accounts from a members-sheet export or the Google Sheet (backup:manage). */
export default function RecoverUsers() {
  const sheets = useResource('/admin/backups/sheets');
  const sheetsReady = Boolean(sheets.data?.enabled && sheets.data?.configured);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [filter, setFilter] = useState('all');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [expired, setExpired] = useState(false);
  const [result, setResult] = useState(null);
  const fileInput = useRef(null);

  const expiresAt = preview?.expires_at;
  useEffect(() => {
    if (!expiresAt) return undefined;
    const remaining = Date.parse(expiresAt) - Date.now();
    if (Number.isNaN(remaining)) return undefined;
    if (remaining <= 0) return undefined;
    const timer = setTimeout(() => setExpired(true), Math.min(remaining, 2_000_000_000));
    return () => clearTimeout(timer);
  }, [expiresAt]);

  function reset() {
    setPreview(null); setSelected(new Set()); setFilter('all'); setError(''); setExpired(false); setConfirming(false); setConfirmError('');
  }

  async function loadPreview(kind) {
    if (kind === 'file' && !file) { setError('Choose a .csv or .xlsx export of the members sheet first.'); return; }
    setBusy(kind); reset(); setResult(null);
    try {
      let body;
      if (kind === 'file') { body = new FormData(); body.append('file', file); } else body = { source: 'sheet' };
      const next = await apiV1('/admin/backups/recovery/preview', { method: 'POST', body });
      setPreview(next);
      if (Date.parse(next.expires_at) <= Date.now()) setExpired(true);
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(''); }
  }

  async function apply() {
    const userIds = (preview.rows || []).filter((row) => selected.has(rowKey(row))).map((row) => row.user_id);
    setBusy('apply'); setConfirmError('');
    try {
      const outcome = await apiV1('/admin/backups/recovery/apply', { method: 'POST', body: { preview_id: preview.preview_id, user_ids: userIds, confirm: true } });
      setResult(outcome);
      reset();
    } catch (cause) {
      if (cause.status === 410) { setConfirming(false); setExpired(true); } else setConfirmError(errorText(cause));
    } finally { setBusy(''); }
  }

  function startOver() {
    reset(); setFile(null); setResult(null);
    if (fileInput.current) fileInput.current.value = '';
  }

  const hasSelection = selected.size > 0;
  return <section aria-labelledby="recover-title" className="grid gap-4">
    <h2 id="recover-title" className="m-0 inline-flex items-center gap-2 text-xl"><UsersRound size={20} aria-hidden="true" className="text-link" />Recover users</h2>
    <p className="m-0 text-sm text-muted">Compare an export of the members sheet with the current accounts and restore missing or changed ones. Nothing is changed until you review the preview and confirm.</p>
    <Card className="grid gap-3 p-4">
      <div className="ui-field">
        <label htmlFor="recovery-file" className="ui-label">Members sheet export (.csv or .xlsx)</label>
        <input id="recovery-file" ref={fileInput} type="file" accept=".csv,.xlsx" className="ui-input" onChange={(event) => { setFile(event.target.files?.[0] || null); reset(); setResult(null); }} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={FileUp} loading={busy === 'file'} disabled={Boolean(busy)} onClick={() => loadPreview('file')}>Preview recovery</Button>
        <Button icon={FileSpreadsheet} loading={busy === 'sheet'} disabled={!sheetsReady || Boolean(busy)} onClick={() => loadPreview('sheet')}>Load from Google Sheet</Button>
        {!sheetsReady && <p className="m-0 text-xs text-subtle">{sheets.loading ? 'Checking Google Sheets…' : 'Google Sheets is not configured, so only file upload is available.'}</p>}
      </div>
      {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
    </Card>
    {expired && <Card className="grid gap-2 p-4" role="alert">
      <p className="m-0 font-semibold">This preview has expired</p>
      <p className="m-0 text-sm text-muted">Previews are only valid for a short time so that you never apply stale data. Nothing was changed. Load the file again to create a new preview.</p>
      <div><Button onClick={startOver}>Start over</Button></div>
    </Card>}
    {preview && !expired && <>
      <RecoveryPreview preview={preview} selected={selected} onSelectedChange={setSelected} filter={filter} onFilterChange={setFilter} disabled={Boolean(busy)} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!hasSelection || Boolean(busy)} onClick={() => { setConfirmError(''); setConfirming(true); }}>Review and apply {hasSelection ? `(${selected.size})` : ''}</Button>
        <Button onClick={startOver} disabled={Boolean(busy)}>Discard preview</Button>
      </div>
    </>}
    {confirming && preview && <RecoveryConfirm rows={preview.rows || []} selected={selected} busy={busy === 'apply'} error={confirmError} onCancel={() => setConfirming(false)} onConfirm={apply} />}
    {result && <RecoveryResults result={result} onDismiss={startOver} />}
  </section>;
}
