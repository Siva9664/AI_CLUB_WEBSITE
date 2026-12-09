import { Link } from 'react-router-dom';
import { BarChart3, Bot, Brain, CalendarDays, Code2, Cpu, Database, Eye, FlaskConical, GitBranch, Globe2, Image as ImageIcon, MapPin, MessageSquareText, Network, PlayCircle, ShieldCheck, Sparkles, Trophy, Users } from 'lucide-react';
import { safeUrl } from '../lib/apiV1';
import { Avatar, Badge, Card } from '../ui';
import { useCountUp } from '../ui/useCountUp';
import { OutboundLink } from './ExternalLink';
import { formatDate, formatDateTime, MODE_LABEL } from './format';

const DOMAIN_ICONS = {
  brain: Brain, ml: Brain, 'machine-learning': Brain, cpu: Cpu, hardware: Cpu, eye: Eye, vision: Eye, 'computer-vision': Eye,
  nlp: MessageSquareText, language: MessageSquareText, message: MessageSquareText, bot: Bot, robotics: Bot, network: Network,
  data: Database, database: Database, chart: BarChart3, analytics: BarChart3, code: Code2, security: ShieldCheck, shield: ShieldCheck,
  research: FlaskConical, flask: FlaskConical, globe: Globe2, sparkles: Sparkles,
};

export function DomainCard({ domain }) {
  const Icon = DOMAIN_ICONS[String(domain.icon || '').toLowerCase()] || Sparkles;
  return <Card as="article" interactive className="grid content-start gap-3 p-6">
    <span className="grid h-11 w-11 place-items-center rounded-xl bg-surface-2 text-link shadow-[var(--shadow-raised)]" aria-hidden="true"><Icon size={20} /></span>
    <h3 className="m-0 text-lg">{domain.title}</h3>
    {domain.summary && <p className="m-0 text-sm text-muted">{domain.summary}</p>}
  </Card>;
}

function CoverImage({ src, alt = '', ratio = 'aspect-[16/10]' }) {
  const url = safeUrl(src);
  if (!url) return null;
  return <div className={`${ratio} overflow-hidden rounded-t-[var(--radius-panel)] bg-surface-2`}>
    <img src={url} alt={alt} width="640" height="400" loading="lazy" decoding="async" className="h-full w-full object-cover" />
  </div>;
}

export function ProjectCard({ project }) {
  return <Card as="article" interactive className="flex flex-col overflow-hidden">
    <CoverImage src={project.image_url} />
    <div className="grid flex-1 content-start gap-3 p-6">
      <div className="flex flex-wrap gap-2">{project.status && <Badge tone="cyan">{String(project.status).replaceAll('_', ' ')}</Badge>}{(project.tags || []).slice(0, 4).map((tag) => <Badge key={tag}>{tag}</Badge>)}</div>
      <h3 className="m-0 text-lg">{project.title}</h3>
      {project.summary && <p className="m-0 text-sm text-muted">{project.summary}</p>}
      {(project.repo_url || project.demo_url) && <div className="mt-auto flex flex-wrap gap-4 pt-2 text-sm font-semibold text-link">
        <OutboundLink href={project.repo_url}><GitBranch size={14} aria-hidden="true" />Source<span className="sr-only"> for {project.title}</span></OutboundLink>
        <OutboundLink href={project.demo_url}><PlayCircle size={14} aria-hidden="true" />Demo<span className="sr-only"> of {project.title}</span></OutboundLink>
      </div>}
    </div>
  </Card>;
}

export function EventCard({ event }) {
  const start = event.starts_at ? new Date(event.starts_at) : null;
  const valid = start && !Number.isNaN(start.getTime());
  return <Card as="article" interactive className="flex flex-col overflow-hidden">
    <CoverImage src={event.image_url} />
    <div className="grid flex-1 content-start gap-3 p-6">
      <div className="flex flex-wrap items-center gap-2">
        {valid && <Badge tone="cyan" icon={CalendarDays}><time dateTime={event.starts_at}>{formatDateTime(event.starts_at)}</time></Badge>}
        {MODE_LABEL[event.mode] && <Badge>{MODE_LABEL[event.mode]}</Badge>}
      </div>
      <h3 className="m-0 text-lg">{event.title}</h3>
      {event.summary && <p className="m-0 text-sm text-muted">{event.summary}</p>}
      {event.venue && <p className="m-0 inline-flex items-center gap-1.5 text-sm text-subtle"><MapPin size={14} aria-hidden="true" />{event.venue}</p>}
      <div className="mt-auto flex flex-wrap gap-4 pt-2 text-sm font-semibold text-link">
        <OutboundLink href={event.registration_url}>Register<span className="sr-only"> for {event.title}</span></OutboundLink>
        {event.album_slug && <Link to={`/gallery?album=${encodeURIComponent(event.album_slug)}`} className="inline-flex items-center gap-1.5"><ImageIcon size={14} aria-hidden="true" />Photos<span className="sr-only"> from {event.title}</span></Link>}
      </div>
    </div>
  </Card>;
}

