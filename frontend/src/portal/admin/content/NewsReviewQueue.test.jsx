import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, jsonResponse, mockFetch, renderWithProviders } from '../../../test/utils';
import NewsAdminPage from './NewsAdminPage';

const auth = authValue({ session: ADMIN });
const NEWS = '/api/v1/admin/content/news';
const WAITING = { id: 'd1', title: 'Startup claims AI breakthrough in battery chemistry', summary: 'Reported by hype-wire.example.org on 2026-12-08.',
  category: 'ai-news', category_label: 'AI News', source_name: 'hype-wire.example.org', source_id: 'gdelt-ai-discovery', publisher: 'hype-wire.example.org',
  confirmed_by: ['reuters.com'], status: 'draft', approval: 'pending', published_at: '2026-12-08T00:30:00Z', original_url: 'https://hype-wire.example.org/battery' };
const DOMAINS = { items: [{ domain: 'bio-ai.example.org', list: 'allow', note: null, created_at: '2026-12-07T10:00:00Z', created_by_name: 'E2E Administrator' }],
  reviewed_allow: ['reuters.com'], reviewed_block: ['youtube.com'], pending: 1 };

function setup(routes = {}) {
  const handle = mockFetch({
    '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
    [`${NEWS}/categories`]: { items: [] },
    [`${NEWS}/sources`]: { items: [] },
    [`${NEWS}/runs`]: { items: [], total: 0, page: 1, page_size: 20 },
    [`${NEWS}/items`]: (call) => jsonResponse(call.url.includes('approval=pending') ? { items: [WAITING], total: 1, page: 1, page_size: 20 } : { items: [], total: 0, page: 1, page_size: 20 }),
    [`${NEWS}/discovery/domains`]: DOMAINS,
    [`${NEWS}/overview`]: { counts: { published: 0, pending: 1, rejected: 0, archived: 0 }, scheduler: { state: 'running' }, sources: { enabled: 1, available: 19, failing: [] } },
    ...routes,
  });
  renderWithProviders(<NewsAdminPage />, { path: '/admin/news', auth });
  return handle;
}

async function openQueue() {
  fireEvent.click(await screen.findByRole('button', { name: 'Needs review (1)' }));
  return within(await screen.findByRole('list', { name: 'Articles waiting for review' }));
}

describe('news review queue', () => {
  it('approves all eligible articles only after confirming the exact list', async () => {
    const { calls } = setup({
      [`${NEWS}/review/eligible`]: { items: [{ id: 'd1', title: WAITING.title, publisher: 'hype-wire.example.org' }], total: 1 },
      [`POST ${NEWS}/review/approve-eligible`]: { approved: 1, ids: ['d1'] },
    });
    await openQueue();
    fireEvent.click(screen.getByRole('button', { name: 'Approve all eligible' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Publish 1 waiting article?')).toBeInTheDocument();
    expect(dialog.getByRole('list', { name: 'Articles to publish' })).toHaveTextContent('hype-wire.example.org');
    expect(calls.some((call) => call.path.endsWith('/approve-eligible'))).toBe(false);
    fireEvent.click(dialog.getByRole('button', { name: 'Publish all' }));
    await waitFor(() => expect(calls.find((call) => call.path === `${NEWS}/review/approve-eligible`)?.body).toEqual({ ids: ['d1'] }));
    expect(await screen.findByText('1 article published')).toBeInTheDocument();
  });

  it('keeps the dialog open with the reason when the list changed meanwhile', async () => {
    setup({
      [`${NEWS}/review/eligible`]: { items: [{ id: 'd1', title: WAITING.title, publisher: 'hype-wire.example.org' }], total: 1 },
      [`POST ${NEWS}/review/approve-eligible`]: () => jsonResponse({ error: 'The articles waiting for review changed. Review the list again before approving.', code: 'ELIGIBLE_CHANGED' }, 409),
    });
    await openQueue();
    fireEvent.click(screen.getByRole('button', { name: 'Approve all eligible' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Publish all' }));
    expect(await dialog.findByText(/changed\. Review the list again/)).toBeInTheDocument();
  });

  it('says so when nothing waiting is eligible', async () => {
    setup({ [`${NEWS}/review/eligible`]: { items: [], total: 0 } });
    await openQueue();
    fireEvent.click(screen.getByRole('button', { name: 'Approve all eligible' }));
    expect(await screen.findByText('Nothing to approve')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows what is waiting, where it came from and who confirmed it', async () => {
    setup();
    const queue = await openQueue();
    const link = queue.getByRole('link', { name: /Startup claims AI breakthrough/ });
    expect(link).toHaveAttribute('href', 'https://hype-wire.example.org/battery');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(queue.getByText(/hype-wire\.example\.org · .* · AI News · also reported by reuters\.com/)).toBeInTheDocument();
    expect(screen.getByText('bio-ai.example.org')).toBeInTheDocument();
  });

  it('approves and rejects through the moderation actions', async () => {
    const { calls } = setup({ [`POST ${NEWS}/items/d1/approve`]: { id: 'd1', status: 'published' }, [`POST ${NEWS}/items/d1/reject`]: { id: 'd1', approval: 'rejected' } });
    const queue = await openQueue();
    fireEvent.click(queue.getByRole('button', { name: `Approve ${WAITING.title}` }));
    expect(await screen.findByText('Article published')).toBeInTheDocument();
    fireEvent.click(queue.getByRole('button', { name: `Reject ${WAITING.title}` }));
    expect(await screen.findByText('Article rejected')).toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual([`${NEWS}/items/d1/approve`, `${NEWS}/items/d1/reject`]);
  });

  it('adds the publisher to the allowlist only after confirmation', async () => {
    const { calls } = setup({ [`POST ${NEWS}/discovery/domains`]: [201, { domain: 'hype-wire.example.org', list: 'allow', published: 1 }] });
    const queue = await openQueue();
    fireEvent.click(queue.getByRole('button', { name: 'Add domain to allowlist: hype-wire.example.org' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add this publisher to the allowlist?' });
    expect(calls.some((call) => call.method === 'POST')).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to allowlist' }));
    expect(await screen.findByText('hype-wire.example.org added to the allowlist')).toBeInTheDocument();
    expect(calls.find((call) => call.method === 'POST').body).toEqual({ domain: 'hype-wire.example.org', list: 'allow' });
  });

  it('a failed approval stays on screen as an error', async () => {
    setup({ [`POST ${NEWS}/items/d1/approve`]: [409, { error: 'The source is disabled.' }] });
    const queue = await openQueue();
    fireEvent.click(queue.getByRole('button', { name: `Approve ${WAITING.title}` }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not published');
    await waitFor(() => expect(alert).toHaveTextContent('The source is disabled.'));
  });

  it('says so when nothing is waiting', async () => {
    setup({ [`${NEWS}/items`]: { items: [], total: 0, page: 1, page_size: 20 }, [`${NEWS}/discovery/domains`]: { ...DOMAINS, items: [], pending: 0 } });
    fireEvent.click(await screen.findByRole('button', { name: 'Needs review' }));
    expect(await screen.findByText('Nothing waiting for review')).toBeInTheDocument();
  });
});
