import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowRight, Compass, Eye, Images, MapPin, Newspaper } from 'lucide-react';
import { CLUB_NAME, INSTITUTION, LOCATION } from '../../config/brand';
import { useResource } from '../../lib/useResource';
import { Button, EmptyState, ErrorState, GlassPanel, Skeleton, Tabs } from '../../ui';
import { AchievementCard, DomainCard, EventCard, NewsCard, PersonCard, ProjectCard, StatTile } from '../cards';
import { GalleryTile } from '../GalleryTile';
import { EmblemProvider } from '../../three/EmblemLayer';
import { HeroScene } from '../../three/HeroScene';
import { Lightbox } from '../Lightbox';
import { Section } from '../Section';
import { useSite } from '../site-context';

const list = (value) => (Array.isArray(value) ? value : []);
const grid = 'grid gap-5 sm:grid-cols-2 lg:grid-cols-3';

function Hero({ site, loading }) {
  // Below 1024 px the 3D visual is a band under the text, never behind it, so the text stays readable.
  return <section aria-labelledby="hero-title" className="hero relative isolate overflow-hidden">
    <div className="site-container grid items-center pt-14 pb-4 md:pt-20 lg:min-h-[min(86svh,54rem)] lg:py-24">
      <div className="hero-copy max-w-[40rem]">
        <p className="eyebrow m-0 mb-5">{INSTITUTION}</p>
        <h1 id="hero-title" className="m-0 text-5xl font-bold leading-[1.02] tracking-[-0.035em] sm:text-6xl lg:text-7xl">
          <span className="text-gradient">SIET</span> AI Club
        </h1>
        <div className="mt-6 min-h-[3.5rem] max-w-xl text-lg text-muted md:text-xl">
          {loading ? <div className="grid gap-2" aria-hidden="true"><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-3/4" /></div>
            : site?.tagline ? <p className="m-0">{site.tagline}</p> : null}
        </div>
        <p className="mt-4 mb-0 inline-flex items-center gap-2 text-sm text-subtle"><MapPin size={15} aria-hidden="true" />{LOCATION}</p>
        <div className="mt-9 flex flex-wrap gap-3">
          <Button to="/gallery" variant="primary" size="lg" iconRight={ArrowRight}>Explore the gallery</Button>
          <Button to="/contact" size="lg">Contact us</Button>
        </div>
      </div>
    </div>
    <HeroScene className="hero-visual hero-visual--placed" />
  </section>;
}

function useHashTarget() {
  const { hash } = useLocation();
  return hash ? hash.slice(1) : '';
}

/** Scrolls to the hash target after content has rendered (retired-route redirects land on anchors). */
function useScrollToHash(ready) {
  const { hash, key } = useLocation();
  useEffect(() => {
    if (!ready || !hash) return;
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (target) {
      target.scrollIntoView({ block: 'start' });
      target.querySelector('h2')?.setAttribute('tabindex', '-1');
      target.querySelector('h2')?.focus({ preventScroll: true });
    }
  }, [ready, hash, key]);
}

function Maybe({ id, show, empty, emptyTitle, emptyText, children, ...section }) {
  const target = useHashTarget();
  if (!show) return null;
  if (empty) {
    if (target !== id) return null;
    return <Section id={id} {...section}><EmptyState title={emptyTitle}>{emptyText}</EmptyState></Section>;
  }
  return <Section id={id} {...section}>{children}</Section>;
}

