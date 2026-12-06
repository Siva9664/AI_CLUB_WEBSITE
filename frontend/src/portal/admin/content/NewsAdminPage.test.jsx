import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../../test/utils';
import NewsAdminPage from './NewsAdminPage';

const firstButton = async (name) => (await screen.findAllByRole('button', { name }))[0];
const auth = authValue({ session: ADMIN });
const NEWS = '/api/v1/admin/content/news';
const ROUTES = {
  '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
  [`${NEWS}/categories`]: { items: [{ key: 'ai-news', label: 'AI News' }, { key: 'technology-news', label: 'Technology News' }] },
};
const ARTICLE = { id: 'n1', title: 'Robots learn to stack', summary: 'Short.', category: 'ai-news', category_label: 'AI News', source_name: 'Synthetic Wire', source_id: 'custom-1', is_manual: false,
  status: 'published', approval: 'approved', published_at: '2026-12-01T06:00:00Z', original_url: 'https://example.org/a', featured: false, trending: false };
const DRAFT = { ...ARTICLE, id: 'n2', title: 'Unpublished note', status: 'draft', source_name: 'SIET AI Club', source_id: null, is_manual: true };
const SOURCES = { items: [
  { id: 'nasa-technology', name: 'NASA Technology', url: 'https://www.nasa.gov/technology/feed/', verified: true, enabled: true, custom: false, category: 'Technology News', last_run: null, item_count: 0 },
  { id: 'custom-1', name: 'Synthetic Wire', url: 'http://feeds.example.org/rss.xml', verified: true, enabled: false, custom: true, category: 'AI News', interval_hours: 6,
    last_run: { at: '2026-12-05T00:30:00Z', result: { status: 'failed', error: 'Source HTTP 500; redirects are not followed.' } }, item_count: 2 },
] };
const RUNS = { items: [{ id: 'r1', trigger_type: 'scheduler', status: 'partial', started_at: '2026-12-05T00:30:00Z', actor_name: null, results: [
  { source_id: 'custom-1', status: 'failed', error: 'Source HTTP 500; redirects are not followed.' },
  { source_id: 'nasa-technology', status: 'success', fetched: 10, inserted: 4, duplicate: 6, rejected: 0 },
] }], total: 1, page: 1, page_size: 20 };

function setup(routes = {}) {
  const handle = mockFetch({ ...ROUTES, [`${NEWS}/items`]: { items: [ARTICLE, DRAFT], total: 2, page: 1, page_size: 20 }, [`${NEWS}/sources`]: SOURCES, [`${NEWS}/runs`]: RUNS, ...routes });
  renderWithProviders(<NewsAdminPage />, { path: '/admin/news', auth });
  return handle;
}

