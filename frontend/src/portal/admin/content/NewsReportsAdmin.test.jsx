import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ADMIN, authValue, mockFetch, renderWithProviders } from '../../../test/utils';
import NewsAdminPage from './NewsAdminPage';

const auth = authValue({ session: ADMIN });
const NEWS = '/api/v1/admin/content/news';
const REPORTS = `${NEWS}/reports`;
const CITATIONS = [{ ref: 1, content_id: 'n1', title: 'NASA tests flight computer', url: 'https://www.nasa.gov/x', publisher: 'NASA', published_at: '2026-12-08T06:00:00Z', category: 'Technology News', evidence: 'announcement', summary: 'Tested for 120 hours.', headline_only: false }];
const CONTENT = { format: 1, method: 'narrative', executive_summary: [{ text: 'NASA tested a flight computer for 120 hours.', refs: [1] }], developments: [{ title: 'Flight computer', text: 'A 120-hour test.', refs: [1] }],
  trends: [], categories: [], research_refs: [], industry_refs: [1], opportunity_refs: [], education: [], takeaways: [], editor_note: '', statistics: { articles: 1, cited: 1, publishers: 1, headline_only: 0 } };
const DETAIL = { id: 'r1', slug: 'daily-2026-12-08', kind: 'daily', title: 'Daily Technology Report: 8 December 2026', period: { label: '8 December 2026' }, status: 'in_review', narrative: true,
  current_version: 2, published_version: null, review_note: null, versions: [{ version: 2, method: 'narrative', narrative: true, model: 'gpt-test', created_at: '2026-12-09T01:40:00Z' }, { version: 1, method: 'digest', narrative: false, created_at: '2026-12-09T01:30:00Z' }],
  runs: [], version: { version: 2, title: 'Daily Technology Report: 8 December 2026', content: CONTENT, narrative: true, citations: CITATIONS } };
const SCHEDULES = { items: [
  { kind: 'daily', enabled: true, run_at: '07:00', method: 'digest', auto_publish: false, max_articles: 25, next_run_at: '2026-12-10T01:30:00Z', next_period: { label: '9 December 2026' }, last_run: null, updated_at: 'a' },
  { kind: 'weekly', enabled: true, run_at: '07:00', method: 'digest', auto_publish: false, max_articles: 40, next_run_at: '2026-12-14T01:30:00Z', next_period: { label: '7 to 13 December 2026' }, last_run: null, updated_at: 'b' },
  { kind: 'monthly', enabled: true, run_at: '07:00', method: 'digest', auto_publish: false, max_articles: 60, next_run_at: '2027-01-01T01:30:00Z', next_period: { label: 'December 2026' }, last_run: null, updated_at: 'c' },
], provider: { configured: 'openai', model: 'gpt-test', daily_call_limit: 20, calls_last_day: 2 } };

function setup(path, routes = {}) {
  const handle = mockFetch({
    '/api/v1/auth/csrf': { csrfToken: 'csrf-abcdefghijklmnopqrstuvwxyz012345' },
    [`${NEWS}/categories`]: { items: [{ key: 'cybersecurity', label: 'Cybersecurity', enabled: true }] },
    [`${NEWS}/sources`]: { items: [] },
    [`${NEWS}/runs`]: { items: [], total: 0, page: 1, page_size: 20 },
    [`${NEWS}/discovery/domains`]: { items: [], reviewed_allow: [], reviewed_block: [], pending: 0 },
    [`${NEWS}/overview`]: { counts: { published: 1 }, scheduler: { state: 'running' }, sources: { enabled: 1, available: 19, failing: [] } },
    [`${NEWS}/items`]: { items: [], total: 0, page: 1, page_size: 20 },
    [REPORTS]: { items: [{ ...DETAIL, method: 'narrative', updated_at: '2026-12-09T01:40:00Z' }], total: 1, page: 1, page_size: 20 },
    [`${REPORTS}/schedules`]: SCHEDULES,
    [`${REPORTS}/runs`]: { items: [], total: 0, page: 1, page_size: 20 },
    [`${REPORTS}/r1`]: DETAIL,
    ...routes,
  });
  renderWithProviders(<NewsAdminPage />, { path, auth });
  return handle;
}

describe('news reports administration', () => {
  it('opens the Reports section from its address and reviews an AI narrative before publishing', async () => {
    const { calls } = setup('/admin/news/reports', { [`POST ${REPORTS}/r1/approve`]: { ...DETAIL, status: 'approved' } });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Open Daily Technology Report: 8 December 2026' }))[0]);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('AI-assisted narrative')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument(); // a narrative needs approval first
    expect(within(dialog).getAllByText(/Official announcement/).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    const confirm = (await screen.findAllByRole('dialog')).at(-1);
    fireEvent.click(within(confirm).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls.find((call) => call.path === `${REPORTS}/r1/approve`)?.body).toEqual({ version: 2 }));
  });

  it('requires a reason to reject', async () => {
    const { calls } = setup('/admin/news/reports', { [`POST ${REPORTS}/r1/reject`]: { ...DETAIL, status: 'rejected' } });
    fireEvent.click((await screen.findAllByRole('button', { name: 'Open Daily Technology Report: 8 December 2026' }))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    const confirm = (await screen.findAllByRole('dialog')).at(-1);
    fireEvent.change(within(confirm).getByLabelText(/Reason/), { target: { value: 'Lead story is outdated.' } });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(calls.find((call) => call.path === `${REPORTS}/r1/reject`)?.body).toEqual({ version: 2, note: 'Lead story is outdated.' }));
  });

  it('previews and generates a category report', async () => {
    const created = { ...DETAIL, id: 'r2', status: 'draft', narrative: false };
    const { calls } = setup('/admin/news/reports', {
      [`POST ${REPORTS}/preview`]: { title: 'Cybersecurity Report', content: { ...CONTENT, method: 'digest' }, citations: CITATIONS, method: 'digest' },
      [`POST ${REPORTS}`]: created,
      [`${REPORTS}/r2`]: created,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Generate report' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Report type'), { target: { value: 'category' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }));
    expect(await within(dialog).findByText('Choose a start and an end date.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^From/), { target: { value: '2026-12-01' } });
    fireEvent.change(within(dialog).getByLabelText(/^Category/), { target: { value: 'cybersecurity' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }));
    expect(await within(dialog).findByText('Preview: Cybersecurity Report')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Generate draft' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'POST' && call.path === REPORTS)?.body).toMatchObject({ kind: 'category', start_date: '2026-12-01', categories: ['cybersecurity'], method: 'digest' }));
  });

  it('keeps narrative schedules from publishing automatically', async () => {
    const { calls } = setup('/admin/news/schedules', { [`PUT ${REPORTS}/schedules/daily`]: { kind: 'daily' } });
    const card = (await screen.findByRole('heading', { name: 'Daily report' })).closest('.ui-card, div');
    const daily = within(card.parentElement);
    fireEvent.change(daily.getByLabelText('Method'), { target: { value: 'narrative' } });
    expect(daily.getByRole('switch', { name: /Publish headline digests automatically/ })).toBeDisabled();
    fireEvent.click(daily.getByRole('button', { name: 'Save daily report schedule' }));
    await waitFor(() => expect(calls.find((call) => call.method === 'PUT')?.body).toMatchObject({ method: 'narrative', auto_publish: false, max_articles: 25 }));
  });
});
