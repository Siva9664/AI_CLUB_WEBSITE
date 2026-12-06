import { Link } from 'react-router-dom';
import { Bell, CalendarClock, ClipboardList, Compass, History, MessagesSquare, PenLine, Trophy, UserRound } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Avatar, Badge, Button, Card, ErrorState, Skeleton } from '../../ui';
import { notificationLink } from '../../lib/notification-link';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { hasEligibleAssessment, upcomingDeadlines } from './assessment-state';
import { AssessmentCard } from './StudentAssessmentsPage';
import { useStudentAssessmentsV1 } from './useStudentAssessmentsV1';

function Panel({ title, icon: Icon, action, children, className }) {
  const id = `panel-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return <Card as="section" aria-labelledby={id} className={`grid min-w-0 content-start gap-4 p-5 ${className || ''}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="m-0 inline-flex items-center gap-2 text-lg"><Icon size={18} className="text-link" aria-hidden="true" />{title}</h2>
      {action}
    </div>
    {children}
  </Card>;
}

function Deadlines({ items }) {
  const list = upcomingDeadlines(items).slice(0, 5);
  if (!list.length) return <p className="m-0 text-sm text-muted">No upcoming deadlines.</p>;
  return <ol className="m-0 grid list-none gap-2 p-0">
    {list.map((item) => <li key={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 p-3">
      <Link to={`/student/assessments/${encodeURIComponent(item.id)}`} className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere] hover:text-link">{item.title}</Link>
      <span className="text-xs text-muted">Closes <time dateTime={item.closes_at}>{formatDateTime(item.closes_at)}</time></span>
    </li>)}
  </ol>;
}

function StatTile({ label, value, icon: Icon, to, tone = 'cyan' }) {
  return <li className="min-w-0">
    <Link to={to} className="ui-card ui-card--interactive stat-tile">
      <span className={`stat-tile__icon stat-tile__icon--${tone}`} aria-hidden="true"><Icon size={20} /></span>
      <span className="min-w-0"><span className="block text-sm text-muted">{label}</span><strong className="block font-display text-3xl leading-tight text-ink">{value}</strong></span>
    </Link>
  </li>;
}

const NEXT_STEPS = [
  { to: '/student/history', icon: History, label: 'Attempt history', description: 'Past attempts and released results' },
  { to: '/student/community', icon: MessagesSquare, label: 'Community', description: 'Ask questions and share projects' },
  { to: '/student/achievements', icon: Trophy, label: 'Achievements', description: 'Your verified achievements' },
  { to: '/student/profile', icon: PenLine, label: 'Profile', description: 'Bio, skills, links and photo' },
];

