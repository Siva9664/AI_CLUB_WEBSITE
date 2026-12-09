import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { mockFetch, renderWithProviders } from '../../test/utils';
import NewsArticlePage from './NewsArticlePage';
import NewsReportPage from './NewsReportPage';
import NewsReportsPage from './NewsReportsPage';

const CITATIONS = [
  { ref: 1, content_id: 'n1', title: 'Ransomware gang hits hospital network', url: 'https://wire.example.org/r', publisher: 'Synthetic Wire', published_at: '2026-12-08T06:00:00Z', category: 'Cybersecurity', evidence: 'news', summary: null, headline_only: true },
  { ref: 2, content_id: 'n2', title: 'A smaller transformer for edge devices', url: 'https://arxiv.org/abs/1', publisher: 'arXiv', published_at: '2026-12-08T07:00:00Z', category: 'AI News', evidence: 'preprint', summary: 'Fewer parameters.', headline_only: false },
];
const CONTENT = {
  format: 1, method: 'digest', period: { label: '8 December 2026' }, generated_at: '2026-12-09T01:30:00Z',
  executive_summary: [{ text: '2 articles from 2 publishers were published.', refs: [], kind: 'statistic' }, { text: 'The highest-ranked story was the ransomware attack.', refs: [1] }],
  developments: [{ title: 'Ransomware gang hits hospital network', text: '', refs: [1] }],
  trends: [], categories: [{ key: 'cybersecurity', label: 'Cybersecurity', count: 1, refs: [1] }], research_refs: [2], industry_refs: [], opportunity_refs: [],
  education: [], takeaways: [{ text: '1 research preprint was published; preprints are not peer reviewed.', refs: [2] }], editor_note: 'Patch your systems.',
  statistics: { articles: 2, cited: 2, publishers: 2, headline_only: 1 },
};
const REPORT = { id: 'r1', slug: 'daily-2026-12-08', kind: 'daily', title: 'Daily Technology Report: 8 December 2026', period: { label: '8 December 2026' }, summary: '2 articles from 2 publishers were published.',
  method: 'digest', narrative: false, article_count: 2, published_at: '2026-12-09T02:00:00Z', archived: false };

afterEach(() => { document.head.querySelectorAll('link[rel="canonical"], script[type="application/ld+json"], meta[data-page-meta]').forEach((node) => node.remove()); });

describe('technology report pages', () => {
  it('lists published reports and filters by type through the address', async () => {
    const { calls } = mockFetch({ '/api/v1/public/news/reports': { items: [REPORT], total: 1, page: 1, page_size: 12 } });
    renderWithProviders(<NewsReportsPage />, { path: '/news/reports' });
    expect(await screen.findByRole('link', { name: REPORT.title })).toHaveAttribute('href', '/news/reports/daily-2026-12-08');
    fireEvent.change(screen.getByLabelText('Report type'), { target: { value: 'weekly' } });
    await waitFor(() => expect(calls.some((call) => call.url.includes('kind=weekly'))).toBe(true));
    expect(screen.getByTestId('location').textContent).toContain('kind=weekly');
  });

  it('uses the student endpoint in the portal and says when nothing is published', async () => {
    const { calls } = mockFetch({ '/api/v1/student/news/reports': { items: [], total: 0, page: 1, page_size: 12 } });
    renderWithProviders(<NewsReportsPage portal />, { path: '/student/news/reports' });
    expect(await screen.findByText('No reports published yet')).toBeInTheDocument();
    expect(calls.every((call) => !call.path.startsWith('/api/v1/public/news/reports'))).toBe(true);
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  });

  it('shows a report with numbered sources, evidence types, the method note and search metadata', async () => {
    mockFetch({ '/api/v1/public/news/reports/daily-2026-12-08': { ...REPORT, content: CONTENT, citations: CITATIONS, version: 1, related: [] } });
    renderWithProviders(<NewsReportPage />, { path: '/news/reports/daily-2026-12-08', routePath: '/news/reports/:slug' });
    expect(await screen.findByRole('heading', { level: 1, name: REPORT.title })).toBeInTheDocument();
    expect(screen.getByText(/Headline digest: assembled automatically/)).toBeInTheDocument();
    const sources = screen.getByRole('region', { name: 'Sources' });
    expect(within(sources).getByRole('link', { name: /A smaller transformer/ })).toHaveAttribute('href', 'https://arxiv.org/abs/1');
    expect(within(sources).getByText('Preprint (not peer reviewed)')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Source 1' })[0]).toHaveAttribute('href', '#report-daily-2026-12-08-ref-1');
    expect(screen.getByText(/Headline only: the publisher's feed permits no summary/)).toBeInTheDocument();
    expect(screen.getByText('Patch your systems.')).toBeInTheDocument();
    await waitFor(() => expect(document.title).toContain(REPORT.title));
    expect(document.head.querySelector('link[rel="canonical"]').href).toMatch(/\/news\/reports\/daily-2026-12-08$/);
    expect(JSON.parse(document.head.querySelector('script[type="application/ld+json"]').textContent).headline).toBe(REPORT.title);
  });

  it('says a missing or unpublished report is not found', async () => {
    mockFetch({});
    renderWithProviders(<NewsReportPage />, { path: '/news/reports/draft-one', routePath: '/news/reports/:slug' });
    expect(await screen.findByText('Report not found')).toBeInTheDocument();
  });

  it('shows an article page with the original link, related articles and citing reports, never indexed', async () => {
    const ARTICLE = { id: 'n1', title: 'Ransomware gang hits hospital network', summary: '', category: 'cybersecurity', category_label: 'Cybersecurity', source_name: 'Synthetic Wire',
      original_url: 'https://wire.example.org/r', published_at: '2026-12-08T06:00:00Z', tags: ['security'], coverage: 3, also_reported_by: [] };
    mockFetch({
      '/api/v1/public/news/items/n1': ARTICLE,
      '/api/v1/public/news/items/n1/related': { items: [{ ...ARTICLE, id: 'n9', title: 'Another breach story' }] },
      '/api/v1/public/news/items/n1/reports': { items: [REPORT] },
    });
    renderWithProviders(<NewsArticlePage />, { path: '/news/article/n1', routePath: '/news/article/:id' });
    expect(await screen.findByRole('heading', { level: 1, name: ARTICLE.title })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read the full article at Synthetic Wire/ })).toHaveAttribute('href', ARTICLE.original_url);
    expect(await screen.findByRole('link', { name: REPORT.title })).toHaveAttribute('href', '/news/reports/daily-2026-12-08');
    expect(await screen.findByText('Another breach story')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Details: Another breach story' })).toHaveAttribute('href', '/news/article/n9');
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  });
});
