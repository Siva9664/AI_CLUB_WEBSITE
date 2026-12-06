import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, mockFetch, renderWithProviders } from '../../test/utils';
import ContactEnquiriesPage from './ContactEnquiriesPage';

const RECORD = {
  id: 'contact-101', name: 'Kavi', email: 'kavi@example.test', subject: 'AI Club collaboration',
  status: 'new', message: 'I would like to collaborate with the AI Club.',
  admin_notes: '', created_at: '2026-12-06T10:00:00Z', archived_at: null,
};
const LIST = { items: [RECORD], total: 1, page: 1, page_size: 20, counts: { new: 1 } };

function setup(routes = {}) {
  const fetch = mockFetch({
    '/api/v1/admin/contact-enquiries': LIST,
    '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
    ...routes,
  });
  renderWithProviders(<ContactEnquiriesPage />, { path: '/admin/contact-enquiries', routePath: '/admin/contact-enquiries', auth: { session: ADMIN, loading: false, signOut: async () => {} } });
  return fetch;
}

describe('administrator contact enquiries', () => {
  it('loads actual enquiries, provides search and can inspect the message', async () => {
    const { calls } = setup();
    const view = await screen.findAllByRole('button', { name: 'View enquiry from Kavi' }).then((buttons) => buttons[0]);
    expect(screen.getAllByText('AI Club collaboration').length).toBeGreaterThan(0);
    fireEvent.click(view);
    expect(screen.getByText('I would like to collaborate with the AI Club.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Find enquiries'), { target: { value: 'Kavi' } });
    await waitFor(() => expect(calls.some((call) => call.url.includes('q=Kavi'))).toBe(true));
  });

  it('updates an enquiry through the guarded API', async () => {
    const { calls } = setup({ 'PATCH /api/v1/admin/contact-enquiries/contact-101': { ...RECORD, status: 'resolved', admin_notes: 'Responded by email' } });
    fireEvent.click(await screen.findAllByRole('button', { name: 'View enquiry from Kavi' }).then((buttons) => buttons[0]));
    fireEvent.change(screen.getByLabelText('Follow-up status'), { target: { value: 'resolved' } });
    fireEvent.change(screen.getByLabelText('Private administrator notes'), { target: { value: 'Responded by email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.path.endsWith('/contact-101') && call.body?.status === 'resolved')).toBe(true));
  });

  it('renders a helpful empty state when the inbox is empty', async () => {
    setup({ '/api/v1/admin/contact-enquiries': { ...LIST, items: [], total: 0 } });
    expect(await screen.findByText('No enquiries yet')).toBeInTheDocument();
  });
});
