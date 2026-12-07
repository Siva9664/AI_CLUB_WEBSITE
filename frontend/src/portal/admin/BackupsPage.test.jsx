import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import { formatBytes } from './api';
import BackupsPage from './BackupsPage';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const RUN = {
  id: 'run-1', kind: 'full', requested_kind: 'full', status: 'succeeded', step: null, started_at: '2026-03-01T10:00:00Z', finished_at: '2026-03-01T10:01:00Z',
  counts: { totals: { new: 120, modified: 0, deleted: 0 } }, size_bytes: 5_242_880, encrypted: true, error: null, note: null,
  verify_status: null, verify_detail: null, sync_sheets: true, sheets_status: 'skipped', sheets_error: 'Google Sheets is disabled or not configured.',
};
const FAILED = { ...RUN, id: 'run-2', kind: 'incremental', requested_kind: 'incremental', status: 'failed', counts: {}, size_bytes: null, error: 'pg_dump failed: disk full', sheets_status: null, started_at: '2026-03-02T10:00:00Z' };
const OVERVIEW = {
  last_success_at: '2026-03-01T10:01:00Z', last_backup: RUN, running: null, directory: '/srv/ai-club/backups/runs',
  pending: { since_last_backup: true, totals: { new: 3, modified: 2, deleted: 1, truncated: 0 }, tables: { users: { new: 3, modified: 2, deleted: 1, truncated: 0 } }, tracking_gaps: [] },
  encryption: { enabled: true, required: true }, restore_test: { available: true, can_decrypt: false }, sheets: { state: 'disabled' },
};
const HISTORY = { items: [FAILED, RUN], total: 2, page: 1, page_size: 10 };
const NOT_CONFIGURED = { enabled: false, configured: false, state: 'disabled', missing: ['GOOGLE_SHEETS_SPREADSHEET_ID', 'GOOGLE_SHEETS_CREDENTIALS_FILE'], spreadsheet_id_suffix: null, worksheets: { students: 'Students', administrators: 'Administrators', groups: 'Student Groups' }, last_sync_at: null, last_status: null, last_error: null, last_reconciliation_at: null, rows_tracked: 0, pending_changes: 0 };
const CONFIGURED = { ...NOT_CONFIGURED, enabled: true, configured: true, state: 'ready', missing: [], spreadsheet_id_suffix: 'a1b2', last_sync_at: '2026-03-01T09:00:00Z', last_status: 'succeeded', rows_tracked: 42, pending_changes: 3 };
const EMPTY_RUNS = { items: [], total: 0, page: 1, page_size: 10 };
const BASE_ROUTES = {
  '/api/v1/admin/backups': OVERVIEW, '/api/v1/admin/backups/runs': HISTORY,
  '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS,
};

function setup(routes) {
  const handle = mockFetch({ ...CSRF, ...BASE_ROUTES, ...routes });
  renderWithProviders(<BackupsPage pollMs={5} />, { path: '/admin/backups', auth });
  return handle;
}

describe('formatBytes', () => {
  it('formats sizes', () => {
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(5_242_880)).toBe('5.0 MB');
    expect(formatBytes(null)).toBe('—');
  });
});

