import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, Link2 } from 'lucide-react';
import { CLUB_NAME } from '../../config/brand';
import { safeUrl } from '../../lib/apiV1';
import { useResource } from '../../lib/useResource';
import { Badge, Breadcrumbs, Button, ErrorState, Skeleton } from '../../ui';
import { OutboundLink } from '../ExternalLink';
import { formatDateTime } from '../format';
import ArticleHero from '../news/ArticleHero';
import DataFigure from '../news/DataFigure';
import { StoryRow } from '../news/NewsFeed';
import { reportPath } from '../news/report-format';
import { MediaCredit } from '../news/StoryMedia';
import { useDocumentMeta } from '../news/useDocumentMeta';

function ShareButton({ title }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = window.location.href;
    try {
      if (navigator.share && window.matchMedia?.('(pointer: coarse)').matches) { await navigator.share({ title, url }); return; }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch { /* the reader cancelled, or the clipboard is unavailable: the address bar still has the link */ }
  }
  return <>
    <Button size="sm" icon={copied ? Check : Link2} onClick={share}>{copied ? 'Link copied' : 'Copy link'}</Button>
    <span className="sr-only" role="status" aria-live="polite">{copied ? 'Link copied to the clipboard.' : ''}</span>
  </>;
}

/** What the article may show: the club's own article in full, else the publisher's summary with attribution. */
function ArticleText({ data }) {
  if (data.rights === 'club') {
    const paragraphs = (data.body || data.summary || '').split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
    return <div className="grid gap-4 text-lg leading-relaxed">{paragraphs.map((part, index) => <p key={index} className="m-0">{part}</p>)}</div>;
  }
  if (data.rights === 'summary' && data.summary) {
    return <figure className="m-0 grid gap-3">
      <blockquote className="m-0 border-l-4 border-[var(--violet-soft)] pl-4 text-lg leading-relaxed">{data.summary}</blockquote>
      <figcaption className="text-sm text-muted">Summary from {data.source_name}'s own feed. The full article belongs to {data.source_name}.</figcaption>
    </figure>;
  }
  return <p className="m-0 text-base text-muted">{data.source_name}'s feed provides only the headline for this story. Read it in full on their website.</p>;
}

/**
 * One article's page, shared by /news/article/:id and /student/news/article/:id: the headline, the credited lead
 * picture with a little depth, publisher and time (IST), category, and only what the rights allow (the club's own
 * article in full, else the publisher's permitted summary, attributed), with the link to the original. Related stories
 * and the club's reports that cite it follow. Syndicated articles are not offered to search engines as the club's own.
 *
 * An interactive 3D figure appears only on the club's own articles whose editor entered a verified two-way data table
 * with its source (`figure`); its 3D code loads on demand, and it always comes with a static view, the full table and
 * the source. Collected articles carry no structured data, so they use their picture and typography.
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
  if (article.loading) {
    return <div className={shell} aria-busy="true"><Skeleton className="h-6 w-40" /><Skeleton className="h-12 w-3/4" /><Skeleton className="aspect-[16/9] w-full max-w-4xl" /><Skeleton className="h-32 max-w-3xl" /></div>;
  }
  if (article.error) {
    return <div className={shell}><ErrorState title={article.error.status === 404 ? 'Article not found' : 'The article could not be loaded'}
      error={article.error.status === 404 ? 'It may have been removed or unpublished.' : article.error} onRetry={article.error.status === 404 ? undefined : article.retry} />
      <p className="m-0"><Link to={newsPath} className="font-semibold text-link">Back to news</Link></p></div>;
  }
  const others = Array.isArray(data.also_reported_by) ? data.also_reported_by : [];
  const relatedItems = (related.data?.items || []).filter((item) => item.id !== data.id).slice(0, 4);
  const citing = reports.data?.items || [];
  const original = safeUrl(data.original_url);
  return <article className={shell}>
    <Breadcrumbs items={[{ label: 'News', to: newsPath }, ...(data.category ? [{ label: data.category_label, to: `${newsPath}?category=${encodeURIComponent(data.category)}` }] : []), { label: data.title }]} />
    <header className="grid max-w-4xl gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {data.category_label && <Badge tone="cyan">{data.category_label}</Badge>}
        {data.archived && <Badge tone="neutral">Archived</Badge>}
      </div>
      <h1 className="m-0 text-3xl leading-tight md:text-5xl">{data.title}</h1>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-sm text-subtle">
          <span className="font-semibold text-muted">{data.source_name}</span>
          {data.published_at && <> · <time dateTime={data.published_at}>{formatDateTime(data.published_at)}</time></>}
          {data.coverage > 1 ? ` · Reported by ${data.coverage} publishers` : ''}
        </p>
        <ShareButton title={data.title} />
      </div>
    </header>
    <figure className="m-0 grid max-w-4xl gap-2">
      <ArticleHero media={data.media} />
      <figcaption><MediaCredit media={data.media} /></figcaption>
    </figure>
    <div className="news-reading grid max-w-3xl gap-5 rounded-2xl border border-[var(--line)] p-5 md:p-8">
      <ArticleText data={data} />
      {data.figure && <DataFigure figure={data.figure} />}
      {data.tags?.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Tags">
        {data.tags.map((tag) => <li key={tag}><Link to={`${newsPath}?tag=${encodeURIComponent(tag)}`} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted hover:text-link">#{tag}</Link></li>)}
      </ul>}
      {original && data.rights !== 'club' && <div><OutboundLink href={data.original_url} className="ui-btn ui-btn--primary max-w-full whitespace-normal py-2.5 text-left leading-snug">Read the full article at {data.source_name}</OutboundLink></div>}
      {data.rights !== 'club' && <p className="m-0 rounded-lg bg-surface-2 p-3 text-xs text-muted">{data.attribution || `Source: ${data.source_name}`}. This page shows only what the publisher's own feed permits; the article belongs to {data.source_name} and is available on their website.</p>}
      {others.length > 0 && <section aria-label="Also reported by">
        <h2 className="m-0 mb-2 text-lg">Also reported by</h2>
        <ul className="m-0 grid list-none gap-1 p-0 text-sm">{others.map((other) => <li key={other.url}><OutboundLink href={other.url} className="text-link">{other.source_name}: {other.title}</OutboundLink></li>)}</ul>
      </section>}
      {citing.length > 0 && <section aria-label="Reports citing this article">
        <h2 className="m-0 mb-2 text-lg">In the club's reports</h2>
        <ul className="m-0 grid list-none gap-1 p-0 text-sm">{citing.map((report) => <li key={report.id}><Link to={reportPath(report.slug, portal)} className="text-link">{report.title}</Link></li>)}</ul>
      </section>}
    </div>
    {relatedItems.length > 0 && <section aria-label="Related articles" className="ui-glass grid max-w-4xl gap-4 p-4 md:p-6">
      <h2 className="m-0 text-lg">Related articles</h2>
      <ol className="news-list m-0 grid list-none p-0">{relatedItems.map((item) => <li key={item.id}><StoryRow item={item} portal={portal} /></li>)}</ol>
    </section>}
  </article>;
}
