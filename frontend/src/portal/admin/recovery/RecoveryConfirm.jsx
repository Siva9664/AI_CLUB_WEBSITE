import { Button, Modal } from '../../../ui';
import { rowKey } from './recovery-shared';

/** Summarises what will change before the apply request is sent. */
export default function RecoveryConfirm({ rows, selected, busy, error, onCancel, onConfirm }) {
  const chosen = rows.filter((row) => selected.has(rowKey(row)));
  const creates = chosen.filter((row) => row.action === 'create');
  const updates = chosen.filter((row) => row.action === 'update');
  const fieldCount = updates.reduce((total, row) => total + Object.keys(row.changes || {}).length, 0);
  return <Modal open onClose={busy ? () => {} : onCancel} title="Apply these changes?" description="Review the summary. Nothing has been changed yet."
    footer={<>
      <Button onClick={onCancel} disabled={busy}>Cancel</Button>
      <Button variant="primary" loading={busy} onClick={onConfirm}>Apply {chosen.length} {chosen.length === 1 ? 'change' : 'changes'}</Button>
    </>}>
    <div className="grid gap-3 text-sm">
      <ul className="m-0 grid gap-1.5 pl-5">
        <li><strong>{creates.length}</strong> {creates.length === 1 ? 'account' : 'accounts'} will be created with a temporary password.</li>
        <li><strong>{updates.length}</strong> {updates.length === 1 ? 'account' : 'accounts'} will be updated ({fieldCount} {fieldCount === 1 ? 'field' : 'fields'} overwritten with the backup values).</li>
      </ul>
      <p className="m-0 text-muted">New accounts must change the temporary password at first sign-in. The passwords are shown once after applying.</p>
      {error && <p className="m-0 text-[var(--danger,#b42318)]" role="alert">{error}</p>}
    </div>
  </Modal>;
}