describe('news administration', () => {
  it('lists articles with filters and talks only to /api/v1', async () => {
    const { calls } = setup();
    expect((await screen.findAllByText('Robots learn to stack')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Unpublished note').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'published' } });
    await waitFor(() => expect(calls.some((call) => call.url.includes('/items') && call.url.includes('status=published'))).toBe(true));
    expect(calls.every((call) => call.path.startsWith('/api/v1/'))).toBe(true);
  });

  it('unpublishes after a confirmation and republishes a draft', async () => {
    const { calls } = setup({ [`POST ${NEWS}/items/n1/unpublish`]: { ...ARTICLE, status: 'draft' }, [`POST ${NEWS}/items/n2/publish`]: { ...DRAFT, status: 'published' } });
    fireEvent.click(await firstButton('Unpublish Robots learn to stack'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Unpublish this article?')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/unpublish'))).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `${NEWS}/items/n1/unpublish`)).toBe(true));
    fireEvent.click(await firstButton('Publish Unpublished note'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(calls.some((call) => call.path === `${NEWS}/items/n2/publish`)).toBe(true));
  });

  it('deletes only after confirmation', async () => {
    const { calls } = setup({ [`DELETE ${NEWS}/items/n2`]: () => new Response(null, { status: 204 }) });
    fireEvent.click(await firstButton('Delete Unpublished note'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.click(await firstButton('Delete Unpublished note'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete article' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === `${NEWS}/items/n2`)).toBe(true));
  });

  it('shows empty and error states', async () => {
    setup({ [`${NEWS}/items`]: { items: [], total: 0, page: 1, page_size: 20 } });
    expect(await screen.findByText('No articles yet')).toBeInTheDocument();
  });

  it('shows the error state when articles fail to load', async () => {
    setup({ [`${NEWS}/items`]: [500, { error: 'boom' }] });
    expect(await screen.findByText('Articles could not be loaded')).toBeInTheDocument();
  });

  it('refreshes now and reports the outcome; a concurrent run is shown as an error', async () => {
    let attempt = 0;
    const { calls } = setup({ [`POST ${NEWS}/collect`]: () => {
      attempt += 1;
      return attempt === 1 ? new Response(JSON.stringify({ id: 'r2', status: 'success', results: [{ source_id: 'nasa-technology', status: 'success', inserted: 3 }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response(JSON.stringify({ error: 'Another collection is running.', code: 'COLLECTION_RUNNING' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    } });
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh now' }));
    expect(await screen.findByText('Refresh finished')).toBeInTheDocument();
    expect(screen.getByText('3 new articles.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh now' }));
    expect(await screen.findByText('Refresh not started')).toBeInTheDocument();
    expect(screen.getByText('Another collection is running.')).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'POST' && call.path === `${NEWS}/collect`)).toHaveLength(2);
  });

  it('manages sources: toggling, validating and testing a feed before adding', async () => {
    const { calls } = setup({
      [`PUT ${NEWS}/sources/custom-1`]: { ...SOURCES.items[1], enabled: true },
      [`POST ${NEWS}/sources/test`]: { ok: true, items: 3, sample: [{ title: 'Sample headline', url: 'http://news.example.org/1', summary: 's' }], error: null },
      [`POST ${NEWS}/sources`]: [201, { ...SOURCES.items[1], id: 'custom-2' }],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Sources' }));
    expect((await screen.findAllByText('Added by an administrator')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Failed: Source HTTP 500/).length).toBeGreaterThan(0);
    fireEvent.click(await firstButton('Enable Synthetic Wire'));
    await waitFor(() => expect(calls.some((call) => call.method === 'PUT' && call.body?.enabled === true)).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: 'Add source' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Campus Feed' } });
    fireEvent.change(within(dialog).getByLabelText(/^Feed address/), { target: { value: 'ftp://feeds.example.org/rss' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add source' }));
    expect(await within(dialog).findByText('Enter an http:// or https:// feed address on a public domain.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path === `${NEWS}/sources`)).toBe(false);

    fireEvent.change(within(dialog).getByLabelText(/^Feed address/), { target: { value: 'http://feeds.example.org/rss.xml' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Test feed' }));
    expect(await within(dialog).findByText('The feed works: 3 entries found.')).toBeInTheDocument();
    expect(within(dialog).getByText('Sample headline')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add source' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `${NEWS}/sources` && call.body.url === 'http://feeds.example.org/rss.xml')).toBe(true));
  });

  it('shows the server message when a source is refused', async () => {
    setup({ [`POST ${NEWS}/sources`]: [422, { error: 'Invalid news source: Feed URL must use a domain name, not an IP address.', code: 'VALIDATION_ERROR' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Sources' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add source' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Local' } });
    fireEvent.change(within(dialog).getByLabelText(/^Feed address/), { target: { value: 'http://intranet.example.org/rss' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add source' }));
    expect(await within(dialog).findByText(/must use a domain name/)).toBeInTheDocument();
  });

  it('shows refresh history with per-source results and errors', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh history' }));
    expect(await screen.findByText('partial')).toBeInTheDocument();
    expect(screen.getByText('Source HTTP 500; redirects are not followed.')).toBeInTheDocument();
    expect(screen.getByText(/10 fetched, 4 new, 6 duplicates, 0 rejected/)).toBeInTheDocument();
  });
});
