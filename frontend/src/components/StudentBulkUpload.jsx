import { useState } from 'react';
import { Download } from 'lucide-react';
import { v1 } from '../lib/apiV1';
import { Badge, Button, DataTable, Modal, Toggle } from '../ui';
import { downloadFile, errorText } from '../portal/admin/api';

function saveCredentials(csv) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'new-student-credentials.csv';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Bulk student creation from a CSV/XLSX file: preview every row, then create the accounts. */
export default function StudentBulkUpload({ onClose, onCreated }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [created, setCreated] = useState(null);
  const [sendEmail, setSendEmail] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  function form(extra = {}) {
    const data = new FormData();
    data.append('file', file);
    for (const [key, value] of Object.entries(extra)) data.append(key, value);
    return data;
  }

  async function runPreview() {
    if (!file) { setError('Choose a .csv or .xlsx file first.'); return; }
    setBusy('preview'); setError(''); setPreview(null);
    try { setPreview(await v1.post('/admin/students/import/preview', form())); } catch (cause) { setError(errorText(cause)); } finally { setBusy(''); }
  }

  async function create() {
    setBusy('commit'); setError('');
    try {
      const result = await v1.post('/admin/students/import/commit', form({ send_email: sendEmail ? 'true' : 'false', expected_sha256: preview.file_sha256 }));
      setCreated(result); setPreview(null); setFile(null);
      await onCreated();
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(''); }
  }

  const rows = (preview?.rows || []).map((row, index) => ({ ...row, id: String(row.row ?? index) }));
  const columns = [
    { key: 'row', header: 'Row' },
    { key: 'academic_roll_number', header: 'Register number', render: (row) => row.academic_roll_number || row.member_id || '—' },
    { key: 'name', header: 'Name' },
    { key: 'errors', header: 'Problems', sortable: false, render: (row) => (row.errors?.length ? <ul className="m-0 list-disc pl-4">{row.errors.map((message) => <li key={message}>{message}</li>)}</ul> : <Badge tone="success">Valid</Badge>) },
  ];

  return <Modal open onClose={onClose} size="wide" title="Bulk student accounts" description="Each account gets a random temporary password and must change it at first sign-in."
    footer={created ? <Button variant="primary" onClick={onClose}>Done</Button> : <>
      <Button onClick={onClose}>Cancel</Button>
      <Button loading={busy === 'preview'} onClick={runPreview}>Validate and preview</Button>
      {preview && <Button variant="primary" loading={busy === 'commit'} disabled={!preview.can_commit} onClick={create}>Create {preview.valid_count} accounts</Button>}
    </>}>
    {created ? <div className="grid gap-3" role="status">
      <p className="m-0 font-semibold">{created.created} student accounts created.</p>
      <p className="m-0 text-sm text-muted">Download the temporary credentials now and deliver each one privately. They are not shown again.</p>
      <div><Button icon={Download} variant="primary" onClick={() => saveCredentials(created.credentials_csv)}>Download credentials (CSV)</Button></div>
    </div> : <div className="grid gap-4">
      <p className="m-0 text-sm text-muted">Required columns: Student Name, Register Number, Email ID. Member ID is not needed (older templates that include it still work). Format register numbers as text to keep leading zeros.</p>
      <div><Button size="sm" icon={Download} onClick={() => downloadFile('/admin/students/import/template?format=xlsx', 'student-import-template.xlsx').catch((cause) => setError(errorText(cause)))}>Download Excel template</Button></div>
      <div className="ui-field">
        <label htmlFor="student-import-file" className="ui-label">Excel or CSV file</label>
        <input id="student-import-file" type="file" accept=".xlsx,.csv" className="ui-input" disabled={Boolean(busy)} onChange={(event) => { setFile(event.target.files?.[0] || null); setPreview(null); setError(''); }} />
      </div>
      <Toggle label="Email each student their sign-in details" checked={sendEmail} onChange={setSendEmail} />
      {error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
      {preview && <section aria-label="Import preview" className="grid gap-2">
        <p className="m-0 flex flex-wrap gap-2 text-sm" role="status"><Badge>{preview.total_rows} rows</Badge><Badge tone="success">{preview.valid_count} valid</Badge><Badge tone={preview.error_count ? 'danger' : 'neutral'}>{preview.error_count} with problems</Badge></p>
        {preview.can_commit ? <p className="m-0 text-sm text-muted">No accounts have been created yet.</p> : <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">Fix the listed rows and preview again. Nothing is imported until every row is valid.</p>}
        <DataTable caption="Rows" columns={columns} rows={rows} pageSize={8} />
      </section>}
    </div>}
  </Modal>;
}
