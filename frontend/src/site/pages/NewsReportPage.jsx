import { Link, useParams } from 'react-router-dom';
import { CLUB_NAME } from '../../config/brand';
import { useResource } from '../../lib/useResource';
import { Badge, Breadcrumbs, ErrorState, Skeleton } from '../../ui';
import { formatDate } from '../format';
import ReportView from '../news/ReportView';
import { REPORT_KINDS, reportPath } from '../news/report-format';
import { useDocumentMeta } from '../news/useDocumentMeta';
import { ReportCard } from './NewsReportsPage';

export default function NewsReportPage({ portal = false }) {
  const { slug = '' } = useParams();
  const report = useResource(`${portal ? '/student' : '/public'}/news/reports/${encodeURIComponent(slug)}`);
  const data = report.data;
  const listPath = portal ? '/student/news/reports' : '/news/reports';
  useDocumentMeta({
    enabled: Boolean(data),
    title: data ? `${data.title} — ${CLUB_NAME}` : '',
    description: data?.summary || data?.period?.label,
    path: portal ? undefined : reportPath(slug),
    type: 'article',
    noindex: portal,
    jsonLd: data && !portal ? {
      '@context': 'https://schema.org', '@type': 'Report', headline: data.title, datePublished: data.published_at, dateModified: data.updated_at || data.published_at,
      publisher: { '@type': 'Organization', name: CLUB_NAME }, about: data.period?.label, isBasedOn: (data.citations || []).filter((item) => item.url).slice(0, 20).map((item) => item.url),
    } : null,
  });

  const shell = portal ? 'grid gap-6' : 'site-container grid gap-6 py-10';
  if (report.loading) return <div className={shell}><Skeleton className="h-10 w-2/3" /><Skeleton className="h-64" /></div>;
  if (report.error) {
    return <div className={shell}><ErrorState title={report.error.status === 404 ? 'Report not found' : 'The report could not be loaded'}
      error={report.error.status === 404 ? 'It may have been unpublished or the address is wrong.' : report.error} onRetry={report.error.status === 404 ? undefined : report.retry} />
      <p className="m-0"><Link to={listPath} className="font-semibold text-link">All reports</Link></p></div>;
  }
  return <article className={shell}>
    <Breadcrumbs items={[{ label: 'News', to: portal ? '/student/news' : '/news' }, { label: 'Reports', to: listPath }, { label: data.title }]} />
    <header className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="violet">{REPORT_KINDS[data.kind] || 'Report'}</Badge>
        {data.method === 'narrative' && <Badge tone="info">AI-assisted, editor approved</Badge>}
        {data.archived && <Badge tone="neutral">Archived</Badge>}
      </div>
      <h1 className="m-0 text-3xl md:text-4xl">{data.title}</h1>
      <p className="m-0 text-sm text-subtle">Reporting period: {data.period?.label} (India time){data.published_at ? ` · Published ${formatDate(data.published_at)}` : ''}{data.version > 1 ? ` · Version ${data.version}` : ''}</p>
    </header>
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <ReportView content={data.content} citations={data.citations} idPrefix={`report-${data.slug}`} />
      {data.related?.length > 0 && <aside aria-label="Related reports" className="grid content-start gap-3">
        <h2 className="m-0 text-lg">Related reports</h2>
        {data.related.map((item) => <ReportCard key={item.id} report={item} portal={portal} />)}
      </aside>}
    </div>
  </article>;
}
