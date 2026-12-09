import { BookOpen, FlaskConical, GraduationCap, Info, Lightbulb, ListChecks, Newspaper, PenLine, TrendingUp, Trophy } from 'lucide-react';
import { Badge } from '../../ui';
import { OutboundLink } from '../ExternalLink';
import { formatDate } from '../format';
import { EVIDENCE, METHOD_NOTE } from './report-format';

/** [1][2] links to the numbered references at the end of the report. */
function Refs({ refs, idPrefix }) {
  if (!refs?.length) return null;
  return <span className="ms-1 whitespace-nowrap text-xs align-super">
    {refs.map((ref) => <a key={ref} href={`#${idPrefix}-ref-${ref}`} className="text-link" aria-label={`Source ${ref}`}>[{ref}]</a>)}
  </span>;
}

function Blocks({ items, idPrefix }) {
  if (!items?.length) return null;
  return <ul className="m-0 grid list-disc gap-2 ps-5">
    {items.map((item, index) => <li key={index} className="text-ink">
      {item.text}{item.kind === 'statistic' ? <span className="sr-only"> (statistic from this report's articles)</span> : null}<Refs refs={item.refs} idPrefix={idPrefix} />
    </li>)}
  </ul>;
}

function Section({ icon: Icon, title, children }) {
  return <section aria-label={title} className="grid gap-3">
    <h2 className="m-0 inline-flex items-center gap-2 text-lg"><Icon size={18} aria-hidden="true" className="text-violet-ink" />{title}</h2>
    {children}
  </section>;
}

function RefList({ refs, byRef, idPrefix }) {
  const items = (refs || []).map((ref) => byRef.get(ref)).filter(Boolean);
  if (!items.length) return null;
  return <ul className="m-0 grid list-none gap-2 p-0">
    {items.map((item) => <li key={item.ref} className="text-sm">
      <a href={`#${idPrefix}-ref-${item.ref}`} className="font-medium text-ink hover:text-link">{item.title}</a>
      <span className="text-subtle"> · {item.publisher}{item.published_at ? ` · ${formatDate(item.published_at)}` : ''}</span>
    </li>)}
  </ul>;
}

/**
 * A report's content with its numbered sources. ``content`` follows the server's format 1; ``citations`` are the
 * version's references. Statements without references are statistics computed from the report's own articles.
 */
export default function ReportView({ content, citations = [], idPrefix = 'report' }) {
  const byRef = new Map(citations.map((item) => [item.ref, item]));
  const stats = content?.statistics || {};
  const method = content?.method === 'narrative' ? 'narrative' : 'digest';
  return <div className="grid gap-8">
    <p className="m-0 flex gap-2 rounded-xl bg-surface-2 p-3 text-sm text-muted"><Info size={16} aria-hidden="true" className="mt-0.5 shrink-0" />{METHOD_NOTE[method]}</p>

    <Section icon={BookOpen} title="Executive summary"><Blocks items={content?.executive_summary} idPrefix={idPrefix} /></Section>

    {content?.developments?.length > 0 && <Section icon={Newspaper} title="Important developments">
      <ol className="m-0 grid list-none gap-4 p-0">
        {content.developments.map((item, index) => {
          const source = byRef.get(item.refs?.[0]);
          return <li key={index} className="ui-glass grid gap-1.5 p-4">
            <h3 className="m-0 text-base leading-snug">{item.title}<Refs refs={item.refs} idPrefix={idPrefix} /></h3>
            {item.text ? <p className="m-0 text-sm text-muted">{item.text}</p>
              : <p className="m-0 text-xs text-subtle">Headline only: the publisher's feed permits no summary. Read the original article for the details.</p>}
            {source && <p className="m-0 text-xs text-subtle">{source.publisher}{source.published_at ? ` · ${formatDate(source.published_at)}` : ''}
              {EVIDENCE[source.evidence] ? ` · ${EVIDENCE[source.evidence].label}` : ''}</p>}
          </li>;
        })}
      </ol>
    </Section>}

    {content?.trends?.length > 0 && <Section icon={TrendingUp} title="Trends"><Blocks items={content.trends} idPrefix={idPrefix} /></Section>}

    {content?.categories?.length > 0 && <Section icon={ListChecks} title="Category highlights">
      <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
        {content.categories.map((category) => <li key={category.key} className="ui-glass grid content-start gap-2 p-4">
          <p className="m-0 flex items-center justify-between gap-2 font-semibold">{category.label}<Badge tone="cyan">{category.count} article{category.count === 1 ? '' : 's'}</Badge></p>
          <RefList refs={category.refs} byRef={byRef} idPrefix={idPrefix} />
        </li>)}
      </ul>
    </Section>}

    {content?.research_refs?.length > 0 && <Section icon={FlaskConical} title="Research and innovation">
      <p className="m-0 text-sm text-muted">Preprints have not been peer reviewed; read each paper's limitations at the source.</p>
      <RefList refs={content.research_refs} byRef={byRef} idPrefix={idPrefix} />
    </Section>}
    {content?.industry_refs?.length > 0 && <Section icon={Trophy} title="Industry and official announcements"><RefList refs={content.industry_refs} byRef={byRef} idPrefix={idPrefix} /></Section>}
    {content?.opportunity_refs?.length > 0 && <Section icon={Lightbulb} title="Events and opportunities"><RefList refs={content.opportunity_refs} byRef={byRef} idPrefix={idPrefix} /></Section>}
    {content?.education?.length > 0 && <Section icon={GraduationCap} title="Educational relevance"><Blocks items={content.education} idPrefix={idPrefix} /></Section>}
    {content?.takeaways?.length > 0 && <Section icon={ListChecks} title="Key takeaways"><Blocks items={content.takeaways} idPrefix={idPrefix} /></Section>}

    {content?.editor_note && <Section icon={PenLine} title="Editor's note">
      <p className="m-0 whitespace-pre-line rounded-xl border border-line p-4 text-sm">{content.editor_note}</p>
      <p className="m-0 text-xs text-subtle">The editor's own view, not a summary of the sources.</p>
    </Section>}

    <Section icon={BookOpen} title="Sources">
      <ol className="m-0 grid list-none gap-3 p-0">
        {citations.map((item) => <li key={item.ref} id={`${idPrefix}-ref-${item.ref}`} className="grid scroll-mt-24 gap-1 text-sm">
          <span><span className="me-2 font-mono text-subtle">[{item.ref}]</span>
            {item.url ? <OutboundLink href={item.url} className="font-medium text-ink hover:text-link">{item.title}</OutboundLink> : <span className="font-medium">{item.title}</span>}</span>
          <span className="flex flex-wrap items-center gap-2 ps-8 text-xs text-subtle">
            {item.publisher}{item.published_at ? ` · ${formatDate(item.published_at)}` : ''}{item.category ? ` · ${item.category}` : ''}
            {EVIDENCE[item.evidence] && <Badge tone={EVIDENCE[item.evidence].tone}>{EVIDENCE[item.evidence].label}</Badge>}
            {item.headline_only && <span>Headline only</span>}
          </span>
        </li>)}
      </ol>
    </Section>

    {stats.articles !== undefined && <section aria-label="Reporting statistics" className="grid gap-2 border-t border-line pt-4 text-sm text-muted">
      <h2 className="m-0 text-base text-ink">Reporting statistics</h2>
      <p className="m-0">{stats.articles_truncated ? 'At least ' : ''}{stats.articles} article{stats.articles === 1 ? '' : 's'} published in the period from {stats.publishers} publisher{stats.publishers === 1 ? '' : 's'}; {stats.cited} cited here ({stats.headline_only} headline only).</p>
      {content?.generated_at && <p className="m-0">Generated {formatDate(content.generated_at)}{content.edited_at ? `; edited ${formatDate(content.edited_at)}` : ''}. Reporting period in India time (Asia/Kolkata).</p>}
    </section>}
  </div>;
}
