import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { authValue, mockFetch, renderWithProviders, STUDENT } from '../../test/utils';
import InboxPage from '../InboxPage';
import AssessmentDetailPage from './AssessmentDetailPage';
import AttemptResultPage from './AttemptResultPage';
import StudentDashboardPage from './StudentDashboardPage';

const auth = authValue({ session: STUDENT });
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const DETAIL = {
  id: 's1', title: 'Foundations quiz', description: 'Basics', category: 'Quiz', opens_at: null, closes_at: '2026-03-02T10:00:00Z', duration_minutes: 30,
  question_count: 10, attempt_limit: 1, attempts_used: 0, availability: 'open', active_attempt_id: null, latest_attempt_id: null, latest_attempt_status: null,
  can_start: true, instructions: 'Answer all questions.', server_now: '2026-03-01T10:00:00Z', deadline_if_started_now: '2026-03-01T10:30:00Z', attempts: [],
};
const DASHBOARD = {
  profile: { name: 'Test Student', member_id: 'SIET-S-001', department: 'AI', avatar_url: null, completion_percent: 50 },
  notifications: { unread: 2, recent: [{ id: 'n1', title: 'Welcome', link: '/student/profile', created_at: '2026-03-01T09:00:00Z' }] },
  community: { my_posts: 1, my_comments: 3, recent_posts: [{ id: 'p1', title: 'Study group', tag: 'general', created_at: '2026-03-01T08:00:00Z' }] },
};

describe('assessment detail', () => {
  it('starts with the access code and opens the attempt', async () => {
    const { calls } = mockFetch({ ...CSRF, '/api/v1/student/assessments/s1': DETAIL, 'POST /api/v1/student/assessments/s1/start': { attempt_id: 'a9', resumed: false } });
    renderWithProviders(<AssessmentDetailPage />, { path: '/student/assessments/s1', routePath: '/student/assessments/:assessmentId', auth });
    expect(await screen.findByRole('heading', { level: 1, name: 'Foundations quiz' })).toBeInTheDocument();
    expect(screen.getByText('Answer all questions.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Start assessment' }));
    expect(await screen.findByText('Enter the access code shown by the examiner.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Access code/), { target: { value: 'ABC123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start assessment' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST' && call.path.endsWith('/start'))?.body).toEqual({ access_code: 'ABC123' }));
  });

  it('shows the server message for a wrong access code', async () => {
    mockFetch({ ...CSRF, '/api/v1/student/assessments/s1': DETAIL, 'POST /api/v1/student/assessments/s1/start': [403, { error: 'The access code is incorrect or has expired. Ask the invigilator for the current code.', code: 'INVALID_ACCESS_CODE' }] });
    renderWithProviders(<AssessmentDetailPage />, { path: '/student/assessments/s1', routePath: '/student/assessments/:assessmentId', auth });
    fireEvent.change(await screen.findByLabelText(/^Access code/), { target: { value: 'WRONG1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start assessment' }));
    expect(await screen.findByText(/The access code is incorrect or has expired/)).toBeInTheDocument();
  });
});

describe('attempt result', () => {
  const ATTEMPT = { attempt: { id: 'a1', attempt_number: 1, status: 'submitted', submitted_at: '2026-03-01T10:20:00Z', submission_reason: 'student' }, assessment: { id: 's1', title: 'Foundations quiz' }, questions: [], answers: {} };

  it('shows only obtained / max once released', async () => {
    mockFetch({ '/api/v1/student/attempts/a1': ATTEMPT, '/api/v1/student/attempts/a1/result': { visible: true, obtained: 7, max: 10 } });
    renderWithProviders(<AttemptResultPage />, { path: '/student/attempts/a1/result', routePath: '/student/attempts/:attemptId/result', auth });
    expect(await screen.findByText('7 / 10')).toBeInTheDocument();
    expect(screen.queryByText(/%/)).not.toBeInTheDocument();
  });

  it('explains when results are not released', async () => {
    mockFetch({ '/api/v1/student/attempts/a1': ATTEMPT, '/api/v1/student/attempts/a1/result': { visible: false } });
    renderWithProviders(<AttemptResultPage />, { path: '/student/attempts/a1/result', routePath: '/student/attempts/:attemptId/result', auth });
    expect(await screen.findByText('Results are not available yet')).toBeInTheDocument();
  });
});

describe('student dashboard', () => {
  it('hides the Assessments section and nav item when nothing is eligible', async () => {
    mockFetch({ '/api/v1/student/dashboard': DASHBOARD, '/api/v1/student/assessments': { items: [{ ...DETAIL, availability: 'closed', can_start: false }], total: 1 } });
    renderWithProviders(<StudentDashboardPage />, { path: '/student/dashboard', auth });
    expect(await screen.findByRole('heading', { name: 'Welcome back, Test' })).toBeInTheDocument();
    expect(await screen.findByText('No assessments right now')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Upcoming deadlines' })).not.toBeInTheDocument();
    const sidebar = screen.getByRole('complementary', { name: 'Workspace sidebar' });
    expect(within(sidebar).queryByRole('link', { name: 'Assessments' })).not.toBeInTheDocument();
    expect(within(sidebar).getByRole('link', { name: 'My Account' })).toHaveAttribute('href', '/student/account');
    expect(screen.getByRole('link', { name: 'Study group' })).toHaveAttribute('href', '/student/community/posts/p1');
  });

  it('shows assessments and deadlines when one is open', async () => {
    mockFetch({ '/api/v1/student/dashboard': DASHBOARD, '/api/v1/student/assessments': { items: [{ ...DETAIL, closes_at: '2099-01-01T00:00:00Z' }], total: 1 } });
    renderWithProviders(<StudentDashboardPage />, { path: '/student/dashboard', auth });
    expect(await screen.findByRole('heading', { name: 'Upcoming deadlines' })).toBeInTheDocument();
    const sidebar = screen.getByRole('complementary', { name: 'Workspace sidebar' });
    expect(within(sidebar).getByRole('link', { name: 'Assessments' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Start assessment' })[0]).toHaveAttribute('href', '/student/assessments/s1');
  });
});

describe('notification inbox', () => {
  it('lists notifications, links internally only and marks all as read', async () => {
    const { calls } = mockFetch({
      ...CSRF,
      '/api/v1/me/notifications': { items: [
        { id: 'n1', title: 'Results released', body: 'Check your result.', link: '/student/history', read: false, created_at: '2026-03-01T09:00:00Z' },
        { id: 'n2', title: 'External', body: '', link: 'https://evil.example', read: true, created_at: '2026-03-01T08:00:00Z' },
      ], total: 2, page: 1, page_size: 20, unread: 1 },
      'POST /api/v1/me/notifications/read-all': { ok: true, marked: 1 },
    });
    renderWithProviders(<InboxPage />, { path: '/student/notifications', auth });
    expect(await screen.findByRole('link', { name: /Results released/ })).toHaveAttribute('href', '/student/history');
    expect(screen.queryByRole('link', { name: /External/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all as read' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === '/api/v1/me/notifications/read-all')).toBe(true));
  });
});
