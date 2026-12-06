import { Link } from 'react-router-dom';
import {
  Activity, BarChart3, Bell, ClipboardList, DatabaseBackup, FileText, Flag, Images, Inbox, Mail, Megaphone, ShieldCheck, UserPlus, Users,
} from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { analyticsAllowed } from '../lib/analytics-access';
import { hasPermission, P } from '../lib/permissions';
import { useResource } from '../lib/useResource';
import PortalHeading from '../portal/PortalHeading';
import PortalShell from '../portal/PortalShell';
import { formatDateTime } from '../site/format';
import { Badge, Card, ErrorState, Skeleton } from '../ui';

const number = (value) => (typeof value === 'number' ? value.toLocaleString('en-IN') : '—');

/** One figure with its label; links to the page that manages it when the user may open that page. */
function Tile({ label, value, detail, icon: Icon, to, tone = 'cyan' }) {
  const body = <>
    <span className={`stat-tile__icon stat-tile__icon--${tone}`} aria-hidden="true"><Icon size={20} /></span>
    <span className="min-w-0">
      <span className="block text-sm text-muted">{label}</span>
      <strong className="block font-display text-3xl leading-tight text-ink">{number(value)}</strong>
      {detail && <span className="block text-xs text-subtle">{detail}</span>}
    </span>
  </>;
  return <li className="min-w-0">
    {to ? <Link to={to} className="ui-card ui-card--interactive stat-tile">{body}</Link> : <div className="ui-card stat-tile">{body}</div>}
  </li>;
}

function QuickAction({ to, icon: Icon, label, description }) {
  return <li className="min-w-0">
    <Link to={to} className="ui-btn quick-action">
      <Icon size={18} aria-hidden="true" className="flex-none text-link" />
      <span className="min-w-0 text-left"><span className="block truncate">{label}</span><span className="block truncate text-xs font-normal text-muted">{description}</span></span>
    </Link>
  </li>;
}

const JOB_LABEL = { 'news.collect': 'News collection', 'email.dispatch': 'Email queue', 'assessments.expire': 'Assessment expiry' };

