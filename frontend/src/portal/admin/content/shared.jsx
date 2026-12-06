import { useEffect, useRef, useState } from 'react';
import { History, ImagePlus, Trash2 } from 'lucide-react';
import { v1 } from '../../../lib/apiV1';
import { formatDateTime } from '../../../site/format';
import { Badge, Button, Input, Modal, Select, Skeleton, Textarea, Toggle } from '../../../ui';
import { errorText } from '../api';
import { STATUS_TONE, toBody, toForm, validate } from './form-utils';

export function StatusPill({ status }) {
  return <Badge tone={STATUS_TONE[status] || 'neutral'}>{status || 'unknown'}</Badge>;
}

/** Image upload through the media library; keeps only the file id. */
export function ImageField({ label, value, onChange, hint }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function pick(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true); setError('');
    try {
      const body = new FormData();
      body.append('file', file);
      const uploaded = await v1.post('/admin/content/media', body);
      if (uploaded.kind !== 'image') throw new Error('Choose an image file.');
      onChange(uploaded.id);
    } catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  }
  return <div className="ui-field">
    <span className="ui-label">{label}</span>
    <div className="flex flex-wrap items-center gap-3">
      {value && <img src={`/api/v1/media/${value}`} alt="" className="h-16 w-16 rounded-lg object-cover" />}
      <input ref={input} type="file" accept="image/*" className="sr-only" aria-label={`${label} file`} onChange={pick} />
      <Button size="sm" icon={ImagePlus} loading={busy} onClick={() => input.current?.click()}>{value ? 'Replace image' : 'Upload image'}</Button>
      {value && <Button size="sm" variant="ghost" icon={Trash2} onClick={() => onChange(null)}>Remove</Button>}
    </div>
    {hint && !error && <p className="ui-hint m-0">{hint}</p>}
    {error && <p className="ui-error m-0" role="alert">{error}</p>}
  </div>;
}

export function FieldInput({ field, value, error, onChange }) {
  const common = { label: field.label, required: field.required, hint: field.hint, error, value: value ?? '' };
  const set = (event) => onChange(event.target.value);
  if (field.type === 'textarea') return <Textarea {...common} rows={field.rows || 4} maxLength={field.maxLength} onChange={set} fieldClassName={field.wide ? 'sm:col-span-2' : undefined} />;
  if (field.type === 'lines' || field.type === 'links') return <Textarea {...common} rows={field.rows || 4} onChange={set} fieldClassName="sm:col-span-2" />;
  if (field.type === 'select') return <Select {...common} options={field.options} onChange={set} />;
  if (field.type === 'checkbox') return <Toggle label={field.label} description={field.hint} checked={Boolean(value)} onChange={onChange} />;
  if (field.type === 'image') return <ImageField label={field.label} value={value} hint={field.hint} onChange={onChange} />;
  const type = field.type === 'datetime' ? 'datetime-local' : field.type === 'date' ? 'date' : field.type === 'url' ? 'url' : 'text';
  return <Input {...common} type={type} maxLength={field.maxLength} onChange={set} />;
}

/** Modal form for create/edit over a field list. */
export function EntityFormDialog({ title, description, fields, item, submitLabel, onClose, onSubmit, extra }) {
  const [form, setForm] = useState(() => toForm(fields, item));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  async function submit(event) {
    event?.preventDefault();
    const found = validate(fields, form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true); setFormError('');
    try { await onSubmit(toBody(fields, form), form); } catch (cause) { setFormError(errorText(cause)); setSaving(false); }
  }
  return <Modal open onClose={onClose} size="wide" title={title} description={description}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={saving} onClick={submit}>{submitLabel}</Button></>}>
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={submit} noValidate>
      {fields.map((field) => <FieldInput key={field.key} field={field} value={form[field.key]} error={errors[field.key]} onChange={(value) => setForm((current) => ({ ...current, [field.key]: value }))} />)}
      {extra}
      {formError && <p className="m-0 text-sm font-medium text-[var(--danger,#b42318)] sm:col-span-2" role="alert">{formError}</p>}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
    </form>
  </Modal>;
}

/** Revision history with restore. `path` is the entity URL without the trailing /revisions. */
export function RevisionsDialog({ path, name, onClose, onRestored }) {
  const [state, setState] = useState({ loading: true, items: [], error: '' });
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    v1.get(`${path}/revisions`).then((data) => live && setState({ loading: false, items: data.items || [], error: '' }))
      .catch((cause) => live && setState({ loading: false, items: [], error: errorText(cause) }));
    return () => { live = false; };
  }, [path]);
  async function restore(revision) {
    setBusy(revision); setError('');
    try { await v1.post(`${path}/revisions/${revision}/restore`); onRestored(); } catch (cause) { setError(errorText(cause)); setBusy(null); }
  }
  return <Modal open onClose={onClose} size="wide" title="Revision history" description={name} footer={<Button onClick={onClose}>Close</Button>}>
    {state.loading && <Skeleton className="h-16" />}
    {state.error && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{state.error}</p>}
    {!state.loading && !state.error && state.items.length === 0 && <p className="m-0 text-sm text-muted">No revisions yet.</p>}
    <ul className="m-0 grid list-none gap-2 p-0">
      {state.items.map((revision, index) => <li key={revision.revision} className="ui-card flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
        <span><strong>#{revision.revision}</strong> · {revision.action}{index === 0 && ' (latest)'}<span className="block text-subtle">{revision.created_by_name || 'System'} · {formatDateTime(revision.created_at)}</span></span>
        {index > 0 && <Button size="sm" icon={History} loading={busy === revision.revision} aria-label={`Restore revision ${revision.revision}`} onClick={() => restore(revision.revision)}>Restore</Button>}
      </li>)}
    </ul>
    {error && <p className="mb-0 mt-3 text-sm text-[var(--danger,#b42318)]" role="alert">{error}</p>}
  </Modal>;
}
