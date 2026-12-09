import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { mockFetch, renderWithProviders } from '../../test/utils';
import NewsPage, { SCHEDULE_TEXT } from './NewsPage';

const story = (id, title, at, extra = {}) => ({
  id, title, summary: `${title}: a short publisher summary.`, category: 'ai-news', category_label: 'AI News', source_name: 'Synthetic Wire',
  source_url: 'https://wire.example.org', original_url: `https://wire.example.org/${id}`, published_at: at, attribution: 'Source: Synthetic Wire',
  tags: ['Robotics'], coverage: 1, featured: false, archived: false, rights: 'summary',
  media: { kind: 'cover', category: 'ai-news', label: 'AI News' }, ...extra,
});

const LEAD = story('n9', 'Synthetic lab robot sorts parcels', '2026-12-06T06:00:00Z', {
  media: { kind: 'publisher', src: '/api/v1/public/news/images/' + 'a'.repeat(40) + '.png', alt: '', credit: 'Image: Synthetic Wire', credit_url: 'https://wire.example.org/n9' },
});
const SECOND = story('n8', 'Synthetic compiler release', '2026-12-06T05:00:00Z', {
  tags: ['Open Source'], media: { kind: 'illustration', src: '/api/v1/public/news/illustrations/' + 'b'.repeat(40) + '.webp', alt: 'AI-generated illustration: abstract artwork', credit: 'AI-generated illustration' },
});
const TIE = story('n7', 'Synthetic chip tape-out', '2026-12-06T05:00:00Z', { rights: 'headline' });
const OLDER = story('n5', 'Synthetic cloud outage review', '2026-12-05T10:00:00Z');
const NEWEST = story('n10', 'Synthetic quantum error correction result', '2026-12-06T07:00:00Z');
const ARCHIVED = story('n1', 'Synthetic archived notice', '2026-08-01T10:00:00Z', { archived: true });

const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

function setup({ path = '/news', portal = false, feed, head } = {}) {
  const prefix = portal ? '/api/v1/student/news' : '/api/v1/public/news';
  const handle = mockFetch({
    [`${prefix}/feed`]: feed || ((call) => (call.url.includes('before=')
      ? json({ items: [OLDER], next_cursor: null })
      : json({ items: call.url.includes('tag=') ? [SECOND] : [LEAD, SECOND, TIE], next_cursor: call.url.includes('tag=') ? null : 'cursor-1' }))),
    [`${prefix}/feed/head`]: head || { id: LEAD.id, published_at: LEAD.published_at },
    [prefix]: (call) => json({ items: call.url.includes('archived=true') ? [ARCHIVED] : [], total: 1, page: 1, page_size: 12 }),
    '/api/v1/public/news': (call) => json({ items: call.url.includes('archived=true') ? [ARCHIVED] : [], total: 1, page: 1, page_size: 12 }),
    '/api/v1/public/news/categories': { items: [{ key: 'ai-news', label: 'AI News', count: 4 }] },
    '/api/v1/public/news/trending': { items: [SECOND] },
    '/api/v1/public/news/featured': { items: [LEAD] },
    '/api/v1/public/news/tags': { items: [{ tag: 'Robotics', count: 3 }, { tag: 'Open Source', count: 1 }] },
  });
  renderWithProviders(<NewsPage portal={portal} />, { path });
  return handle;
}

beforeEach(() => { window.sessionStorage.clear(); });
const feedStatus = () => within(screen.getByRole('region', { name: 'Latest stories' })).getByRole('status');

