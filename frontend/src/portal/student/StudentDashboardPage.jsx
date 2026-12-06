import { Link } from 'react-router-dom';
import { Bell, CalendarClock, ClipboardList, MessagesSquare, PenLine, UserRound } from 'lucide-react';
import { useResource } from '../../lib/useResource';
import { formatDateTime } from '../../site/format';
import { Avatar, Badge, Button, Card, EmptyState, ErrorState, Skeleton } from '../../ui';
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

/** Student landing page: GET /api/v1/student/dashboard plus the assessment list. */
export default function StudentDashboardPage() {
  const { data, error, loading, retry } = useResource('/student/dashboard');
  const assessments = useStudentAssessmentsV1();
  const showAssessments = hasEligibleAssessment(assessments.items);
  const current = assessments.items.filter((item) => item.active_attempt_id || item.availability === 'open' || item.availability === 'upcoming');
  const profile = data?.profile;
  const firstName = profile?.name?.split(/\s+/)[0];

  return <PortalShell section="Dashboard">
    <PortalHeading eyebrow="Student portal" title={firstName ? `Welcome back, ${firstName}` : 'Welcome back'} description="Your assessments, notifications and community activity in one place." />
    {loading && <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-40" /><Skeleton className="h-40" /><Skeleton className="h-56 md:col-span-2" /></div>}
    {error && <ErrorState title="Your dashboard could not be loaded" error={error} onRetry={retry} />}
    {data && <div className="grid min-w-0 gap-5 lg:grid-cols-3">
      <Panel title="Profile" icon={UserRound} action={<Button size="sm" variant="ghost" to="/student/profile" icon={PenLine}>Edit</Button>}>
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={profile?.name} src={profile?.avatar_url} size={56} />
          <div className="min-w-0">
            <p className="m-0 truncate font-semibold">{profile?.name}</p>
            <p className="m-0 truncate text-sm text-muted">{[profile?.member_id, profile?.department].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs text-muted"><span id="completion-label">Profile completion</span><span>{profile?.completion_percent ?? 0}%</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-labelledby="completion-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={profile?.completion_percent ?? 0}>
            <div className="h-full rounded-full bg-[image:var(--accent-grad)]" style={{ width: `${profile?.completion_percent ?? 0}%` }} />
          </div>
        </div>
      </Panel>

      <Panel title="Notifications" icon={Bell} action={<Button size="sm" variant="ghost" to="/student/notifications">View all</Button>}>
        <p className="m-0 text-sm text-muted">{data.notifications?.unread ? `${data.notifications.unread} unread` : 'You are all caught up.'}</p>
        {data.notifications?.recent?.length > 0 ? <ul className="m-0 grid list-none gap-2 p-0">
          {data.notifications.recent.slice(0, 4).map((item) => {
            const link = notificationLink(item.link);
            const text = <><span className="block truncate font-medium">{item.title}</span><span className="block text-xs text-subtle">{formatDateTime(item.created_at)}</span></>;
            return <li key={item.id} className="min-w-0 rounded-xl bg-surface-2 p-3 text-sm">{link ? <Link to={link} className="block text-ink hover:text-link">{text}</Link> : text}</li>;
          })}
        </ul> : null}
      </Panel>

      <Panel title="Community" icon={MessagesSquare} action={<Button size="sm" variant="ghost" to="/student/community">Open</Button>}>
        <dl className="m-0 grid grid-cols-2 gap-3 text-center">
          <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-subtle">Your posts</dt><dd className="m-0 text-xl font-bold">{data.community?.my_posts ?? 0}</dd></div>
          <div className="rounded-xl bg-surface-2 p-3"><dt className="text-xs text-subtle">Your comments</dt><dd className="m-0 text-xl font-bold">{data.community?.my_comments ?? 0}</dd></div>
        </dl>
        {data.community?.recent_posts?.length > 0 ? <ul className="m-0 grid list-none gap-2 p-0">
          {data.community.recent_posts.map((post) => <li key={post.id} className="min-w-0 text-sm">
            <Link to={`/student/community/posts/${encodeURIComponent(post.id)}`} className="block truncate font-medium text-ink hover:text-link">{post.title}</Link>
            <span className="text-xs text-subtle">{post.tag ? `${post.tag} · ` : ''}{formatDateTime(post.created_at)}</span>
          </li>)}
        </ul> : <p className="m-0 text-sm text-muted">No community posts yet.</p>}
      </Panel>

      {showAssessments && <Panel title="Assessments" icon={ClipboardList} className="lg:col-span-2" action={<Button size="sm" variant="ghost" to="/student/assessments">All assessments</Button>}>
        <div className="grid min-w-0 gap-4 md:grid-cols-2">{current.slice(0, 2).map((item) => <AssessmentCard key={item.id} item={item} />)}</div>
      </Panel>}
      {showAssessments && <Panel title="Upcoming deadlines" icon={CalendarClock}><Deadlines items={assessments.items} /></Panel>}
      {!showAssessments && !assessments.loading && <Card className="p-5 lg:col-span-3">
        <EmptyState icon={ClipboardList} title="No assessments right now" headingLevel={2} action={<Button size="sm" to="/student/history">Attempt history</Button>}>Assessments assigned to you will appear here when they are published.</EmptyState>
      </Card>}
      {profile?.completion_percent < 100 && <p className="m-0 text-sm text-muted lg:col-span-3"><Badge tone="violet">Tip</Badge> Add a bio, skills, links and a photo to complete your profile.</p>}
    </div>}
  </PortalShell>;
}
