import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../test/utils';
import AdminDashboardPage from './AdminDashboardPage';

const OVERVIEW = {
  accounts: { students_total: 1240, students_active: 1200, students_new_30d: 35, students_pending_first_login: 12, staff_active: 6, staff_inactive: 1 },
  content: { content_entries_published: 18, gallery_items_published: 42, achievements_published: 9 },
  community: { posts_visible: 77, reports_open: 2 },
  announcements: { published: 4, scheduled: 1 },
  contact_enquiries_new: 3,
  email_queue: { transport: 'held', queued: 5, held: 2, failed: 1 },
  jobs: [{ job_key: 'news.collect', last_status: 'succeeded' }],
  recent_activity: [{ id: 'a1', actor_name: 'Test Admin', action: 'student.created', created_at: '2026-03-01T10:00:00Z' }],
  recent_activity_visible: true,
};

function setup(session) {
  mockFetch({ '/api/v1/admin/dashboard': OVERVIEW, '/api/v1/notifications/unread-count': { unread: 0 } });
  renderWithProviders(<AdminDashboardPage />, { path: '/admin/dashboard', auth: authValue({ session }) });
}

describe('admin dashboard', () => {
  it('shows key figures as number tiles and every quick action for a super administrator', async () => {
    setup(ADMIN);
    const figures = within(await screen.findByRole('region', { name: 'Key figures' }));
    expect(figures.getByText('1,240')).toBeInTheDocument();
    expect(figures.getByRole('link', { name: /Student accounts/ })).toHaveAttribute('href', '/admin/students');
    expect(figures.getByText('7')).toBeInTheDocument(); // emails waiting: 5 queued + 2 held
    const actions = within(screen.getByRole('region', { name: 'Quick actions' }));
    for (const name of ['Create student', 'New assessment', 'Send notification', 'Take backup', 'Analytics', 'Moderation', 'System health']) {
      expect(actions.getByRole('link', { name: new RegExp(name) })).toBeInTheDocument();
    }
    expect(screen.getByRole('region', { name: 'Recent activity' })).toHaveTextContent('student.created');
  });

  it('offers only the actions the administrator is allowed to take', async () => {
    setup({ ...ADMIN, role_key: 'moderator', permissions: ['community:moderate'] });
    const actions = within(await screen.findByRole('region', { name: 'Quick actions' }));
    expect(actions.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/admin/moderation']);
    // Tiles for areas without permission are shown but not linked.
    expect(screen.queryByRole('link', { name: /Student accounts/ })).not.toBeInTheDocument();
  });
});
