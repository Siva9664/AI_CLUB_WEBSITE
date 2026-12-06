import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../test/utils';
import SystemHealthPage from './SystemHealthPage';

const auth = authValue({ session: ADMIN });
const REPORT = {
  status: 'degraded', checks: { database: 'ok', migrations: 'ok', storage: 'ok', jobs: 'failing', email: 'ok' },
  app: { version: '1.2.3', environment: 'production', python: '3.12.1' }, database: { latency_ms: 1.5, server_version: '16.2', size_bytes: 5242880 },
  migrations: { alembic_version: '0008', alembic_head: '0008', up_to_date: true },
  storage: { exists: true, file_count: 12, size_bytes: 2048, filesystem_used_percent: 41.5, filesystem_free_bytes: 1073741824 },
  backups: { file_count: 2, size_bytes: 4096, latest: { created_at: '2026-03-01T10:00:00Z' } },
  jobs: [{ job_key: 'announcements.publish_due', last_status: 'failed', last_started_at: '2026-03-01T10:00:00Z', last_success_at: null, failures_24h: 3, last_error: 'timeout' }],
  email: { transport: 'file', queued: 1, sending: 0, sent: 9, failed: 0, held: 0, cancelled: 0 },
};

function setup(routes = {}) {
  const handle = mockFetch({ '/api/v1/admin/system/health': REPORT, '/api/v1/health/live': { status: 'ok', service: 'ai-club-api' }, '/api/v1/health/ready': { status: 'ready', database: 'available' }, ...routes });
  renderWithProviders(<SystemHealthPage />, { path: '/admin/system-health', auth });
  return handle;
}

describe('system health page', () => {
  it('renders the report, probes and failing job', async () => {
    const { calls } = setup();
    expect(await screen.findByText('Degraded')).toBeInTheDocument();
    expect(screen.getByText('failing')).toBeInTheDocument();
    expect(screen.getByText('1.2.3')).toBeInTheDocument();
    expect(screen.getAllByText('announcements.publish_due').length).toBeGreaterThan(0);
    expect(await screen.findByText('ready')).toBeInTheDocument();
    expect(calls.every((call) => call.path.startsWith('/api/v1/'))).toBe(true);
  });

  it('reports a failed readiness probe', async () => {
    setup({ '/api/v1/health/ready': [503, { status: 'not_ready' }] });
    expect(await screen.findByText('Not ready')).toBeInTheDocument();
  });

  it('shows an error state and refreshes on request', async () => {
    const { calls } = setup({ '/api/v1/admin/system/health': [403, { error: 'You do not have permission to do that.' }] });
    expect(await screen.findByText('The health report could not be loaded')).toBeInTheDocument();
    const before = calls.filter((call) => call.path === '/api/v1/admin/system/health').length;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByText('The health report could not be loaded');
    expect(calls.filter((call) => call.path === '/api/v1/admin/system/health').length).toBeGreaterThan(before);
  });
});
