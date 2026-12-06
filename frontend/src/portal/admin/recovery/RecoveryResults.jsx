import { useState } from 'react';
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { Badge, Button, Card, useToast } from '../../../ui';

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Outcome of an apply, with the one-time temporary credentials. Dismissing clears them. */
export default function RecoveryResults({ result, onDismiss }) {
  const toast = useToast();
  const [copied, setCopied] = useState('');
  const credentials = result.credentials || [];
  const skipped = result.skipped || [];

  async function copy(key, text, what) {
    if (await copyText(text)) { setCopied(key); toast({ title: `${what} copied`, tone: 'success' }); } else toast({ title: 'Copy failed', description: 'Select the text and copy it manually.', tone: 'danger' });
  }

  return <section aria-label="Recovery results" className="grid gap-4">
    <p className="m-0 flex flex-wrap gap-2 text-sm" role="status">
      <Badge tone="success">{result.created ?? 0} created</Badge><Badge tone="cyan">{result.updated ?? 0} updated</Badge>
      <Badge tone={skipped.length ? 'warning' : 'neutral'}>{skipped.length} skipped</Badge>
    </p>
    {skipped.length > 0 && <div className="grid gap-1 text-sm"><h4 className="m-0 text-sm">Skipped</h4>
      <ul className="m-0 grid gap-1 pl-5">{skipped.map((item) => <li key={`${item.user_id}-${item.reason}`} className="[overflow-wrap:anywhere]"><code>{item.user_id}</code>: {item.reason}</li>)}</ul>
    </div>}
    {credentials.length > 0 && <Card className="grid gap-3 p-4" role="group" aria-label="Temporary credentials">
      <p className="m-0 flex items-start gap-2 text-sm font-semibold text-[var(--warning,#b54708)]" role="alert"><TriangleAlert size={18} aria-hidden="true" className="mt-0.5 flex-none" />These temporary passwords are shown once. They cannot be retrieved again after you dismiss this panel. Hand each one to its member securely.</p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {credentials.map((item) => <li key={item.member_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 p-3 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]"><span className="text-muted">Member</span> <strong>{item.member_id}</strong> <span className="text-muted">Password</span> <code>{item.temporary_password}</code></span>
          <Button size="sm" icon={copied === item.member_id ? Check : Copy} aria-label={`Copy temporary password for ${item.member_id}`} onClick={() => copy(item.member_id, item.temporary_password, 'Password')}>Copy</Button>
        </li>)}
      </ul>
      <div><Button size="sm" icon={Copy} onClick={() => copy('all', credentials.map((item) => `${item.member_id}\t${item.temporary_password}`).join('\n'), 'All credentials')}>Copy all credentials</Button></div>
    </Card>}
    <div><Button variant="primary" onClick={onDismiss}>{credentials.length ? 'I have saved the credentials, dismiss' : 'Dismiss'}</Button></div>
  </section>;
}
