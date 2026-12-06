import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, KeyRound } from 'lucide-react';
import { Badge, Button, Modal } from '../../ui';
import { errorText } from './api';
import { downloadText, STATUS_TONE } from './admin-rules';

export function StatusBadge({ status }) {
  return <Badge tone={STATUS_TONE[status] || 'neutral'}>{status || 'unknown'}</Badge>;
}

/** Confirmation for destructive or disruptive actions. `onConfirm` may be async; errors are shown inline. */
export function ConfirmDialog({ title, children, confirmLabel = 'Confirm', danger = true, onConfirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  async function confirm() {
    setBusy(true); setError('');
    try { await onConfirm(); } catch (cause) { if (mounted.current) setError(errorText(cause) || 'The action could not be completed.'); } finally { if (mounted.current) setBusy(false); }
  }
  return <Modal open onClose={onClose} title={title}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={confirm}>{confirmLabel}</Button></>}>
    <div className="grid gap-3 text-sm">
      {children}
      {error && <p className="m-0 rounded-lg bg-surface-2 p-3 font-medium text-[var(--danger,#b42318)]" role="alert">{error}</p>}
    </div>
  </Modal>;
}

/**
 * Shows a one-time temporary password. The value lives only in this dialog's
 * props; closing the dialog discards it and it is never stored or logged.
 */
export function TempPasswordDialog({ title = 'Temporary password', subject, password, onClose }) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  async function copy() {
    try { await navigator.clipboard.writeText(password); setCopied(true); setCopyError(''); } catch { setCopyError('Copying was blocked. Select the password and copy it manually.'); }
  }
  return <Modal open onClose={onClose} title={title} description={subject}
    footer={<Button variant="primary" onClick={onClose}>I have saved it</Button>}>
    <div className="grid gap-3" role="status">
      <p className="m-0 text-sm text-muted">This password is shown only once and cannot be viewed again. Deliver it privately. The account must choose a new password at the next sign-in.</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 select-all rounded-lg bg-surface-2 px-3 py-2 text-base font-semibold [overflow-wrap:anywhere]" aria-label="Temporary password">{password}</code>
        <Button size="sm" icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Copied' : 'Copy password'}</Button>
      </div>
      {copyError && <p className="m-0 text-sm text-[var(--danger,#b42318)]" role="alert">{copyError}</p>}
    </div>
  </Modal>;
}

/** One-time credentials for a bulk password reset. */
export function BulkCredentialsDialog({ result, onClose }) {
  const list = result?.credentials || [];
  return <Modal open onClose={onClose} size="wide" title="Temporary passwords" description={`${list.length} password${list.length === 1 ? '' : 's'} generated`}
    footer={<Button variant="primary" onClick={onClose}>I have saved them</Button>}>
    <div className="grid gap-3" role="status">
      <p className="m-0 flex items-start gap-2 text-sm text-muted"><KeyRound size={18} aria-hidden="true" className="mt-0.5 flex-none text-link" />These passwords are shown only once. Download them now and deliver each one privately. Every account must change its password at the next sign-in.</p>
      <div><Button icon={Download} variant="primary" onClick={() => downloadText(result.credentials_csv, 'temporary-passwords.csv')}>Download credentials (CSV)</Button></div>
      <ul className="m-0 grid max-h-64 list-none gap-1 overflow-auto p-0 text-sm">
        {list.map((item) => <li key={item.member_id} className="flex flex-wrap items-center gap-2"><span className="font-semibold">{item.member_id}</span><span className="text-muted">{item.name}</span></li>)}
      </ul>
    </div>
  </Modal>;
}
