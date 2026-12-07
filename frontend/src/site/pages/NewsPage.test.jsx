import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockFetch, renderWithProviders } from '../../test/utils';
import NewsPage, { SCHEDULE_TEXT } from './NewsPage';

const STAR = { id: 'n1', title: 'Synthetic lab robot sorts parcels', summary: 'A short publisher summary.', category: 'ai-news', category_label: 'AI News', source_name: 'Synthetic Wire',
  source_url: 'https://wire.example.org', original_url: 'https://wire.example.org/robot', published_at: '2026-12-06T06:00:00Z', attribution: 'Source: Synthetic Wire',
  tags: ['Robotics', 'Research'], image: '/api/v1/public/news/images/' + 'a'.repeat(40) + '.png', coverage: 2, featured: true, archived: false };
const PLAIN = { ...STAR, id: 'n2', title: 'Synthetic compiler release', tags: ['Open Source'], image: null, coverage: 1, featured: false };
const OLD = { ...PLAIN, id: 'n3', title: 'Synthetic archived notice', archived: true };

function setup(path = '/news') {
  const handle = mockFetch({
    '/api/v1/public/news': (call) => {
      const archived = call.url.includes('archived=true');
      const items = archived ? [OLD] : call.url.includes('tag=') ? [STAR] : [STAR, PLAIN];
      return new Response(JSON.stringify({ items, total: items.length, page: 1, page_size: 12 }), { headers: { 'Content-Type': 'application/json' } });
    },
    '/api/v1/public/news/categories': { items: [{ key: 'ai-news', label: 'AI News', count: 2 }] },
    '/api/v1/public/news/trending': { items: [STAR, PLAIN] },
    '/api/v1/public/news/featured': { items: [STAR] },
    '/api/v1/public/news/tags': { items: [{ tag: 'Robotics', count: 1 }, { tag: 'Open Source', count: 1 }] },
    '/api/v1/public/news/items/n1': { ...STAR, also_reported_by: [{ source_name: 'Second Wire', url: 'https://second.example.org/9', title: 'Robot sorts parcels' }] },
  });
  renderWithProviders(<NewsPage />, { path });
  return handle;
}

describe('public news page', () => {
  it('shows the schedule, a featured story and the latest articles without repeating the featured one', async () => {
    setup();
    expect(await screen.findByRole('heading', { name: 'Featured' })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(SCHEDULE_TEXT.replace('.', '\\.')))).toBeInTheDocument();
    const featured = screen.getByRole('heading', { name: 'Featured' }).closest('section');
    expect(within(featured).getByText('Synthetic lab robot sorts parcels')).toBeInTheDocument();
    const latest = screen.getByRole('heading', { name: 'Latest articles' }).closest('section');
    expect(within(latest).queryByText('Synthetic lab robot sorts parcels')).not.toBeInTheDocument();
    expect(within(latest).getByText('Synthetic compiler release')).toBeInTheDocument();
    expect(featured.querySelector('img')).toHaveAttribute('src', STAR.image);
  });

  it('previews an article with its summary, tags, other publishers and the original link', async () => {
    const { calls } = setup();
    fireEvent.click((await screen.findAllByRole('button', { name: /Preview: Synthetic lab robot sorts parcels/ }))[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('A short publisher summary.')).toBeInTheDocument();
    expect(await within(dialog).findByText(/Second Wire: Robot sorts parcels/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: /Read the full article at Synthetic Wire/ })).toHaveAttribute('href', STAR.original_url);
    expect(within(dialog).getByText(/the full article\s+belongs to Synthetic Wire/)).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/v1/public/news/items/n1')).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('filters by tag and can clear the tag', async () => {
    const { calls } = setup();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Show articles tagged Open Source' }))[0]);
    await waitFor(() => expect(calls.some((call) => call.url.includes('tag=Open+Source'))).toBe(true));
    expect(screen.getByTestId('location').textContent).toContain('tag=Open+Source');
    expect(screen.queryByRole('heading', { name: 'Featured' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the tag filter Open Source' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).not.toContain('tag='));
  });

  it('opens the archive view', async () => {
    const { calls } = setup();
    fireEvent.click(within(await screen.findByRole('group', { name: 'News view' })).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(calls.some((call) => call.url.includes('archived=true'))).toBe(true));
    expect(await screen.findByText('Synthetic archived notice')).toBeInTheDocument();
    expect(screen.getByText(/move to the archive 90 days after publication/)).toBeInTheDocument();
    expect(screen.getAllByText('Archived').length).toBeGreaterThan(0);
  });
});