export function AchievementCard({ achievement }) {
  return <Card as="article" interactive className="flex flex-col overflow-hidden">
    <CoverImage src={achievement.image_url} />
    <div className="grid flex-1 content-start gap-3 p-6">
      <div className="flex flex-wrap gap-2">{achievement.position && <Badge tone="violet" icon={Trophy}>{achievement.position}</Badge>}{achievement.event_date && <Badge><time dateTime={achievement.event_date}>{formatDate(achievement.event_date)}</time></Badge>}</div>
      <h3 className="m-0 text-lg">{achievement.title}</h3>
      {achievement.event_name && <p className="m-0 text-sm font-medium text-ink">{achievement.event_name}</p>}
      {achievement.summary && <p className="m-0 text-sm text-muted">{achievement.summary}</p>}
      {achievement.students?.length > 0 && <div className="mt-auto pt-2">
        <p className="m-0 mb-1.5 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-subtle"><Users size={13} aria-hidden="true" />Team</p>
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">{achievement.students.map((student, index) => <li key={`${student.name}-${index}`}><Badge>{student.name}{student.role ? ` · ${student.role}` : ''}</Badge></li>)}</ul>
      </div>}
    </div>
  </Card>;
}

export function PersonCard({ person }) {
  const links = (person.links || []).filter((link) => safeUrl(link.url));
  return <Card as="article" className="grid content-start justify-items-start gap-3 p-6">
    <Avatar name={person.name} src={safeUrl(person.photo_url)} size={72} />
    <div>
      <h3 className="m-0 text-lg">{person.name}</h3>
      {person.role_title && <p className="m-0 text-sm font-semibold text-link">{person.role_title}</p>}
      {person.department && <p className="m-0 text-sm text-subtle">{person.department}</p>}
    </div>
    {person.bio && <p className="m-0 line-clamp-4 text-sm text-muted">{person.bio}</p>}
    {links.length > 0 && <div className="flex flex-wrap gap-3 text-sm font-semibold text-link">{links.map((link) => <OutboundLink key={link.url} href={link.url}>{link.platform}<span className="sr-only"> profile of {person.name}</span></OutboundLink>)}</div>}
  </Card>;
}

/** News article card. ``onPreview`` adds a "Preview" button; ``onTag`` turns tags into filter buttons. */
export function NewsCard({ item, compact = false, onPreview, onTag, detailPath }) {
  const tags = Array.isArray(item.tags) ? item.tags.slice(0, compact ? 0 : 3) : [];
  return <Card as="article" interactive className="grid content-start gap-3 overflow-hidden p-5">
    {!compact && item.image && <img src={item.image} alt="" loading="lazy" decoding="async" width="640" height="360"
      className="-mx-5 -mt-5 mb-1 aspect-[16/9] w-[calc(100%+2.5rem)] max-w-none object-cover" />}
    <div className="flex flex-wrap items-center gap-2">
      {item.category_label && <Badge tone="cyan">{item.category_label}</Badge>}
      {item.archived && <Badge tone="neutral">Archived</Badge>}
      {item.published_at && <span className="text-xs text-subtle"><time dateTime={item.published_at}>{formatDate(item.published_at)}</time></span>}
    </div>
    <h3 className="m-0 text-base leading-snug md:text-lg">
      <OutboundLink href={item.original_url} className="hover:text-link" icon={false}>{item.title}</OutboundLink>
      {!safeUrl(item.original_url) && item.title}
    </h3>
    {!compact && item.summary && <p className="m-0 line-clamp-3 text-sm text-muted">{item.summary}</p>}
    {tags.length > 0 && <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="Tags">
      {tags.map((tag) => <li key={tag}>{onTag
        ? <button type="button" className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted hover:text-link focus-visible:text-link" onClick={() => onTag(tag)} aria-label={`Show articles tagged ${tag}`}>#{tag}</button>
        : <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted">#{tag}</span>}</li>)}
    </ul>}
    <p className="m-0 text-xs text-subtle">
      Source: {safeUrl(item.source_url) ? <OutboundLink href={item.source_url} className="font-semibold text-muted underline-offset-2 hover:underline" icon={false}>{item.source_name}</OutboundLink> : <span className="font-semibold text-muted">{item.source_name}</span>}
      {item.attribution && item.attribution !== item.source_name ? ` · ${item.attribution}` : ''}
      {item.coverage > 1 ? ` · Reported by ${item.coverage} publishers` : ''}
    </p>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {onPreview && <button type="button" className="text-sm font-semibold text-link underline-offset-2 hover:underline" onClick={() => onPreview(item)}>Preview<span className="sr-only">: {item.title}</span></button>}
      {detailPath && <Link to={detailPath} className="text-sm font-semibold text-link underline-offset-2 hover:underline">Details<span className="sr-only">: {item.title}</span></Link>}
      {safeUrl(item.original_url) && <OutboundLink href={item.original_url} className="text-sm font-semibold text-link">Read original<span className="sr-only">: {item.title}</span></OutboundLink>}
    </div>
  </Card>;
}

export function StatTile({ stat }) {
  // Counts up when it scrolls into view; screen readers and reduced motion get the final value directly.
  const [ref, shown] = useCountUp(stat.value);
  const format = (value) => new Intl.NumberFormat('en-IN').format(value);
  return <div ref={ref} className="ui-stat">
    <span className="ui-stat__value text-4xl font-bold tracking-tight text-ink md:text-5xl">
      <span aria-hidden="true">{format(shown)}</span><span className="sr-only">{format(stat.value)}</span>
    </span>
    <span className="text-sm font-semibold text-muted">{stat.label}</span>
    {stat.source && <span className="text-xs text-subtle">Source: {stat.source}</span>}
  </div>;
}