describe('backup and restore page', () => {
  it('shows the last backup, pending changes and history, and states that live restore is impossible', async () => {
    setup({});
    expect(await screen.findByText('Restoring over the live database is not possible from this screen')).toBeInTheDocument();
    const status = await screen.findByLabelText('Backup status');
    expect(within(status).getByText('3 new, 2 modified, 1 deleted')).toBeInTheDocument();
    expect(within(status).getByText('On (GPG public key)')).toBeInTheDocument();
    expect(screen.getByText(/secret key is not on this server/)).toBeInTheDocument();
    const table = await screen.findByRole('table', { name: 'Backup history' });
    expect(within(table).getByText('pg_dump failed: disk full')).toBeInTheDocument();
    expect(within(table).getByText('120 / 0 / 0')).toBeInTheDocument();
    expect(within(table).getByText('5.0 MB · encrypted')).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Retry Sheets' })).toBeInTheDocument();
    expect(screen.getByText(/nothing is scheduled/)).toBeInTheDocument();
  });

  it('shows an empty state before the first backup', async () => {
    setup({ '/api/v1/admin/backups': { ...OVERVIEW, last_success_at: null, last_backup: null, pending: { since_last_backup: false, totals: {}, tables: {}, tracking_gaps: [] } },
      '/api/v1/admin/backups/runs': EMPTY_RUNS });
    expect(await screen.findByText('No backups yet')).toBeInTheDocument();
    expect(screen.getByText('Everything (no backup yet)')).toBeInTheDocument();
  });

  it('takes an incremental backup with the Sheets step and follows its progress', async () => {
    let polls = 0;
    const started = { ...RUN, id: 'r9', kind: 'incremental', requested_kind: 'incremental', status: 'running', step: 'queued', sheets_status: null };
    const { calls } = setup({
      'POST /api/v1/admin/backups': () => jsonResponse({ run: started }, 202),
      '/api/v1/admin/backups/runs/r9': () => {
        polls += 1;
        if (polls < 2) return jsonResponse({ run: { ...started, step: 'writing changes' } });
        return jsonResponse({ run: { ...started, status: 'succeeded', step: null, counts: { totals: { new: 3, modified: 2, deleted: 1 } }, sheets_status: 'succeeded', sheets_error: null } });
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Take Backup' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/backups')?.body)
      .toEqual({ kind: 'incremental', sync_sheets: true, full_resync: false }));
    const progress = await screen.findByRole('status', { name: 'Backup progress' });
    await waitFor(() => expect(within(progress).getByText('Captured: 3 new, 2 modified, 1 deleted · 5.0 MB · encrypted')).toBeInTheDocument());
    expect(within(progress).getAllByText('succeeded').length).toBeGreaterThan(0);
    expect(polls).toBeGreaterThanOrEqual(2);
  });

  it('can take a full backup without Google Sheets and reports a busy server', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/backups': () => jsonResponse({ error: 'A backup is already running', code: 'CONFLICT' }, 409) });
    await userEvent.click(await screen.findByRole('radio', { name: /Full/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Also update Google Sheets/ }));
    expect(screen.queryByRole('checkbox', { name: /Rebuild the spreadsheet/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Take Backup' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ kind: 'full', sync_sheets: false, full_resync: false }));
    expect(await screen.findByText('Not possible right now')).toBeInTheDocument();
  });

  it('retries a failed backup', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/backups/runs/run-2/retry': () => jsonResponse({ run: { ...FAILED, id: 'r10', status: 'running', error: null } }, 202),
      '/api/v1/admin/backups/runs/r10': { run: { ...FAILED, id: 'r10', status: 'succeeded', error: null, sync_sheets: false } } });
    await userEvent.click((await screen.findAllByRole('button', { name: 'Retry' }))[0]);
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/run-2/retry'))).toBe(true));
    expect(await screen.findByText('Backup finished')).toBeInTheDocument();
  });

  it('runs an isolated restore test and shows a blocked outcome honestly', async () => {
    const { calls } = setup({
      'POST /api/v1/admin/backups/runs/run-1/verify': () => jsonResponse({ run: { ...RUN, verify_status: 'running' } }, 202),
      '/api/v1/admin/backups/runs/run-1': { run: { ...RUN, verify_status: 'blocked', verify_detail: { integrity: 'passed', reason: 'Integrity verified. The secret key is not on this server.' } } },
    });
    await userEvent.click((await screen.findAllByRole('button', { name: /Test restore of the backup/ }))[0]);
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/run-1/verify'))).toBe(true));
    expect(await screen.findByText('Restore test blocked')).toBeInTheDocument();
  });
});

