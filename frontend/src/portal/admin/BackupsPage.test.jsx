import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../test/utils';
import { formatBytes } from './api';
import BackupsPage from './BackupsPage';

const auth = authValue({ session: ADMIN });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const BACKUP = { name: '20260301T100000Z-manual', created_at: '2026-03-01T10:00:00Z', label: 'manual', size_bytes: 5_242_880, has_checksums: true, complete: true, has_media: true, files: [] };
const UNSIGNED = { name: '20260228T100000Z-old', created_at: '2026-02-28T10:00:00Z', label: 'old', size_bytes: 900, has_checksums: false, complete: false, has_media: false, files: [] };
const LIST = { directory: '/srv/ai-club/backups', items: [BACKUP, UNSIGNED], total: 2, runs: [] };
const NOT_CONFIGURED = { enabled: false, configured: false, missing: ['GOOGLE_SHEETS_SPREADSHEET_ID', 'GOOGLE_SHEETS_CREDENTIALS_FILE'], spreadsheet_id_suffix: null, worksheet: 'Members', last_sync_at: null, last_status: null, last_error: null, last_reconciliation_at: null, rows_tracked: 0, pending_changes: 0 };
const CONFIGURED = { ...NOT_CONFIGURED, enabled: true, configured: true, missing: [], spreadsheet_id_suffix: 'a1b2', last_sync_at: '2026-03-01T09:00:00Z', last_status: 'succeeded', rows_tracked: 42, pending_changes: 3 };
const EMPTY_RUNS = { items: [], total: 0, page: 1, page_size: 10 };

function setup(routes) {
  const handle = mockFetch({ ...CSRF, ...routes });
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
  it('lists backups with size, date and checksum status and states that live restore is impossible', async () => {
    setup({ '/api/v1/admin/backups': LIST, '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS });
    expect(await screen.findByText('Restoring over the live database is not possible from this screen')).toBeInTheDocument();
    const rows = (await screen.findAllByText(BACKUP.name)).map((node) => node.closest('tr')).filter(Boolean);
    expect(rows.length).toBeGreaterThan(0);
    expect(within(rows[0]).getByText('5.0 MB')).toBeInTheDocument();
    expect(within(rows[0]).getByText('SHA-256 sums present')).toBeInTheDocument();
    expect(screen.getAllByText('No checksums').length).toBeGreaterThan(0);
  });

  it('shows an empty state when there are no backups', async () => {
    setup({ '/api/v1/admin/backups': { ...LIST, items: [], total: 0 }, '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS });
    expect(await screen.findByText('No backups yet')).toBeInTheDocument();
  });

  it('creates a backup and polls the run until it succeeds', async () => {
    let polls = 0;
    const { calls } = setup({
      '/api/v1/admin/backups': LIST,
      'POST /api/v1/admin/backups': () => jsonResponse({ run: { id: 'r1', kind: 'backup.create', status: 'running', started_at: '2026-03-01T10:00:00Z', finished_at: null, detail: {} } }, 202),
      '/api/v1/admin/backups/runs/r1': () => { polls += 1; return jsonResponse({ run: { id: 'r1', kind: 'backup.create', status: polls < 2 ? 'running' : 'succeeded', started_at: '2026-03-01T10:00:00Z', finished_at: '2026-03-01T10:01:00Z', detail: { backup: '20260301T100100Z-manual' } } }); },
      '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Create backup' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/backups')?.body).toEqual({ label: 'manual' }));
    expect(await screen.findByText('20260301T100100Z-manual')).toBeInTheDocument();
    expect(polls).toBeGreaterThanOrEqual(2);
  });

  it('rejects an invalid label without calling the API', async () => {
    const { calls } = setup({ '/api/v1/admin/backups': LIST, '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS });
    fireEvent.change(await screen.findByLabelText(/Backup label/), { target: { value: 'Bad Label!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create backup' }));
    expect(await screen.findByText('Use 1 to 40 lowercase letters, digits or hyphens.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
  });

  it('verifies a backup in isolation and shows the outcome', async () => {
    const { calls } = setup({
      '/api/v1/admin/backups': LIST,
      [`POST /api/v1/admin/backups/${BACKUP.name}/verify`]: () => jsonResponse({ run: { id: 'v1', kind: 'backup.verify', status: 'running', started_at: '2026-03-01T10:00:00Z', finished_at: null, detail: {} } }, 202),
      '/api/v1/admin/backups/runs/v1': { run: { id: 'v1', kind: 'backup.verify', status: 'failed', started_at: '2026-03-01T10:00:00Z', finished_at: '2026-03-01T10:02:00Z', detail: { error: 'Row counts differ' } } },
      '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS,
    });
    fireEvent.click((await screen.findAllByRole('button', { name: `Verify ${BACKUP.name} (isolated restore)` }))[0]);
    expect(await screen.findByText('Row counts differ')).toBeInTheDocument();
    expect(calls.some((call) => call.path.endsWith('/verify') && call.method === 'POST')).toBe(true);
  });
});

describe('Google Sheets panel', () => {
  it('shows the missing configuration as a checklist and disables syncing when not configured', async () => {
    setup({ '/api/v1/admin/backups': LIST, '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS });
    const checklist = await screen.findByRole('group', { name: 'Setup checklist' });
    expect(within(checklist).getByText('Spreadsheet ID')).toBeInTheDocument();
    expect(within(checklist).getByText('Service-account credentials file')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sync changes now' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Full reconcile' })).toBeDisabled();
    expect(await screen.findByText('No sync runs yet')).toBeInTheDocument();
  });

  it('starts an incremental sync and reports a busy conflict', async () => {
    let attempt = 0;
    const { calls } = setup({
      '/api/v1/admin/backups': LIST, '/api/v1/admin/backups/sheets': CONFIGURED,
      'POST /api/v1/admin/backups/sheets/sync': () => { attempt += 1; return attempt === 1 ? jsonResponse({ run_id: 's1' }, 202) : jsonResponse({ error: 'A sync is already running.', code: 'BUSY' }, 409); },
      '/api/v1/admin/backups/sheets/runs': { items: [{ id: 's1', kind: 'incremental', status: 'succeeded', started_at: '2026-03-01T10:00:00Z', finished_at: '2026-03-01T10:00:05Z' }], total: 1, page: 1, page_size: 10 },
    });
    expect(await screen.findByText('42')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sync changes now' }));
    await waitFor(() => expect(calls.find((call) => call.path.endsWith('/sheets/sync'))?.body).toEqual({ kind: 'incremental' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Full reconcile' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Full reconcile' }));
    await waitFor(() => expect(calls.filter((call) => call.path.endsWith('/sheets/sync')).at(-1)?.body).toEqual({ kind: 'reconcile' }));
    expect(await screen.findByText('A sync is already running')).toBeInTheDocument();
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
const RECOVERY_BASE = { '/api/v1/admin/backups': LIST, '/api/v1/admin/backups/sheets': NOT_CONFIGURED, '/api/v1/admin/backups/sheets/runs': EMPTY_RUNS };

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
