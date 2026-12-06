import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, mockFetch, renderWithProviders } from '../../test/utils';
import AssessmentsPage from './AssessmentsPage';

const ORIGINAL = {
  id: 'assessment-1', status: 'closed', lifecycle: 'closed', engine: 'v2',
  questions_per_attempt: 30, max_marks: 60,
  config: { title: 'Python Programming', category: 'Programming', opens_at: '2026-12-01T09:00:00Z', closes_at: '2026-12-01T12:00:00Z' },
};

describe('admin repeat assessment workflow', () => {
  it('creates a separate same-title session only after a completed run', async () => {
    const { calls } = mockFetch({
      '/api/v1/admin/assessments': { items: [ORIGINAL], total: 1, page: 1, page_size: 25 },
      '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
      'POST /api/v1/admin/assessments/assessment-1/conduct-again': { id: 'assessment-2', source_assessment_id: ORIGINAL.id, status: 'draft' },
    });
    renderWithProviders(<AssessmentsPage />, { path: '/admin/assessments', routePath: '/admin/assessments', auth: { session: ADMIN, loading: false, signOut: async () => {} } });
    const buttons = await screen.findAllByRole('button', { name: 'Conduct Python Programming again' });
    fireEvent.click(buttons[0]);
    expect(screen.getByText(/Previous answers, marks and results are preserved/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create new session' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/admin/assessments/assessment-1/conduct-again')).toBe(true));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
  });

  it('does not offer Conduct again for a published assessment', async () => {
    mockFetch({ '/api/v1/admin/assessments': { items: [{ ...ORIGINAL, status: 'published', lifecycle: 'open' }], total: 1, page: 1, page_size: 25 } });
    renderWithProviders(<AssessmentsPage />, { path: '/admin/assessments', routePath: '/admin/assessments', auth: { session: ADMIN, loading: false, signOut: async () => {} } });
    expect(await screen.findAllByText('Python Programming')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Conduct Python Programming again' })).not.toBeInTheDocument();
  });
});
