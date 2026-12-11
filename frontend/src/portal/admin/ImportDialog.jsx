import { useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import { v1 } from '../../lib/apiV1';
import { Badge, Button, DataTable, Modal, Select, useToast } from '../../ui';
import { downloadFile, errorText } from './api';

const TYPE_OPTIONS = [{ value: 'draft', label: 'Draft (review later)' }, { value: 'pending', label: 'Submitted for review' }];
const INVALID_OPTIONS = [{ value: 'reject', label: 'Stop if any row is invalid' }, { value: 'skip', label: 'Skip invalid and duplicate rows, import the rest' }];

function skippedText(result) {
  const parts = [];
  if (result.invalid_rows) parts.push(`${result.invalid_rows} invalid`);
  if (result.duplicate_rows) parts.push(`${result.duplicate_rows} duplicate`);
  return parts.length ? `${parts.join(' and ')} row${result.skipped === 1 ? '' : 's'} skipped.` : '';
}

/** Upload a CSV/XLSX, preview invalid and duplicate rows, then commit. */
export default function ImportDialog({ bankId, onClose, onImported }) {
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [onInvalid, setOnInvalid] = useState('reject');
  const [initialStatus, setInitialStatus] = useState('draft');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const base = `/admin/question-banks/${encodeURIComponent(bankId)}/import`;

  function body(extra = {}) {
    const form = new FormData();
    form.append('file', file);
    for (const [key, value] of Object.entries(extra)) form.append(key, value);
    return form;
  }

  async function runPreview() {
    if (!file) { setError('Choose a .csv or .xlsx file first.'); return; }
    setBusy('preview'); setError(''); setPreview(null);
    try { setPreview(await v1.post(`${base}/preview`, body())); } catch (cause) { setError(errorText(cause)); } finally { setBusy(''); }
  }

  async function commit() {
    setBusy('commit'); setError('');
    try {
      const result = await v1.post(`${base}/commit`, body({ on_invalid: onInvalid, initial_status: initialStatus }));
      toast({ title: `${result.imported} question${result.imported === 1 ? '' : 's'} imported`, description: skippedText(result), tone: 'success' });
      onImported(result);
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(''); }
  }

  const rows = (preview?.rows || []).map((row) => ({ ...row, id: String(row.row) }));
  const problems = rows.filter((row) => !row.valid || row.duplicate_of);
  const columns = [
    { key: 'row', header: 'Row' },
    { key: 'status', header: 'Result', sortable: false, render: (row) => (row.valid ? <Badge tone="success">Valid</Badge> : row.duplicate_of ? <Badge tone="warning">Duplicate</Badge> : <Badge tone="danger">Invalid</Badge>) },
    { key: 'type', header: 'Type' },
    { key: 'prompt', header: 'Question', render: (row) => <span className="[overflow-wrap:anywhere]">{row.prompt || '—'}</span> },
    { key: 'errors', header: 'Problems', sortable: false, render: (row) => (row.errors?.length ? <ul className="m-0 list-disc pl-4">{row.errors.map((message) => <li key={message}>{message}</li>)}</ul> : '—') },
  ];

  return <Modal open onClose={onClose} size="wide" title="Import questions" description="Up to 5 MB and 2000 rows per file. Review the preview before anything is saved."
    footer={<>
      <Button onClick={onClose}>Close</Button>
      <Button icon={FileUp} loading={busy === 'preview'} onClick={runPreview}>Preview file</Button>
      <Button variant="primary" loading={busy === 'commit'} disabled={!preview || (preview.valid_rows === 0) || (onInvalid === 'reject' && preview.skipped_rows > 0)} onClick={commit}>Import {preview ? preview.valid_rows : ''} questions</Button>
    </>}>
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={Download} onClick={() => downloadFile('/admin/question-banks/import-template?format=csv', 'question-import-template.csv').catch((cause) => setError(errorText(cause)))}>CSV template</Button>
        <Button size="sm" icon={Download} onClick={() => downloadFile('/admin/question-banks/import-template?format=xlsx', 'question-import-template.xlsx').catch((cause) => setError(errorText(cause)))}>Excel template</Button>
      </div>
      <div className="ui-field">
        <label htmlFor="import-file" className="ui-label">File (.csv or .xlsx)</label>
        <input id="import-file" type="file" accept=".csv,.xlsx" className="ui-input" onChange={(event) => { setFile(event.target.files?.[0] || null); setPreview(null); setError(''); }} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="If rows are invalid" value={onInvalid} onChange={(event) => setOnInvalid(event.target.value)} options={INVALID_OPTIONS} />
        <Select label="Imported questions start as" value={initialStatus} onChange={(event) => setInitialStatus(event.target.value)} options={TYPE_OPTIONS} />
      </div>
      {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
      {preview && <section aria-label="Import preview" className="grid gap-3">
        <p className="m-0 flex flex-wrap gap-2 text-sm" role="status">
          <Badge>{preview.total_rows} rows</Badge><Badge tone="success">{preview.valid_rows} valid</Badge>
          <Badge tone={preview.invalid_rows ? 'danger' : 'neutral'}>{preview.invalid_rows} invalid</Badge><Badge tone={preview.duplicate_rows ? 'warning' : 'neutral'}>{preview.duplicate_rows} duplicates</Badge>
        </p>
        {preview.skipped_rows > 0 && <p className="m-0 text-sm text-muted">{onInvalid === 'skip'
          ? `${preview.valid_rows} question${preview.valid_rows === 1 ? '' : 's'} will be imported; ${preview.skipped_rows} row${preview.skipped_rows === 1 ? '' : 's'} will be skipped.`
          : 'Fix the rows below, or choose to skip invalid and duplicate rows.'}</p>}
        {problems.length > 0 ? <DataTable caption="Rows with problems" columns={columns} rows={problems} rowKey="id" pageSize={8} /> : <p className="m-0 text-sm text-muted">Every row is valid. Nothing is saved until you import.</p>}
      </section>}
    </div>
  </Modal>;
}
