import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button, useToast } from '../../ui';
import { downloadFile, errorText, query } from './api';

/** Extra columns an administrator may add to the results report; none are included unless chosen. */
const OPTIONAL_RESULT_COLUMNS = Object.freeze([
  { id: 'department', label: 'Department' },
  { id: 'year', label: 'Year' },
  { id: 'section', label: 'Section' },
  { id: 'submission_date', label: 'Submission date' },
  { id: 'submission_time', label: 'Submission time' },
  { id: 'duration', label: 'Duration' },
  { id: 'correct', label: 'Correct answers' },
  { id: 'incorrect', label: 'Incorrect answers' },
  { id: 'unanswered', label: 'Unanswered questions' },
]);

function resultsExportPath(assessmentId, format, columns = []) {
  const params = { format };
  if (columns.length) params.columns = columns.join(',');
  return `/admin/assessments/${encodeURIComponent(assessmentId)}/results/export${query(params)}`;
}

/** Excel (default), CSV and PDF downloads of the academic results summary, with optional extra columns. */
export default function ResultsDownload({ assessmentId, size = 'md' }) {
  const toast = useToast();
  const [columns, setColumns] = useState([]);
  const [busy, setBusy] = useState('');
  const toggle = (id) => setColumns((current) => (current.includes(id) ? current.filter((value) => value !== id) : OPTIONAL_RESULT_COLUMNS.map((item) => item.id).filter((value) => value === id || current.includes(value))));
  async function download(format) {
    setBusy(format);
    try { await downloadFile(resultsExportPath(assessmentId, format, columns), `results.${format}`); }
    catch (cause) { toast({ title: 'Download failed', description: errorText(cause), tone: 'danger' }); }
    finally { setBusy(''); }
  }
  return <div className="grid gap-2">
    <div className="flex flex-wrap gap-2" role="group" aria-label="Download results report">
      <Button size={size} variant="primary" icon={Download} loading={busy === 'xlsx'} onClick={() => download('xlsx')}>Excel</Button>
      {['csv', 'pdf'].map((format) => <Button key={format} size={size} icon={Download} loading={busy === format} onClick={() => download(format)}>{format.toUpperCase()}</Button>)}
    </div>
    <p className="m-0 text-xs text-subtle">One row per eligible student: S.No, name, register number, marks obtained, total marks, percentage and status. Answers, activity and internal IDs are never included; review individual attempts on the review page.</p>
    <details className="text-sm">
      <summary className="cursor-pointer text-link">Optional columns{columns.length ? ` (${columns.length} added)` : ''}</summary>
      <fieldset className="mt-2 flex flex-wrap gap-2 border-0 p-0">
        <legend className="sr-only">Optional columns to add to the report</legend>
        {OPTIONAL_RESULT_COLUMNS.map((item) => <label key={item.id} className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 has-[:checked]:border-[var(--cyan)]">
          <input type="checkbox" className="h-4 w-4" checked={columns.includes(item.id)} onChange={() => toggle(item.id)} />{item.label}</label>)}
      </fieldset>
    </details>
  </div>;
}