/** Student landing page: GET /api/v1/student/dashboard plus the assessment list, laid out as a full grid. */
export default function StudentDashboardPage() {
  const { data, error, loading, retry } = useResource('/student/dashboard');
  const assessments = useStudentAssessmentsV1();
  const showAssessments = hasEligibleAssessment(assessments.items);
  const current = assessments.items.filter((item) => item.active_attempt_id || item.availability === 'open' || item.availability === 'upcoming');
  const profile = data?.profile;
  const firstName = profile?.name?.split(/\s+/)[0];
  const completion = profile?.completion_percent ?? 0;

  return <PortalShell section="Dashboard">
    <PortalHeading eyebrow="Student portal" title={firstName ? `Welcome back, ${firstName}` : 'Welcome back'} description="Your assessments, notifications and community activity in one place." />
    {loading && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-24" />)}<Skeleton className="h-56 md:col-span-2 xl:col-span-4" /></div>}
    {error && <ErrorState title="Your dashboard could not be loaded" error={error} onRetry={retry} />}
    {data && <div className="grid min-w-0 gap-5">
      <section aria-labelledby="summary-heading">
        <h2 id="summary-heading" className="sr-only">Summary</h2>
        <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-4">
          <StatTile label="Unread notifications" value={data.notifications?.unread ?? 0} icon={Bell} to="/student/notifications" tone={data.notifications?.unread ? 'warning' : 'success'} />
          <StatTile label="Current assessments" value={current.length} icon={ClipboardList} to="/student/assessments" />
          <StatTile label="Your posts" value={data.community?.my_posts ?? 0} icon={MessagesSquare} to="/student/community" tone="violet" />
          <StatTile label="Profile complete" value={`${completion}%`} icon={UserRound} to="/student/profile" tone={completion < 100 ? 'warning' : 'success'} />
        </ul>
      </section>

      <div className="grid min-w-0 items-stretch gap-5 lg:grid-cols-3">
        {showAssessments ? <>
          <Panel title="Assessments" icon={ClipboardList} className="h-full lg:col-span-2" action={<Button size="sm" variant="ghost" to="/student/assessments">All assessments</Button>}>
            <div className="grid min-w-0 gap-4 md:grid-cols-2">{current.slice(0, 2).map((item) => <AssessmentCard key={item.id} item={item} />)}</div>
          </Panel>
          <Panel title="Upcoming deadlines" icon={CalendarClock} className="h-full"><Deadlines items={assessments.items} /></Panel>
        </> : <>
          <Panel title="Next steps" icon={Compass} className="h-full lg:col-span-2">
            <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
              {NEXT_STEPS.map(({ to, icon: Icon, label, description }) => <li key={to} className="min-w-0">
                <Link to={to} className="ui-btn quick-action"><Icon size={18} aria-hidden="true" className="flex-none text-link" />
                  <span className="min-w-0 text-left"><span className="block truncate">{label}</span><span className="block truncate text-xs font-normal text-muted">{description}</span></span></Link>
              </li>)}
            </ul>
          </Panel>
          <Panel title="Assessments" icon={ClipboardList} className="h-full">
            {assessments.loading ? <p className="m-0 text-sm text-muted">Checking for assessments…</p>
              : <p className="m-0 text-sm text-muted"><strong className="block text-base text-ink">No assessments right now</strong>Assessments assigned to you appear here when they are published.</p>}
          </Panel>
        </>}

        <Panel title="Notifications" icon={Bell} className="h-full" action={<Button size="sm" variant="ghost" to="/student/notifications">View all</Button>}>
          <p className="m-0 text-sm text-muted">{data.notifications?.unread ? `${data.notifications.unread} unread` : 'You are all caught up.'}</p>
          {data.notifications?.recent?.length > 0 ? <ul className="m-0 grid list-none gap-2 p-0">
            {data.notifications.recent.slice(0, 4).map((item) => {
              const link = notificationLink(item.link);
              const text = <><span className="block truncate font-medium">{item.title}</span><span className="block text-xs text-subtle">{formatDateTime(item.created_at)}</span></>;
              return <li key={item.id} className="min-w-0 rounded-xl bg-surface-2 p-3 text-sm">{link ? <Link to={link} className="block text-ink hover:text-link">{text}</Link> : text}</li>;
            })}
          </ul> : null}
        </Panel>

        <Panel title="Community" icon={MessagesSquare} className="h-full" action={<Button size="sm" variant="ghost" to="/student/community">Open</Button>}>
          <p className="m-0 text-sm text-muted">{data.community?.my_comments ?? 0} of your comments · {data.community?.my_posts ?? 0} posts</p>
          {data.community?.recent_posts?.length > 0 ? <ul className="m-0 grid list-none gap-2 p-0">
            {data.community.recent_posts.map((post) => <li key={post.id} className="min-w-0 text-sm">
              <Link to={`/student/community/posts/${encodeURIComponent(post.id)}`} className="block truncate font-medium text-ink hover:text-link">{post.title}</Link>
              <span className="text-xs text-subtle">{post.tag ? `${post.tag} · ` : ''}{formatDateTime(post.created_at)}</span>
            </li>)}
          </ul> : <p className="m-0 text-sm text-muted">No community posts yet.</p>}
        </Panel>

        <Panel title="Profile" icon={UserRound} className="h-full" action={<Button size="sm" variant="ghost" to="/student/profile" icon={PenLine}>Edit</Button>}>
          <div className="flex min-w-0 items-center gap-4">
            <Avatar name={profile?.name} src={profile?.avatar_url} size={56} />
            <div className="min-w-0">
              <p className="m-0 truncate font-semibold">{profile?.name}</p>
              <p className="m-0 truncate text-sm text-muted">{[profile?.member_id, profile?.department].filter(Boolean).join(' · ')}</p>
            </div>
          </div>
          <div>
            <div className="mb-1 flex justify-between text-xs text-muted"><span id="completion-label">Profile completion</span><span>{completion}%</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-labelledby="completion-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={completion}>
              <div className="h-full rounded-full bg-[image:var(--accent-grad)]" style={{ width: `${completion}%` }} />
            </div>
          </div>
          {completion < 100 && <p className="m-0 text-sm text-muted"><Badge tone="violet">Tip</Badge> Add a bio, skills, links and a photo.</p>}
        </Panel>
      </div>
    </div>}
  </PortalShell>;
}