/** Administration overview: key figures as tiles and the actions this administrator is allowed to take. */
export default function AdminDashboardPage() {
  const { session } = useAuth();
  const { data, error, loading, retry } = useResource('/admin/dashboard');
  const can = (permission) => hasPermission(session, permission);
  const accounts = data?.accounts || {};
  const email = data?.email_queue || {};

  const actions = [
    can(P.STUDENTS) && { to: '/admin/students?create=1', icon: UserPlus, label: 'Create student', description: 'New account with a temporary password' },
    can(P.ASSESS_MANAGE) && { to: '/admin/assessments/new', icon: ClipboardList, label: 'New assessment', description: 'Build from approved question banks' },
    can(P.NOTIFY) && { to: '/admin/notifications', icon: Bell, label: 'Send notification', description: 'To students, groups or staff' },
    can(P.ANNOUNCEMENTS) && { to: '/admin/announcements', icon: Megaphone, label: 'Announcement', description: 'Publish on the website' },
    (can(P.BACKUP_RUN) || can(P.BACKUP)) && { to: '/admin/backups', icon: DatabaseBackup, label: 'Take backup', description: 'Full or incremental' },
    analyticsAllowed(session) && { to: '/admin/analytics', icon: BarChart3, label: 'Analytics', description: 'Scores and reports' },
    can(P.MODERATE) && { to: '/admin/moderation', icon: Flag, label: 'Moderation', description: 'Review reported posts' },
    can(P.HEALTH) && { to: '/admin/system-health', icon: Activity, label: 'System health', description: 'Services, jobs and storage' },
  ].filter(Boolean);

  return <PortalShell section="Overview">
    <PortalHeading eyebrow="Administration" title="Club operations" description="Key figures and the actions you can take." />
    {loading && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-28" />)}</div>}
    {error && <ErrorState title="The overview could not be loaded" error={error} onRetry={retry} />}
    {data && <div className="grid min-w-0 gap-6">
      <section aria-labelledby="figures-heading">
        <h2 id="figures-heading" className="sr-only">Key figures</h2>
        <ul className="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-4">
          <Tile label="Student accounts" value={accounts.students_total} detail={`${number(accounts.students_active)} active`} icon={Users} to={can(P.STUDENTS) ? '/admin/students' : undefined} />
          <Tile label="New in 30 days" value={accounts.students_new_30d} detail={`${number(accounts.students_pending_first_login)} not signed in yet`} icon={UserPlus} tone="violet" to={can(P.STUDENTS) ? '/admin/students' : undefined} />
          <Tile label="Staff accounts" value={accounts.staff_active} detail={`${number(accounts.staff_inactive)} inactive`} icon={ShieldCheck} tone="violet" to={can(P.ADMINS) ? '/admin/accounts' : undefined} />
          <Tile label="Open reports" value={data.community?.reports_open} detail={`${number(data.community?.posts_visible)} visible posts`} icon={Flag} tone={data.community?.reports_open ? 'warning' : 'success'} to={can(P.MODERATE) ? '/admin/moderation' : undefined} />
          <Tile label="New enquiries" value={data.contact_enquiries_new} detail="Contact form" icon={Inbox} tone={data.contact_enquiries_new ? 'warning' : 'success'} to={can(P.CONTACT) ? '/admin/contact-enquiries' : undefined} />
          <Tile label="Emails waiting" value={(email.queued || 0) + (email.held || 0)} detail={`${number(email.failed)} failed · ${email.transport === 'smtp' ? 'sending' : 'not sending'}`} icon={Mail} tone={email.failed ? 'danger' : 'cyan'} to={can(P.EMAIL) ? '/admin/notifications' : undefined} />
          <Tile label="Published content" value={data.content?.content_entries_published} detail={`${number(data.announcements?.published)} announcements`} icon={FileText} to={can(P.SITE) ? '/admin/content' : undefined} />
          <Tile label="Gallery items" value={data.content?.gallery_items_published} detail={`${number(data.content?.achievements_published)} achievements`} icon={Images} to={can(P.GALLERY) ? '/admin/gallery' : undefined} />
        </ul>
      </section>

      <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card as="section" aria-labelledby="actions-heading" className="min-w-0 p-5">
          <h2 id="actions-heading" className="m-0 mb-4 text-lg">Quick actions</h2>
          {actions.length ? <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">{actions.map((action) => <QuickAction key={action.to} {...action} />)}</ul>
            : <p className="m-0 text-sm text-muted">Your role has no administration actions yet. Ask a super administrator for access.</p>}
        </Card>

        <Card as="section" aria-labelledby="jobs-heading" className="min-w-0 p-5">
          <h2 id="jobs-heading" className="m-0 mb-4 text-lg">Scheduled jobs</h2>
          {data.jobs?.length ? <ul className="m-0 grid list-none gap-2 p-0">
            {data.jobs.map((job) => <li key={job.job_key} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 p-3 text-sm">
              <span className="min-w-0 truncate font-medium">{JOB_LABEL[job.job_key] || job.job_key}</span>
              <Badge tone={job.last_status === 'succeeded' ? 'success' : job.last_status === 'failed' ? 'danger' : 'neutral'}>{job.last_status}</Badge>
            </li>)}
          </ul> : <p className="m-0 text-sm text-muted">No job has run yet.</p>}
        </Card>
      </div>

      {data.recent_activity_visible && <Card as="section" aria-labelledby="activity-heading" className="min-w-0 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 id="activity-heading" className="m-0 text-lg">Recent activity</h2>
          <Link to="/admin/audit-logs" className="text-sm font-semibold text-link">All activity</Link>
        </div>
        {data.recent_activity?.length ? <ul className="m-0 grid list-none gap-2 p-0">
          {data.recent_activity.slice(0, 6).map((item) => <li key={item.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-2 text-sm last:border-0">
            <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{item.actor_name || 'System'}</span> <span className="text-muted">{item.action}</span></span>
            <time className="text-xs text-subtle" dateTime={item.created_at}>{formatDateTime(item.created_at)}</time>
          </li>)}
        </ul> : <p className="m-0 text-sm text-muted">No recent activity.</p>}
      </Card>}
    </div>}
  </PortalShell>;
}
