import { Atom, Award, Bot, Brain, CalendarDays, Cloud, CodeXml, Cpu, Database, Glasses, Megaphone, Newspaper, Rocket, ShieldCheck, Sparkles, Trophy, Wrench } from 'lucide-react';
import { safeUrl } from '../../lib/apiV1';
import { OutboundLink } from '../ExternalLink';

// A designed cover per category: its icon and a hue that tints the site's own surface (no stock imagery).
const COVERS = {
  'ai-news': [Brain, 262], cybersecurity: [ShieldCheck, 152], 'cloud-and-devops': [Cloud, 205], 'software-development': [CodeXml, 228],
  'data-science': [Database, 188], 'robotics-and-iot': [Bot, 32], 'semiconductors-and-vlsi': [Cpu, 172], 'ar-and-vr': [Glasses, 300],
  'quantum-computing': [Atom, 280], 'technology-startups': [Rocket, 18], 'events-and-opportunities': [CalendarDays, 45], events: [CalendarDays, 45],
  hackathons: [Trophy, 40], workshops: [Wrench, 195], announcements: [Megaphone, 215], achievements: [Award, 48], 'technology-news': [Newspaper, 220],
};

const RATIOS = { lead: 'aspect-[3/2]', hero: 'aspect-[16/9]', thumb: 'aspect-[3/2]' };

export function CategoryCover({ category, label, iconSize = 56 }) {
  const [Icon, hue] = COVERS[category] || [Newspaper, 220];
  return <div className="news-cover" style={{ '--cover-hue': hue }} aria-hidden="true">
    <Icon size={iconSize} strokeWidth={1.25} className="news-cover__icon" />
    {label && iconSize >= 40 && <span className="news-cover__label">{label}</span>}
  </div>;
}

/**
 * A story's picture in a fixed-ratio box (no layout shift): the publisher's image (only where its source permits it),
 * the stored AI-generated illustration, or the category's designed cover. Offscreen pictures load lazily; the lead
 * loads first. `media` comes from the API (`kind`, `src`, `alt`, `credit`, `credit_url`, `category`, `label`).
 */
export function StoryMedia({ media, variant = 'thumb', eager = false, className = '', sizes }) {
  const ratio = RATIOS[variant] || RATIOS.thumb;
  const kind = media?.kind;
  const showsImage = (kind === 'publisher' || kind === 'illustration') && media.src;
  return <div className={`news-media ${ratio} ${className}`}>
    {showsImage
      ? <img src={media.src} alt={media.alt || ''} loading={eager ? 'eager' : 'lazy'} decoding="async" fetchPriority={eager ? 'high' : undefined}
        width={variant === 'thumb' ? 480 : 1536} height={variant === 'hero' ? 864 : variant === 'thumb' ? 320 : 1024} sizes={sizes} />
      : <CategoryCover category={media?.category} label={media?.label} iconSize={variant === 'thumb' ? 28 : 64} />}
    {kind === 'illustration' && variant !== 'thumb' && <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-[var(--scrim)] px-2.5 py-1 text-[0.7rem] font-semibold text-white">
      <Sparkles size={12} aria-hidden="true" />AI-generated illustration
    </span>}
  </div>;
}

/** The picture's credit line: the publisher with a link to the original, or the AI-generated label. */
export function MediaCredit({ media, className = '' }) {
  if (media?.kind === 'publisher') {
    return <p className={`m-0 text-xs text-subtle ${className}`}>
      {safeUrl(media.credit_url) ? <OutboundLink href={media.credit_url} className="underline-offset-2 hover:underline" icon={false}>{media.credit}</OutboundLink> : media.credit}
    </p>;
  }
  if (media?.kind === 'illustration') {
    return <p className={`m-0 inline-flex items-center gap-1 text-xs text-subtle ${className}`}><Sparkles size={12} aria-hidden="true" />AI-generated illustration, not a photograph of the events described.</p>;
  }
  return null;
}
