import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
