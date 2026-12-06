import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, mockFetch, renderWithProviders } from '../../test/utils';
import NotificationsAdminPage from './NotificationsAdminPage';
import { buildAudience, describeAudience, validateNotification } from './notifications-form';

const CSRF = { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' };
const DISPATCH = {
  id: 'd-1', kind: 'direct', title: 'Lab closed on Friday', body: 'The AI lab is closed.', link: '/notifications',
  audience: { scope: 'students', departments: ['CSE'], academic_years: [3] }, recipient_count: 42, email_count: 0, read_count: 5,
  created_by: 'u-admin', created_by_name: 'Test Admin', created_at: '2026-12-06T10:00:00Z',
};
const SUMMARY = { transport: 'log', delivery_enabled: false, counts: { queued: 2, sending: 0, sent: 7, failed: 1, held: 0, cancelled: 0 }, smtp: { missing: ['SMTP_HOST', 'EMAIL_DELIVERY_ENABLED'] } };
const FAILED = { id: 'm-1', template_key: 'system.test', to_address: 'kavi@example.test', subject: 'Test email', status: 'failed', attempts: 3, last_error: 'Connection refused', created_at: '2026-12-06T09:00:00Z' };

function setup(routes = {}, session = ADMIN) {
  const fetch = mockFetch({
    '/api/v1/auth/csrf': CSRF,
    '/api/v1/admin/notifications': { items: [DISPATCH], total: 1, page: 1, page_size: 20 },
    '/api/v1/admin/email/summary': SUMMARY,
    '/api/v1/admin/email/outbox': { items: [FAILED], total: 1, page: 1, page_size: 20 },
    ...routes,
  });
  renderWithProviders(<NotificationsAdminPage />, { path: '/admin/notifications', routePath: '/admin/notifications', auth: { session, loading: false, signOut: async () => {} } });
  return fetch;
}

describe('notification and email administration', () => {
  it('builds the audience the API expects and validates the form', () => {
    const base = { title: 'Lab closed', body: 'Closed', link: '/notifications', scope: 'students', departments: 'CSE, AI&DS', academic_years: '3', batches: '', sections: '', groups: '' };
    expect(buildAudience(base)).toEqual({ scope: 'students', departments: ['CSE', 'AI&DS'], academic_years: [3] });
    expect(buildAudience({ ...base, scope: 'staff' })).toEqual({ scope: 'staff' });
    expect(validateNotification(base)).toEqual({});
    expect(validateNotification({ ...base, departments: '', academic_years: '' }).filters).toBeTruthy();
    expect(validateNotification({ ...base, academic_years: '9' }).academic_years).toBeTruthy();
    expect(validateNotification({ ...base, link: 'https://example.com' }).link).toBeTruthy();
    expect(validateNotification({ ...base, title: 'ab', body: ' ' })).toMatchObject({ title: expect.any(String), body: expect.any(String) });
    expect(describeAudience(DISPATCH.audience)).toBe('Students (departments: CSE; academic years: 3)');
  });

  it('previews recipients before sending and only uses /api/v1', async () => {
    const { calls } = setup({
      'POST /api/v1/admin/notifications/audience-preview': { recipient_count: 42, label: 'Students (departments: CSE)' },
      'POST /api/v1/admin/notifications': { dispatch_id: 'd-2', recipient_count: 42, email_count: 0 },
    });
    expect((await screen.findAllByText('Lab closed on Friday')).length).toBeGreaterThan(0);
    const form = screen.getByRole('form', { name: 'Send a notification' });
    fireEvent.change(within(form).getByLabelText(/^Title/), { target: { value: 'Workshop moved' } });
    fireEvent.change(within(form).getByLabelText(/^Message/), { target: { value: 'The workshop moves to Hall B.' } });
    fireEvent.change(within(form).getByLabelText('Audience'), { target: { value: 'students' } });
    fireEvent.change(within(form).getByLabelText('Departments'), { target: { value: 'CSE' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Review recipients' }));
    expect(await screen.findByText('Send this notification?')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/admin/notifications')).toBe(true));
    const sent = calls.find((call) => call.method === 'POST' && call.path === '/api/v1/admin/notifications');
    expect(sent.body).toEqual({ title: 'Workshop moved', body: 'The workshop moves to Hall B.', link: '/notifications', audience: { scope: 'students', departments: ['CSE'] }, send_email: false });
    expect(calls.every((call) => call.path.startsWith('/api/v1/'))).toBe(true);
  });

  it('does not call the API when the form is invalid', async () => {
    const { calls } = setup();
    const form = await screen.findByRole('form', { name: 'Send a notification' });
    fireEvent.click(within(form).getByRole('button', { name: 'Review recipients' }));
    expect(await screen.findByText('Enter a title of at least 3 characters.')).toBeInTheDocument();
    expect(calls.some((call) => call.path.includes('audience-preview'))).toBe(false);
  });

  it('recalls a sent notification after confirmation', async () => {
    const { calls } = setup({ 'DELETE /api/v1/admin/notifications/d-1': [204, null] });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Recall Lab closed on Friday' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Recall notification' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/v1/admin/notifications/d-1')).toBe(true));
  });

  it('shows the email queue, missing settings by name and retries a failed email', async () => {
    const { calls } = setup({ 'POST /api/v1/admin/email/outbox/m-1/retry': { message: { ...FAILED, status: 'queued' } } });
    fireEvent.click(await screen.findByRole('tab', { name: 'Email' }));
    expect(await screen.findByText('Not sending (queued only)')).toBeInTheDocument();
    expect(screen.getByText(/SMTP_HOST, EMAIL_DELIVERY_ENABLED/)).toBeInTheDocument();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Retry Test email' }))[0]);
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/admin/email/outbox/m-1/retry')).toBe(true));
  });

  it('shows only the sections the administrator may use', async () => {
    setup({}, { ...ADMIN, role_key: 'staff', permissions: ['email:manage'] });
    expect(await screen.findByText('Email delivery')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('form', { name: 'Send a notification' })).toBeNull();
  });
});
