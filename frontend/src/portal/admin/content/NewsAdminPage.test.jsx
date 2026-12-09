import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, chooseRowAction, authValue, mockFetch, renderWithProviders } from '../../../test/utils';
import NewsAdminPage from './NewsAdminPage';

const firstButton = async (name) => (await screen.findAllByRole('button', { name }))[0];
const auth = authValue({ session: ADMIN });
const NEWS = '/api/v1/admin/content/news';
const ROUTES = {
  '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
  [`${NEWS}/categories`]: { items: [
    { key: 'ai-news', label: 'AI News', builtin: true, enabled: true, keywords: [], article_count: 3, sort_order: 10, description: null },
    { key: 'technology-news', label: 'Technology News', builtin: true, enabled: true, keywords: [], article_count: 0, sort_order: 20, description: null },
    { key: 'space-tech', label: 'Space Tech', builtin: false, enabled: true, keywords: ['satellite', 'rocket'], article_count: 2, sort_order: 5, description: 'Space news' },
  ] },
};
const ARTICLE = { id: 'n1', title: 'Robots learn to stack', summary: 'Short.', category: 'ai-news', category_label: 'AI News', source_name: 'Synthetic Wire', source_id: 'custom-1', is_manual: false,
  status: 'published', approval: 'approved', published_at: '2026-12-01T06:00:00Z', original_url: 'https://example.org/a', featured: false, trending: false };
const DRAFT = { ...ARTICLE, id: 'n2', title: 'Unpublished note', status: 'draft', source_name: 'SIET AI Club', source_id: null, is_manual: true };
const SOURCES = { items: [
  { id: 'nasa-technology', name: 'NASA Technology', url: 'https://www.nasa.gov/technology/feed/', verified: true, enabled: true, custom: false, category: 'Technology News', last_run: null, item_count: 0 },
  { id: 'custom-1', name: 'Synthetic Wire', url: 'http://feeds.example.org/rss.xml', verified: true, enabled: false, custom: true, category: 'AI News', interval_hours: 6,
    last_run: { at: '2026-12-05T00:30:00Z', result: { status: 'failed', error: 'Source HTTP 500; redirects are not followed.' } }, item_count: 2 },
] };
const RUNS = { items: [{ id: 'r1', trigger_type: 'scheduler', mode: 'incremental', archived: 2, status: 'partial', started_at: '2026-12-05T00:30:00Z', actor_name: null, results: [
  { source_id: 'custom-1', status: 'failed', error: 'Source HTTP 500; redirects are not followed.' },
  { source_id: 'nasa-technology', status: 'success', fetched: 10, inserted: 4, duplicate: 6, rejected: 0 },
] }], total: 1, page: 1, page_size: 20 };

const OVERVIEW = {
  counts: { published: 12, pending: 3, rejected: 1, archived: 40, unpublished: 2, total: 58 },
  last_successful_research_at: '2026-12-09T00:30:00Z',
  last_run: { id: 'r1', mode: 'incremental', trigger_type: 'scheduler', status: 'partial', started_at: '2026-12-09T03:00:00Z', finished_at: '2026-12-09T03:00:05Z' },
  scheduler: { state: 'running', leader: true, last_daily: null, last_incremental: null, next_daily_at: '2026-12-10T00:30:00Z', next_incremental_at: '2026-12-09T03:30:00Z' },
  sources: { enabled: 2, available: 19, failing: [{ id: 'custom-1', name: 'Synthetic Wire', consecutive_failures: 2, last_error: 'Source HTTP 500.', last_failure_at: '2026-12-09T03:00:00Z', last_success_at: null }] },
  archive_days: 90,
};

function setup(routes = {}) {
  const handle = mockFetch({ ...ROUTES, [`${NEWS}/overview`]: OVERVIEW, [`${NEWS}/items`]: { items: [ARTICLE, DRAFT], total: 2, page: 1, page_size: 20 }, [`${NEWS}/sources`]: SOURCES, [`${NEWS}/runs`]: RUNS, ...routes });
  renderWithProviders(<NewsAdminPage />, { path: '/admin/news', auth });
  return handle;
}

