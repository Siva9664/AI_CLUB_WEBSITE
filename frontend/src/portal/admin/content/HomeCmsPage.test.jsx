import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import AdminCatalogPage from '../../../pages/AdminCatalogPage';
import AdminContentPage from '../../../pages/AdminContentPage';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../../test/utils';
import AnnouncementsAdminPage from './AnnouncementsAdminPage';
import HomeCmsPage from './HomeCmsPage';

const auth = authValue({ session: ADMIN });
const BASE = '/api/v1/admin/content';
const CSRF = { '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' } };
const list = (items) => ({ items, total: items.length, page: 1, page_size: 20 });
const SITE = { draft: { tagline: 'Build with AI', introduction: '', vision: 'See far', mission: '', objectives: ['Learn', 'Build'], contact: { email: 'club@example.org' }, socials: [{ platform: 'Instagram', url: 'https://example.org/ig' }], sections: {}, logo_file_id: null },
  published: null, has_unpublished_changes: true, updated_at: '2026-12-01T10:00:00Z' };
const first = async (name) => (await screen.findAllByRole('button', { name }))[0];

describe('home page content', () => {
  it('edits the site profile as a draft and publishes it', async () => {
    const { calls } = mockFetch({ ...CSRF, [`${BASE}/site`]: SITE, [`PATCH ${BASE}/site`]: SITE, [`POST ${BASE}/site/publish`]: { ...SITE, has_unpublished_changes: false } });
    renderWithProviders(<HomeCmsPage />, { path: '/admin/content', auth });
    expect(await screen.findByDisplayValue('Build with AI')).toBeInTheDocument();
    expect(screen.getByText('Unpublished changes')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Vision'), { target: { value: 'See further' } });
    fireEvent.change(screen.getByLabelText('Social links'), { target: { value: 'Instagram: http://insecure.example' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    expect(await screen.findByText('Use one "Name: https://…" per line.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
    fireEvent.change(screen.getByLabelText('Social links'), { target: { value: 'Instagram: https://example.org/ig' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and publish' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `${BASE}/site/publish`)).toBe(true));
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch.body.vision).toBe('See further');
    expect(patch.body.objectives).toEqual(['Learn', 'Build']);
    expect(patch.body.contact.email).toBe('club@example.org');
    expect(patch.body.socials).toEqual([{ platform: 'Instagram', url: 'https://example.org/ig' }]);
  });

  it('switches to the team, research domains and FAQ lists', async () => {
    const { calls } = mockFetch({ ...CSRF, [`${BASE}/site`]: SITE,
      [`${BASE}/team`]: list([{ id: 't1', name: 'Asha Rao', role_title: 'Lead', status: 'published', links: [] }]),
      [`${BASE}/domains`]: list([{ id: 'd1', title: 'Vision', status: 'draft' }]),
      [`${BASE}/faq`]: list([]) });
    renderWithProviders(<HomeCmsPage />, { path: '/admin/content', auth });
    fireEvent.click(await screen.findByRole('button', { name: 'Team' }));
    expect((await screen.findAllByText('Asha Rao')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Research domains' }));
    expect((await screen.findAllByText('Vision')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'FAQ' }));
    expect(await screen.findByText('No FAQ entries yet')).toBeInTheDocument();
    expect(calls.every((call) => call.path.startsWith('/api/v1/'))).toBe(true);
  });

  it('shows an error state when the profile cannot load', async () => {
    mockFetch({ ...CSRF, [`${BASE}/site`]: [500, { error: 'boom' }] });
    renderWithProviders(<HomeCmsPage />, { path: '/admin/content', auth });
    expect(await screen.findByText('The site profile could not be loaded')).toBeInTheDocument();
  });
});

describe('announcements', () => {
  const ITEM = { id: 'an1', title: 'Exam week', body: 'Be ready', status: 'draft', audience: { scope: 'all_students' }, audience_label: 'All students', send_email: false, published_at: null };
  it('creates, publishes and deletes with confirmations', async () => {
    const { calls } = mockFetch({ ...CSRF, '/api/v1/admin/announcements': list([ITEM]), 'POST /api/v1/admin/announcements': [201, { announcement: ITEM }],
      'POST /api/v1/admin/announcements/an1/publish': { announcement: { ...ITEM, status: 'published' } }, 'DELETE /api/v1/admin/announcements/an1': () => new Response(null, { status: 204 }) });
    renderWithProviders(<AnnouncementsAdminPage />, { path: '/admin/announcements', auth });
    expect((await screen.findAllByText('Exam week')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'New announcement' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create announcement' }));
    expect(await within(dialog).findByText('Enter a title of at least 3 characters.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Title/), { target: { value: 'Holiday' } });
    fireEvent.change(within(dialog).getByLabelText(/^Text/), { target: { value: 'Closed Monday' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create announcement' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.body?.audience?.scope === 'all_students' && call.body.title === 'Holiday')).toBe(true));
    fireEvent.click(await first('Publish Exam week'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(calls.some((call) => call.path.endsWith('/an1/publish'))).toBe(true));
    fireEvent.click(await first('Delete Exam week'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete announcement' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE')).toBe(true));
  });

  it('shows the empty state', async () => {
    mockFetch({ ...CSRF, '/api/v1/admin/announcements': list([]) });
    renderWithProviders(<AnnouncementsAdminPage />, { path: '/admin/announcements', auth });
    expect(await screen.findByText('No announcements yet')).toBeInTheDocument();
  });
});

describe('route adapters', () => {
  it('render the /api/v1 pages for the existing admin routes', async () => {
    mockFetch({ ...CSRF, [`${BASE}/projects`]: list([{ id: 'p1', title: 'Vision Lab', status: 'draft', project_status: 'active' }]), [`${BASE}/events`]: list([]),
      [`${BASE}/achievements`]: list([{ id: 'x1', title: 'Smart India Finalists', status: 'published', visibility: 'BOTH', event_name: 'SIH' }]),
      [`${BASE}/albums`]: list([]), '/api/v1/admin/announcements': list([]) });
    const { unmount } = renderWithProviders(<AdminContentPage contentType="project" />, { path: '/admin/projects', auth });
    expect((await screen.findAllByText('Vision Lab')).length).toBeGreaterThan(0);
    unmount();
    const events = renderWithProviders(<AdminContentPage pageKey="events" contentType="event" />, { path: '/admin/events', auth });
    expect(await screen.findByText('No events yet')).toBeInTheDocument();
    events.unmount();
    const catalog = renderWithProviders(<AdminCatalogPage kind="achievements" />, { path: '/admin/achievements', auth });
    expect((await screen.findAllByText('Smart India Finalists')).length).toBeGreaterThan(0);
    catalog.unmount();
    renderWithProviders(<AdminCatalogPage kind="gallery" />, { path: '/admin/gallery', auth });
    expect(await screen.findByText('No albums yet')).toBeInTheDocument();
  });
});
