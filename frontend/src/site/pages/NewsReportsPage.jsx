import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Archive, FileText } from 'lucide-react';
import { CLUB_NAME } from '../../config/brand';
import { useResource } from '../../lib/useResource';
import { Badge, Card, EmptyState, ErrorState, Pagination, SearchInput, Select, Skeleton, Tabs } from '../../ui';
import PortalHeading from '../../portal/PortalHeading';
import { formatDate } from '../format';
import { PageHeader } from '../Section';
import { REPORT_KIND_FILTERS, REPORT_KINDS, reportPath } from '../news/report-format';
import { useDocumentMeta } from '../news/useDocumentMeta';

const VIEWS = [{ value: '', label: 'Current' }, { value: 'archive', label: 'Archive' }];

export function ReportCard({ report, portal = false }) {
  return <Card as="article" interactive className="grid content-start gap-2 p-5">
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone="violet">{REPORT_KINDS[report.kind] || 'Report'}</Badge>
      {report.method === 'narrative' && <Badge tone="info">AI-assisted, editor approved</Badge>}
      {report.archived && <Badge tone="neutral">Archived</Badge>}
    </div>
    <h3 className="m-0 text-base leading-snug md:text-lg"><Link to={reportPath(report.slug, portal)} className="hover:text-link">{report.title}</Link></h3>
    {report.summary && <p className="m-0 line-clamp-3 text-sm text-muted">{report.summary}</p>}
    <p className="m-0 text-xs text-subtle">{report.period?.label}{report.article_count ? ` · ${report.article_count} sources` : ''}{report.published_at ? ` · Published ${formatDate(report.published_at)}` : ''}</p>
  </Card>;
}

export default function NewsReportsPage({ portal = false }) {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || '';
  const q = params.get('q') || '';
  const archive = params.get('view') === 'archive';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [search, setSearch] = useState(q);
  const base = portal ? '/student/news/reports' : '/public/news/reports';
  const query = new URLSearchParams();
  if (kind) query.set('kind', kind);
  if (q) query.set('q', q);
  if (archive) query.set('archived', 'true');
  if (page > 1) query.set('page', String(page));
  const text = query.toString();
  const list = useResource(`${base}${text ? `?${text}` : ''}`);
  const items = Array.isArray(list.data?.items) ? list.data.items : [];
  const description = 'Daily, weekly and monthly technology reports built from the news the club collects, with every statement linked to its sources.';
  useDocumentMeta({ title: `Technology reports — ${CLUB_NAME}`, description, path: portal ? undefined : '/news/reports', noindex: portal });

  useEffect(() => {
    if (search === q) return undefined;
    const timer = setTimeout(() => {
      const next = new URLSearchParams(params);
      if (search.trim()) next.set('q', search.trim()); else next.delete('q');
      next.delete('page');
      setParams(next, { replace: true });
    }, 350);
    return () => clearTimeout(timer);
  }, [search, q, params, setParams]);

  function update(changes) {
    const next = new URLSearchParams(params);
    Object.entries(changes).forEach(([key, value]) => { if (value) next.set(key, value); else next.delete(key); });
    next.delete('page');
    setParams(next, { replace: true });
  }

  return <>
    {portal ? <PortalHeading eyebrow="News" title="Technology reports" description={description} actions={<Link to="/student/news" className="ui-btn">Back to news</Link>} />
      : <PageHeader eyebrow="News" title="Technology reports" description={description}>
        <p className="mb-0 mt-4 text-sm"><Link to="/news" className="font-semibold text-link">Back to the latest news</Link></p>
      </PageHeader>}
    <div className={portal ? 'grid gap-6' : 'site-container grid gap-6 py-10'}>
      <div className="ui-glass grid gap-4 p-4 md:p-5">
        <Tabs asFilter label="Report view" value={archive ? 'archive' : ''} onChange={(value) => update({ view: value })} items={VIEWS} />
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_16rem]">
          <SearchInput value={search} onChange={setSearch} label="Search reports" placeholder="Search report titles" />
          <Select label="Report type" value={kind} onChange={(event) => update({ kind: event.target.value })} options={REPORT_KIND_FILTERS} />
        </div>
      </div>
      <section aria-label={archive ? 'Archived reports' : 'Reports'} aria-busy={list.loading}>
        {list.loading && <div className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map((key) => <Skeleton key={key} className="h-36" />)}</div>}
        {list.error && <ErrorState title="Reports could not be loaded" error={list.error} onRetry={list.retry} />}
        {!list.loading && !list.error && items.length === 0 && <EmptyState icon={archive ? Archive : FileText} title={kind || q ? 'No reports match' : archive ? 'The archive is empty' : 'No reports published yet'}>
          {kind || q ? 'Try another type or search.' : 'Reports appear here once a club editor publishes them.'}
        </EmptyState>}
        {items.length > 0 && <>
          <div className="grid gap-4 md:grid-cols-2">{items.map((report) => <ReportCard key={report.id} report={report} portal={portal} />)}</div>
          <Pagination className="mt-8" page={list.data?.page || page} pageSize={list.data?.page_size || items.length} total={list.data?.total || items.length} label="Report pages"
            onChange={(value) => { const next = new URLSearchParams(params); if (value > 1) next.set('page', String(value)); else next.delete('page'); setParams(next); window.scrollTo({ top: 0 }); }} />
        </>}
      </section>
    </div>
  </>;
}