describe('newsroom feed', () => {
  it('leads with the newest story and lists the rest newest first, without repeating the lead', async () => {
    const { calls } = setup();
    const lead = await screen.findByRole('article', { name: 'Lead story' });
    expect(within(lead).getByRole('heading', { name: LEAD.title })).toBeInTheDocument();
    expect(within(lead).getByRole('link', { name: LEAD.title })).toHaveAttribute('href', '/news/article/n9');
    expect(within(lead).getByText(LEAD.summary)).toBeInTheDocument();
    expect(within(lead).getByText(/IST$/)).toBeInTheDocument();
    expect(within(lead).getByRole('link', { name: /^Image: Synthetic Wire/ })).toHaveAttribute('href', 'https://wire.example.org/n9');
    expect(lead.querySelector('img')).toHaveAttribute('src', LEAD.media.src);
    const list = screen.getByRole('list', { name: 'More stories, newest first' });
    const titles = within(list).getAllByRole('heading', { level: 3 }).map((node) => node.textContent);
    expect(titles).toEqual([SECOND.title, TIE.title]);
    expect(screen.getByText(new RegExp(SCHEDULE_TEXT.replace('.', '\\.')))).toBeInTheDocument();
    expect(calls.find((call) => call.path === '/api/v1/public/news/feed').url).toContain('limit=13');
  });

  it('labels illustrations, falls back to the category cover and hides headline-only summaries', async () => {
    setup();
    const list = await screen.findByRole('list', { name: 'More stories, newest first' });
    const [second, tie] = within(list).getAllByRole('article');
    expect(second.querySelector('img')).toHaveAttribute('src', SECOND.media.src);
    expect(second.querySelector('img')).toHaveAttribute('loading', 'lazy');
    expect(tie.querySelector('img')).toBeNull();
    expect(tie.querySelector('.news-cover')).not.toBeNull();
    expect(within(tie).queryByText(TIE.summary)).not.toBeInTheDocument();
  });

  it('loads older stories with the cursor from the Load more button and announces them', async () => {
    const { calls } = setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more stories' }));
    expect(await screen.findByRole('heading', { name: OLDER.title })).toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('before=cursor-1') && call.url.includes('limit=12'))).toBe(true);
    expect(feedStatus()).toHaveTextContent('1 more story loaded.');
    expect(screen.queryByRole('button', { name: 'Load more stories' })).not.toBeInTheDocument();
    expect(screen.getByText(/reached the oldest current story/)).toBeInTheDocument();
  });

  it('never shows a story twice when pages overlap', async () => {
    setup({ feed: (call) => json(call.url.includes('before=') ? { items: [TIE, OLDER], next_cursor: null } : { items: [LEAD, SECOND, TIE], next_cursor: 'cursor-1' }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Load more stories' }));
    await screen.findByRole('heading', { name: OLDER.title });
    expect(screen.getAllByRole('heading', { name: TIE.title })).toHaveLength(1);
  });

  it('offers new stories without moving the page, then shows them on request', async () => {
    let newest = LEAD;
    setup({
      head: () => json({ id: newest.id, published_at: newest.published_at }),
      feed: (call) => json(call.url.includes('before=') ? { items: [], next_cursor: null } : { items: newest === LEAD ? [LEAD, SECOND] : [NEWEST, LEAD, SECOND], next_cursor: null }),
    });
    await screen.findByRole('article', { name: 'Lead story' });
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(feedStatus()).toHaveTextContent(''));
    expect(screen.queryByRole('button', { name: 'New stories available' })).not.toBeInTheDocument();
    newest = NEWEST;
    act(() => { window.dispatchEvent(new Event('focus')); });
    const button = await screen.findByRole('button', { name: 'New stories available' });
    expect(within(screen.getByRole('article', { name: 'Lead story' })).getByRole('heading', { name: LEAD.title })).toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Lead story' })).getByRole('heading', { name: NEWEST.title })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'New stories available' })).not.toBeInTheDocument();
  });

  it('restores the saved feed and scroll position when the reader comes back', async () => {
    window.sessionStorage.setItem('news-feed:/public/news/feed', JSON.stringify({ items: [LEAD, SECOND, TIE, OLDER], cursor: null, y: 1234, at: Date.now() }));
    const { calls } = setup();
    expect(await screen.findByRole('heading', { name: OLDER.title })).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/v1/public/news/feed')).toBe(false);
    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith({ top: 1234, behavior: 'auto' }));
  });

  it('ignores a saved feed that is too old', async () => {
    window.sessionStorage.setItem('news-feed:/public/news/feed', JSON.stringify({ items: [OLDER], cursor: null, y: 50, at: Date.now() - 3_600_000 }));
    const { calls } = setup();
    await screen.findByRole('article', { name: 'Lead story' });
    expect(calls.some((call) => call.path === '/api/v1/public/news/feed')).toBe(true);
  });

  it('shows an error with a retry when the feed fails', async () => {
    let fail = true;
    setup({ feed: () => (fail ? new Response(JSON.stringify({ error: 'Boom' }), { status: 500, headers: { 'Content-Type': 'application/json' } }) : json({ items: [LEAD], next_cursor: null })) });
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByRole('article', { name: 'Lead story' })).toBeInTheDocument();
  });

  it('filters by tag and can clear the tag', async () => {
    const { calls } = setup();
    const list = await screen.findByRole('list', { name: 'More stories, newest first' });
    fireEvent.click(within(list).getAllByRole('button', { name: 'Show articles tagged Open Source' })[0]);
    await waitFor(() => expect(calls.some((call) => call.path === '/api/v1/public/news/feed' && call.url.includes('tag=Open+Source'))).toBe(true));
    expect(screen.getByTestId('location').textContent).toContain('tag=Open+Source');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the tag filter Open Source' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).not.toContain('tag='));
  });

  it('opens the archive view with numbered pages', async () => {
    const { calls } = setup();
    fireEvent.click(within(await screen.findByRole('group', { name: 'News view' })).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(calls.some((call) => call.url.includes('archived=true'))).toBe(true));
    expect(await screen.findByText(ARCHIVED.title)).toBeInTheDocument();
    expect(screen.getByText(/move to the archive 90 days after publication/)).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Lead story' })).not.toBeInTheDocument();
  });

  it('uses the student feed and student article links in the portal', async () => {
    const { calls } = setup({ path: '/student/news', portal: true });
    const lead = await screen.findByRole('article', { name: 'Lead story' });
    expect(within(lead).getByRole('link', { name: LEAD.title })).toHaveAttribute('href', '/student/news/article/n9');
    expect(calls.some((call) => call.path === '/api/v1/student/news/feed')).toBe(true);
    expect(calls.some((call) => call.path === '/api/v1/public/news/feed')).toBe(false);
  });
});