describe('Google Sheets panel', () => {
  it('shows the missing configuration as a checklist and explains that sync happens with backups', async () => {
    setup({});
    const checklist = await screen.findByRole('group', { name: 'Setup checklist' });
    expect(within(checklist).getByText('Spreadsheet link (or ID)')).toBeInTheDocument();
    expect(within(checklist).getByText('Service-account credentials file')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync changes now' })).not.toBeInTheDocument();
    expect(screen.getAllByText(/only as part of/).length).toBeGreaterThan(0);
    expect(await screen.findByText('No sync runs yet')).toBeInTheDocument();
  });

  it('shows status and history when configured', async () => {
    setup({ '/api/v1/admin/backups/sheets': CONFIGURED,
      '/api/v1/admin/backups/sheets/runs': { items: [{ id: 's1', kind: 'incremental', status: 'succeeded', started_at: '2026-03-01T10:00:00Z', finished_at: '2026-03-01T10:00:05Z', rows_upserted: 4, rows_removed: 0, per_sheet: { students: { written: 3, removed: 0 }, administrators: { written: 0, removed: 0 }, groups: { written: 1, removed: 0 } }, backup_run_id: 'run-1' }], total: 1, page: 1, page_size: 10 } });
    expect(await screen.findByText('42')).toBeInTheDocument();
    expect((await screen.findAllByText('4 / 0')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Students 3/0 · Administrators 0/0 · Groups 1/0').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Students, Administrators, Student Groups').length).toBeGreaterThan(0);
  });
});

const FUTURE = new Date(Date.now() + 10 * 60_000).toISOString();
const PREVIEW = {
  preview_id: 'p1', expires_at: FUTURE,
  summary: { total: 5, create: 1, update: 1, unchanged: 1, conflict: 1, invalid: 1 },
  rows: [
    { row: 2, user_id: 'u-new', member_id: 'M-100', name: 'New Member', action: 'create', changes: { email: [null, 'new@example.test'] }, problems: [] },
    { row: 3, user_id: 'u-upd', member_id: 'M-101', name: 'Changed Member', action: 'update', changes: { name: ['Old Name', 'Changed Member'], password_hash: ['aaa', 'bbb'] }, problems: [] },
    { row: 4, user_id: 'u-same', member_id: 'M-102', name: 'Same Member', action: 'unchanged', changes: {}, problems: [] },
    { row: 5, user_id: 'u-conf', member_id: 'M-103', name: 'Conflict Member', action: 'conflict', changes: {}, problems: ['Email already belongs to another account'] },
    { row: 6, user_id: null, member_id: '', name: 'Broken Row', action: 'invalid', changes: {}, problems: ['Member ID is missing'] },
  ],
};
const RECOVERY_BASE = BASE_ROUTES;

/** mockFetch parses request bodies as JSON, so multipart bodies are recorded and replaced by a marker. */
function recordMultipart(handle) {
  const inner = globalThis.fetch;
  const forms = [];
  vi.stubGlobal('fetch', (input, init = {}) => {
    if (init.body instanceof FormData) { forms.push(init.body); return inner(input, { ...init, body: JSON.stringify({ multipart: true }) }); }
    return inner(input, init);
  });
  return { ...handle, forms };
}

function setupUpload(routes) {
  const { calls, fetchMock } = mockFetch({ ...CSRF, ...routes });
  const handle = recordMultipart({ calls, fetchMock });
  renderWithProviders(<BackupsPage pollMs={5} />, { path: '/admin/backups', auth });
  return handle;
}

async function uploadAndPreview(routes) {
  const handle = setupUpload({ ...RECOVERY_BASE, ...routes });
  const input = await screen.findByLabelText(/Members sheet export/);
  await userEvent.upload(input, new File(['member_id\nM-100'], 'members.csv', { type: 'text/csv' }));
  await userEvent.click(screen.getByRole('button', { name: 'Preview recovery' }));
  await screen.findByRole('region', { name: 'Recovery preview' });
  return handle;
}

describe('recover users', () => {
  it('uploads a file as multipart and renders classification, diffs and reasons', async () => {
    const { forms } = await uploadAndPreview({ 'POST /api/v1/admin/backups/recovery/preview': PREVIEW });
    expect(forms).toHaveLength(1);
    expect(forms[0].get('file').name).toBe('members.csv');
    const items = [...screen.getByRole('list', { name: 'Preview rows' }).querySelectorAll(':scope > li')];
    expect(items).toHaveLength(5);
    const byAction = (action) => items.find((item) => item.dataset.action === action);
    expect(within(byAction('create')).getByText('Create')).toBeInTheDocument();
    expect(within(byAction('update')).getByText('Old Name')).toBeInTheDocument();
    expect(within(byAction('update')).getAllByText('(hidden)').length).toBe(2);
    expect(within(byAction('conflict')).getByText('Email already belongs to another account')).toBeInTheDocument();
    expect(within(byAction('invalid')).getByText('Member ID is missing')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Preview summary' })).getByText('1 conflict')).toBeInTheDocument();
  });

  it('filters by action and never allows selecting conflict, invalid or unchanged rows', async () => {
    await uploadAndPreview({ 'POST /api/v1/admin/backups/recovery/preview': PREVIEW });
    for (const name of [/Row 4, .*cannot be applied/, /Row 5, .*cannot be applied/, /Row 6, .*cannot be applied/]) expect(screen.getByRole('checkbox', { name })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Select row 2/ })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Select all create and update rows shown' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Row 5, .*cannot be applied/ })).not.toBeChecked();
    await userEvent.selectOptions(screen.getByLabelText('Show rows'), 'conflict');
    expect(screen.getByRole('list', { name: 'Preview rows' }).querySelectorAll(':scope > li')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Select all create and update rows shown' })).toBeDisabled();
  });

  it('confirms before applying, sends only the selected users and shows credentials once', async () => {
    const outcome = { created: 1, updated: 1, skipped: [], credentials: [{ member_id: 'M-100', temporary_password: 'Temp-Pass-123' }] };
    const { calls } = await uploadAndPreview({ 'POST /api/v1/admin/backups/recovery/preview': PREVIEW, 'POST /api/v1/admin/backups/recovery/apply': outcome });
    await userEvent.click(screen.getByRole('button', { name: 'Review and apply' }));
    expect(screen.getByRole('button', { name: /^Review and apply/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Select row 2/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Select row 3/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Review and apply/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Apply these changes?' });
    expect(within(dialog).getByText(/will be created with a temporary password/).closest('li')).toHaveTextContent('1 account');
    expect(calls.some((call) => call.path.endsWith('/recovery/apply'))).toBe(false);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply 2 changes' }));
    expect(await screen.findByText('Temp-Pass-123')).toBeInTheDocument();
    expect(calls.find((call) => call.path.endsWith('/recovery/apply')).body).toEqual({ preview_id: 'p1', user_ids: ['u-new', 'u-upd'], confirm: true });
    expect(screen.getByText(/shown once/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Recovery preview' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /dismiss/ }));
    expect(screen.queryByText('Temp-Pass-123')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Temp-Pass-123');
  });

  it('copies a temporary password to the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await uploadAndPreview({
      'POST /api/v1/admin/backups/recovery/preview': PREVIEW,
      'POST /api/v1/admin/backups/recovery/apply': { created: 1, updated: 0, skipped: [{ user_id: 'u-upd', reason: 'Changed since preview' }], credentials: [{ member_id: 'M-100', temporary_password: 'Temp-Pass-123' }] },
    });
    await userEvent.click(screen.getByRole('checkbox', { name: /Select row 2/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Review and apply/ }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Apply/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Copy temporary password for M-100' }));
    expect(writeText).toHaveBeenCalledWith('Temp-Pass-123');
    expect(screen.getByText(/Changed since preview/)).toBeInTheDocument();
  });

  it('reports an expired preview returned by the server and asks to start over', async () => {
    await uploadAndPreview({
      'POST /api/v1/admin/backups/recovery/preview': PREVIEW,
      'POST /api/v1/admin/backups/recovery/apply': () => jsonResponse({ error: 'The preview has expired.', code: 'PREVIEW_EXPIRED' }, 410),
    });
    await userEvent.click(screen.getByRole('checkbox', { name: /Select row 2/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Review and apply/ }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /^Apply/ }));
    expect(await screen.findByText('This preview has expired')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Recovery preview' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('treats a preview that arrives already expired as expired', async () => {
    setupUpload({ ...RECOVERY_BASE, 'POST /api/v1/admin/backups/recovery/preview': { ...PREVIEW, expires_at: '2020-01-01T00:00:00Z' } });
    await userEvent.upload(await screen.findByLabelText(/Members sheet export/), new File(['x'], 'members.csv', { type: 'text/csv' }));
    await userEvent.click(screen.getByRole('button', { name: 'Preview recovery' }));
    expect(await screen.findByText('This preview has expired')).toBeInTheDocument();
  });

  it('loads from the Google Sheet only when configured', async () => {
    setup({ ...RECOVERY_BASE, '/api/v1/admin/backups/sheets': CONFIGURED, 'POST /api/v1/admin/backups/recovery/preview': PREVIEW });
    const button = screen.getByRole('button', { name: 'Load from Google Sheet' });
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await screen.findByRole('region', { name: 'Recovery preview' });
  });

  it('disables the Google Sheet source when Sheets is not configured and shows API errors', async () => {
    setupUpload({ ...RECOVERY_BASE, 'POST /api/v1/admin/backups/recovery/preview': () => jsonResponse({ error: 'The file is not a members export.' }, 400) });
    expect(await screen.findByRole('button', { name: 'Load from Google Sheet' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Preview recovery' }));
    expect(await screen.findByText('Choose a .csv or .xlsx export of the members sheet first.')).toBeInTheDocument();
    await userEvent.upload(screen.getByLabelText(/Members sheet export/), new File(['x'], 'bad.csv', { type: 'text/csv' }));
    await userEvent.click(screen.getByRole('button', { name: 'Preview recovery' }));
    expect(await screen.findByText('The file is not a members export.')).toBeInTheDocument();
  });
});