describe('news administration', () => {
  it('shows counts, research times, scheduler health and failing sources', async () => {
    setup();
    const overview = await screen.findByRole('region', { name: 'News overview' });
    const view = within(overview);
    expect(await view.findByText('Published')).toBeInTheDocument();
    expect(view.getByText('12')).toBeInTheDocument();
    expect(view.getByText('Waiting for review').nextSibling).toHaveTextContent('3');
    expect(view.getByText('Rejected').nextSibling).toHaveTextContent('1');
    expect(view.getByText('Archived').nextSibling).toHaveTextContent('40');
    expect(view.getByText('Scheduler running')).toBeInTheDocument();
    expect(view.getByText('Last successful research').nextSibling).not.toHaveTextContent('Never');
    expect(view.getByText('Sources enabled').nextSibling).toHaveTextContent('2 of 19 reviewed');
    expect(view.getByText('1 source is failing')).toBeInTheDocument();
    expect(view.getByText(/Source HTTP 500\. \(2 in a row/)).toBeInTheDocument();
  });

  it('warns when no worker runs the scheduler', async () => {
    setup({ [`${NEWS}/overview`]: { ...OVERVIEW, scheduler: { ...OVERVIEW.scheduler, state: 'stopped', leader: false, next_incremental_at: null }, sources: { enabled: 0, available: 19, failing: [] } } });
    const view = within(await screen.findByRole('region', { name: 'News overview' }));
    expect(await view.findByText('Scheduler stopped')).toBeInTheDocument();
    expect(view.getByText(/Start the ai-club-worker service/)).toBeInTheDocument();
    expect(view.getByText(/No source is enabled yet/)).toBeInTheDocument();
  });

  it('refreshes all sources or researches now, with the mode in the request', async () => {
    const result = { id: 'r9', status: 'success', mode: 'daily', archived: 0, results: [{ source_id: 'hn-tech-discovery', status: 'success', fetched: 5, inserted: 2, queued: 1, duplicate: 0, rejected: 2 }] };
    const { calls } = setup({ [`POST ${NEWS}/collect`]: result });
    fireEvent.click(await screen.findByRole('button', { name: 'Research news now' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `${NEWS}/collect` && call.body?.mode === 'research')).toBe(true));
    expect(await screen.findByText('Research finished')).toBeInTheDocument();
    expect(screen.getByText('2 new articles, 1 for review.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh all sources' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.body?.mode === 'refresh')).toBe(true));
    // the overview is reloaded after each run
    await waitFor(() => expect(calls.filter((call) => call.method === 'GET' && call.path === `${NEWS}/overview`).length).toBeGreaterThanOrEqual(3));
  });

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
    await chooseRowAction('Robots learn to stack', 'Unpublish');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Unpublish this article?')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/unpublish'))).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `${NEWS}/items/n1/unpublish`)).toBe(true));
    await chooseRowAction('Unpublished note', 'Publish');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(calls.some((call) => call.path === `${NEWS}/items/n2/publish`)).toBe(true));
  });

  it('deletes only after confirmation', async () => {
    const { calls } = setup({ [`DELETE ${NEWS}/items/n2`]: () => new Response(null, { status: 204 }) });
    await chooseRowAction('Unpublished note', 'Delete');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    await chooseRowAction('Unpublished note', 'Delete');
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
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh all sources' }));
    expect(await screen.findByText('Refresh finished')).toBeInTheDocument();
    expect(screen.getByText('3 new articles.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh all sources' }));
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

  it('archives an article after confirmation and lists archived articles on request', async () => {
    const { calls } = setup({ [`POST ${NEWS}/items/n1/archive`]: { ...ARTICLE, archived: true } });
    await waitFor(() => expect(calls.some((call) => call.url.includes('/items') && call.url.includes('archived=active'))).toBe(true));
    await chooseRowAction('Robots learn to stack', 'Archive');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Nothing is deleted/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.path === `${NEWS}/items/n1/archive`)).toBe(true));
    fireEvent.change(screen.getByLabelText('Archive'), { target: { value: 'archived' } });
    await waitFor(() => expect(calls.some((call) => call.url.includes('archived=archived'))).toBe(true));
  });

  it('edits tags of an article', async () => {
    const { calls } = setup({ [`PATCH ${NEWS}/items/n1`]: { ...ARTICLE, tags: ['Robotics', 'Research'] } });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit Robots learn to stack' }))[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Tags/), { target: { value: 'Robotics, Research, ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'PATCH')?.body.tags).toEqual(['Robotics', 'Research']));
  });

  it('refreshes one source, shows its health and asks before allowing images', async () => {
    const failing = { ...SOURCES.items[1], enabled: true, health: { consecutive_failures: 3, next_check_after: '2026-12-05T02:00:00Z', last_error: 'Source DNS lookup failed.' } };
    const { calls } = setup({
      [`${NEWS}/sources`]: { items: [SOURCES.items[0], failing] },
      [`POST ${NEWS}/sources/nasa-technology/collect`]: { id: 'r3', status: 'success', mode: 'source', results: [{ source_id: 'nasa-technology', status: 'success', inserted: 2, duplicate: 1 }] },
      [`PUT ${NEWS}/sources/custom-1/images`]: { id: 'custom-1', show_images: true },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Sources' }));
    expect((await screen.findAllByText(/3 failed runs in a row/)).length).toBeGreaterThan(0);
    fireEvent.click(await firstButton('Refresh NASA Technology now'));
    expect(await screen.findByText('NASA Technology refreshed')).toBeInTheDocument();
    expect(screen.getByText('2 new, 1 duplicates.')).toBeInTheDocument();
    fireEvent.click(await firstButton('Allow images from Synthetic Wire'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/permits other sites to show the images/)).toBeInTheDocument();
    expect(calls.some((call) => call.path.endsWith('/images'))).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Allow images' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'PUT' && call.path === `${NEWS}/sources/custom-1/images`)?.body).toEqual({ show_images: true }));
  });

  it('manages categories: add with keywords, and delete one in use only after choosing where its articles go', async () => {
    const { calls } = setup({
      [`POST ${NEWS}/categories`]: [201, { key: 'quantum', label: 'Quantum', builtin: false, enabled: true, keywords: ['qubit'], article_count: 0, sort_order: 100 }],
      [`DELETE ${NEWS}/categories/space-tech`]: { deleted: 'space-tech', moved_articles: 2, moved_to: 'Technology News' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Categories' }));
    expect((await screen.findAllByText('satellite, rocket')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Delete AI News' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add category' }));
    let dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: 'Quantum' } });
    fireEvent.change(within(dialog).getByLabelText(/^Keywords/), { target: { value: 'qubit, quantum computer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add category' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST' && call.path === `${NEWS}/categories`)?.body).toMatchObject({ label: 'Quantum', keywords: ['qubit', 'quantum computer'] }));

    fireEvent.click(await firstButton('Delete Space Tech'));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete category' }));
    expect(await within(dialog).findByText('Choose the category that receives its articles.')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'DELETE')).toBe(false);
    fireEvent.change(within(dialog).getByLabelText('Move articles to'), { target: { value: 'technology-news' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete category' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.url === `${NEWS}/categories/space-tech?reassign_to=technology-news`)).toBe(true));
  });

  it('labels the run mode and archived count in the history', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh history' }));
    expect(await screen.findByText(/Every-30-minute run/)).toBeInTheDocument();
    expect(screen.getByText(/2 archived/)).toBeInTheDocument();
  });
});