function EventsSection({ events, show }) {
  const upcoming = list(events?.upcoming);
  const past = list(events?.past);
  const [tab, setTab] = useState(upcoming.length ? 'upcoming' : 'past');
  const active = tab === 'upcoming' ? upcoming : past;
  return <Maybe id="events" show={show} empty={!upcoming.length && !past.length} eyebrow="Events" title="Workshops, talks and sessions" emptyTitle="No events published yet" emptyText="Upcoming and past club events will appear here once they are published."
    actions={<Tabs label="Event timeline" idPrefix="events" value={tab} onChange={setTab} items={[{ value: 'upcoming', label: `Upcoming (${upcoming.length})` }, { value: 'past', label: `Past (${past.length})` }]} />}>
    <div role="tabpanel" id={`events-panel-${tab}`} aria-labelledby={`events-tab-${tab}`}>
      {active.length ? <div className={grid}>{active.map((event) => <EventCard key={event.id} event={event} />)}</div>
        : <EmptyState title={tab === 'upcoming' ? 'No upcoming events announced' : 'No past events published'}>{tab === 'upcoming' ? 'New events will be listed here as soon as they are announced.' : 'Past events will be listed here once they are published.'}</EmptyState>}
    </div>
  </Maybe>;
}

export default function HomePage() {
  const { data: home, loading, error, retry } = useResource('/public/home');
  const { site: siteOnly } = useSite();
  const site = home?.site || siteOnly;
  const enabled = (key) => site?.sections?.[key] !== false;
  const [lightbox, setLightbox] = useState(null);
  const target = useHashTarget();
  useScrollToHash(!loading);

  useEffect(() => { document.title = `${CLUB_NAME} — ${INSTITUTION}`; }, []);

  const domains = list(home?.research_domains);
  const projects = list(home?.projects);
  const achievements = list(home?.achievements);
  const team = list(home?.team);
  const mentors = list(home?.mentors);
  const gallery = list(home?.gallery_highlights);
  const news = list(home?.news_highlights);
  const stats = list(home?.stats).filter((stat) => typeof stat.value === 'number');
  const objectives = list(site?.objectives).filter(Boolean);

  return <EmblemProvider>
    <Hero site={site} loading={loading && !site} />

    {loading && <div className="site-container grid gap-5 py-10 sm:grid-cols-3" aria-busy="true" aria-label="Loading club information">{[0, 1, 2].map((key) => <Skeleton key={key} className="h-40" />)}</div>}
    {error && !loading && <div className="site-container py-10"><ErrorState headingLevel={2} title="Club information could not be loaded" error={error.status === 404 ? 'The club information service is not available yet.' : error} onRetry={retry} /></div>}

    {!loading && !error && <>
      <Maybe id="about" show={enabled('about')} empty={!site?.introduction} eyebrow="About" title="About the club" emptyTitle="Club introduction coming soon" emptyText="The club introduction has not been published yet.">
        <GlassPanel className="p-6 md:p-10"><p className="m-0 max-w-3xl whitespace-pre-line text-lg leading-relaxed text-ink md:text-xl">{site?.introduction}</p></GlassPanel>
      </Maybe>

      {(enabled('vision') || enabled('mission')) && (site?.vision || site?.mission || ['vision', 'mission'].includes(target)) && <section className="py-6 md:py-10" aria-label="Vision and mission">
        <div className="site-container grid gap-5 md:grid-cols-2">
          {enabled('vision') && <GlassPanel as="article" id="vision" className="scroll-mt-24 p-6 md:p-8" aria-labelledby="vision-title">
            <span className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-surface-2 text-link" aria-hidden="true"><Eye size={20} /></span>
            <h2 id="vision-title" className="m-0 text-2xl">Vision</h2>
            <p className="mb-0 mt-3 whitespace-pre-line text-muted">{site?.vision || 'The club vision has not been published yet.'}</p>
          </GlassPanel>}
          {enabled('mission') && <GlassPanel as="article" id="mission" className="scroll-mt-24 p-6 md:p-8" aria-labelledby="mission-title">
            <span className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-surface-2 text-violet-ink" aria-hidden="true"><Compass size={20} /></span>
            <h2 id="mission-title" className="m-0 text-2xl">Mission</h2>
            <p className="mb-0 mt-3 whitespace-pre-line text-muted">{site?.mission || 'The club mission has not been published yet.'}</p>
          </GlassPanel>}
        </div>
      </section>}

      <Maybe id="objectives" show={enabled('objectives')} empty={!objectives.length} eyebrow="Objectives" title="What the club works towards">
        <ol className="m-0 grid list-none gap-4 p-0 md:grid-cols-2">
          {objectives.map((objective, index) => <li key={objective} className="ui-card flex gap-4 p-5">
            <span className="grid h-9 w-9 flex-none place-items-center rounded-lg bg-surface-2 font-display text-sm font-bold text-link" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            <span className="self-center text-ink">{objective}</span>
          </li>)}
        </ol>
      </Maybe>

      <Maybe id="stats" show={enabled('stats')} empty={!stats.length} eyebrow="By the numbers" title="Club statistics" description="Figures are computed from published records." emptyTitle="No statistics yet" emptyText="Statistics appear once there are published records to count.">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{stats.map((stat) => <StatTile key={stat.key} stat={stat} />)}</div>
      </Maybe>

      <Maybe id="domains" show={enabled('domains') && enabled('research_domains')} empty={!domains.length} eyebrow="Research domains" title="Areas we explore" emptyTitle="Research domains coming soon" emptyText="The club's research domains have not been published yet.">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{domains.map((domain) => <DomainCard key={domain.id} domain={domain} />)}</div>
      </Maybe>

      <Maybe id="projects" show={enabled('projects')} empty={!projects.length} eyebrow="Projects" title="Built by members" emptyTitle="No projects published yet" emptyText="Club projects will be showcased here once they are published.">
        <div className={grid}>{projects.map((project) => <ProjectCard key={project.id} project={project} />)}</div>
      </Maybe>

      <EventsSection events={home?.events} show={enabled('events')} />

      <Maybe id="achievements" show={enabled('achievements')} empty={!achievements.length} eyebrow="Achievements" title="Recognition and results" emptyTitle="No achievements published yet" emptyText="Verified achievements will appear here once they are published.">
        <div className={grid}>{achievements.map((item) => <AchievementCard key={item.id} achievement={item} />)}</div>
      </Maybe>

      <Maybe id="team" show={enabled('team')} empty={!team.length} eyebrow="Team" title="Student team" emptyTitle="Team details coming soon" emptyText="The current student team has not been published yet.">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{team.map((person) => <PersonCard key={person.id} person={person} />)}</div>
      </Maybe>

      <Maybe id="mentors" show={enabled('mentors')} empty={!mentors.length} eyebrow="Faculty mentors" title="Guided by faculty" emptyTitle="Mentor details coming soon" emptyText="Faculty mentor details have not been published yet.">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{mentors.map((person) => <PersonCard key={person.id} person={person} />)}</div>
      </Maybe>

      <Maybe id="gallery-highlights" show={enabled('gallery')} empty={!gallery.length} eyebrow="Gallery" title="Moments from the club" actions={<Button to="/gallery" variant="outline" icon={Images}>Open gallery</Button>}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">{gallery.slice(0, 8).map((item, index) => <GalleryTile key={item.id} item={item} onOpen={() => setLightbox(index)} />)}</div>
      </Maybe>

      <Maybe id="news-highlights" show={enabled('news')} empty={!news.length} eyebrow="News" title="AI news highlights" actions={<Button to="/news" variant="outline" icon={Newspaper}>All news</Button>}>
        <div className={grid}>{news.slice(0, 6).map((item) => <NewsCard key={item.id} item={item} compact />)}</div>
      </Maybe>

      <section className="py-14 md:py-20" aria-labelledby="cta-title">
        <div className="site-container">
          <GlassPanel className="flex flex-col items-start justify-between gap-6 p-8 md:flex-row md:items-center md:p-12">
            <div className="max-w-xl">
              <h2 id="cta-title" className="m-0 text-2xl md:text-3xl">Questions about the club?</h2>
              <p className="mb-0 mt-2 text-muted">Send an enquiry and the club team will get back to you.</p>
            </div>
            <Button to="/contact" variant="primary" size="lg" iconRight={ArrowRight}>Contact us</Button>
          </GlassPanel>
        </div>
      </section>
    </>}

    <Lightbox items={gallery.slice(0, 8)} index={lightbox} onClose={() => setLightbox(null)} onIndex={setLightbox} />
  </EmblemProvider>;
}
