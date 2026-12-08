import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../test/utils';
import AuditLogsPage from './AuditLogsPage';

const auth = authValue({ session: ADMIN });
const ENTRY = { id: 'l1', actor_id: 'a1', actor_name: 'Root Admin', actor_member_id: 'SIET-A-100', action: 'student.password_reset', entity_type: 'student', entity_id: 's1', details: { memberId: 'SIET-S-001' }, status: 'success', created_at: '2026-03-01T10:00:00Z' };
const BLOCKED = { ...ENTRY, id: 'l2', action: 'profile.protected_field', status: 'blocked', actor_name: null, details: {} };
const FACETS = { actions: [{ action: 'student.password_reset', count: 1 }], entity_types: [{ entity_type: 'student', count: 2 }], statuses: ['success', 'failure', 'blocked'] };

function setup(routes = {}) {
  const handle = mockFetch({ '/api/v1/admin/audit-logs': { items: [ENTRY, BLOCKED], total: 2, page: 1, page_size: 50 }, '/api/v1/admin/audit-logs/facets': FACETS, ...routes });
  renderWithProviders(<AuditLogsPage />, { path: '/admin/audit-logs', auth });
  return handle;
}

describe('audit logs page', () => {
  it('lists entries with status, actor and details', async () => {
    setup();
    const row = (await screen.findAllByText('student.password_reset')).map((node) => node.closest('tr')).find(Boolean);
    expect(within(row).getByText('Root Admin')).toBeInTheDocument();
    expect(within(row).getByText('success')).toBeInTheDocument();
    expect(screen.getAllByText('blocked').length).toBeGreaterThan(0);
    expect(screen.getAllByText('System').length).toBeGreaterThan(0);
  });

  it('sends the chosen filters, sort and order to the API', async () => {
    const { calls } = setup();
    await screen.findAllByText('student.password_reset');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'blocked' } });
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'action' } });
    fireEvent.change(screen.getByLabelText('Order'), { target: { value: 'asc' } });
    await waitFor(() => {
      const last = calls.filter((call) => call.path === '/api/v1/admin/audit-logs').at(-1).url;
      expect(last).toContain('status=blocked');
      expect(last).toContain('sort=action');
      expect(last).toContain('order=asc');
    });
  });

  it('rejects an inverted date range without sending it', async () => {
    const { calls } = setup();
    await screen.findAllByText('student.password_reset');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-03-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-01' } });
    expect(await screen.findByText('The start date must not be after the end date.')).toBeInTheDocument();
    expect(calls.filter((call) => call.path === '/api/v1/admin/audit-logs').at(-1).url).not.toContain('from=2026-03-10');
  });

  it('shows empty and error states', async () => {
    setup({ '/api/v1/admin/audit-logs': { items: [], total: 0, page: 1, page_size: 50 } });
    expect(await screen.findByText('No log entries')).toBeInTheDocument();
  });

  it('shows an error state with retry', async () => {
    setup({ '/api/v1/admin/audit-logs': [403, { error: 'You do not have permission to do that.' }] });
    expect(await screen.findByText('Audit logs could not be loaded')).toBeInTheDocument();
    expect(screen.getByText('You do not have permission to do that.')).toBeInTheDocument();
  });

  afterEach(() => vi.restoreAllMocks());

  it('exports with the current filters through the v1 API', async () => {
    const { calls } = setup({ '/api/v1/admin/audit-logs/export': () => new Response('a,b', { status: 200, headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="audit-log.csv"' } }) });
    // jsdom cannot follow a download link ("Not implemented: navigation to another Document"): record the click
    // instead, which also lets the test check the file that the browser would save.
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function record() { clicked.push({ href: this.href, download: this.download }); });
    fireEvent.click(await screen.findByRole('button', { name: 'Export CSV' }));
    await waitFor(() => expect(calls.some((call) => call.path === '/api/v1/admin/audit-logs/export' && call.url.includes('format=csv'))).toBe(true));
    await waitFor(() => expect(clicked).toEqual([{ href: 'blob:test', download: 'audit-log.csv' }]));
  });
});
