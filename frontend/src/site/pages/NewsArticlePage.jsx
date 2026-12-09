import { Link, useParams } from 'react-router-dom';
import { CLUB_NAME } from '../../config/brand';
import { safeUrl } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { Badge, Breadcrumbs, ErrorState, Skeleton } from '../../ui';
import { NewsCard } from '../cards';
import { OutboundLink } from '../ExternalLink';
import { formatDate } from '../format';
import { reportPath } from '../news/report-format';
import { useDocumentMeta } from '../news/useDocumentMeta';

/**
 * One article's metadata page: what the publisher's feed permits (headline, summary when allowed, date, tags), the
 * link to the original, other publishers that carried it, related articles and the club's reports that cite it. The
 * article itself is never reproduced. Syndicated articles are not offered to search engines as the club's own pages.
 */
export default function NewsArticlePage({ portal = false }) {
  const { id = '' } = useParams();
  const path = `/public/news/items/${encodeURIComponent(id)}`;
  const article = useResource(path);
  const related = useResource(`${path}/related`);
  const reports = useResource(`${path}/reports`);
  const data = article.data;
  const newsPath = portal ? '/student/news' : '/news';
  useDocumentMeta({ enabled: Boolean(data), title: data ? `${data.title} — ${CLUB_NAME}` : '', description: data?.summary || undefined, noindex: true });

  const shell = portal ? 'grid gap-6' : 'site-container grid gap-6 py-10';
  if (article.loading) return <div className={shell}><Skeleton className="h-10 w-2/3" /><Skeleton className="h-40" /></div>;
  if (article.error) {
    return <div className={shell}><ErrorState title={article.error.status === 404 ? 'Article not found' : 'The article could not be loaded'}
      error={article.error.status === 404 ? 'It may have been removed or unpublished.' : article.error} onRetry={article.error.status === 404 ? undefined : article.retry} />
      <p className="m-0"><Link to={newsPath} className="font-semibold text-link">Back to news</Link></p></div>;
  }
  const others = Array.isArray(data.also_reported_by) ? data.also_reported_by : [];
  const relatedItems = (related.data?.items || []).filter((item) => item.id !== data.id);
  const citing = reports.data?.items || [];
  return <article className={shell}>
    <Breadcrumbs items={[{ label: 'News', to: newsPath }, ...(data.category ? [{ label: data.category_label, to: `${newsPath}?category=${encodeURIComponent(data.category)}` }] : []), { label: data.title }]} />
    <header className="grid max-w-3xl gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {data.category_label && <Badge tone="cyan">{data.category_label}</Badge>}
        {data.archived && <Badge tone="neutral">Archived</Badge>}
      </div>
      <h1 className="m-0 text-3xl leading-tight md:text-4xl">{data.title}</h1>
      <p className="m-0 text-sm text-subtle">{data.source_name}{data.published_at ? ` · ${formatDate(data.published_at)}` : ''}{data.coverage > 1 ? ` · Reported by ${data.coverage} publishers` : ''}</p>
    </header>
    <div className="grid max-w-3xl gap-4">
      {data.image && <img src={data.image} alt="" className="aspect-[16/9] w-full rounded-xl object-cover" width="960" height="540" />}
      {data.summary ? <p className="m-0 text-lg text-ink">{data.summary}</p> : <p className="m-0 text-muted">The publisher's feed has no summary for this article.</p>}
      {data.tags?.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Tags">
        {data.tags.map((tag) => <li key={tag}><Link to={`${newsPath}?tag=${encodeURIComponent(tag)}`} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted hover:text-link">#{tag}</Link></li>)}
      </ul>}
      {safeUrl(data.original_url) && <div><OutboundLink href={data.original_url} className="ui-btn ui-btn--primary">Read the full article at {data.source_name}</OutboundLink></div>}
      <p className="m-0 rounded-lg bg-surface-2 p-3 text-xs text-muted">{data.attribution || `Source: ${data.source_name}`}. This page shows only the publisher's own feed metadata; the article belongs to {data.source_name} and is available on their website.</p>
      {others.length > 0 && <section aria-label="Also reported by">
        <h2 className="m-0 mb-2 text-lg">Also reported by</h2>
        <ul className="m-0 grid list-none gap-1 p-0 text-sm">{others.map((other) => <li key={other.url}><OutboundLink href={other.url} className="text-link">{other.source_name}: {other.title}</OutboundLink></li>)}</ul>
      </section>}
      {citing.length > 0 && <section aria-label="Reports citing this article">
        <h2 className="m-0 mb-2 text-lg">In the club's reports</h2>
        <ul className="m-0 grid list-none gap-1 p-0 text-sm">{citing.map((report) => <li key={report.id}><Link to={reportPath(report.slug, portal)} className="text-link">{report.title}</Link></li>)}</ul>
      </section>}
    </div>
    {relatedItems.length > 0 && <section aria-label="Related articles" className="grid gap-4">
      <h2 className="m-0 text-lg">Related articles</h2>
      <div className="grid gap-4 md:grid-cols-2">{relatedItems.map((item) => <NewsCard key={item.id} item={item} detailPath={`${portal ? '/student' : ''}/news/article/${encodeURIComponent(item.id)}`} />)}</div>
    </section>}
  </article>;
}
