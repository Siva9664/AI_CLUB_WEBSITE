import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { allowed } from '../../lib/permissions';
import { Card, EmptyState } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';
import { ADMIN_MODULE_GROUPS } from '../navigation';

const HUBS = {
  assessments: {
    title: 'Assessment center', eyebrow: 'Academics', description: 'Build question banks, conduct sessions, monitor attempts, grade responses and analyse outcomes.',
    routes: ['/admin/question-banks', '/admin/assessments', '/admin/live-monitoring', '/admin/assessment-review', '/admin/analytics'],
  },
  website: {
    title: 'Website management', eyebrow: 'Content', description: 'Manage the public site, club projects, events, gallery and achievements from one workspace.',
    routes: ['/admin/content', '/admin/events', '/admin/projects', '/admin/gallery', '/admin/achievements', '/admin/media'],
  },
  communications: {
    title: 'Communications', eyebrow: 'Engagement', description: 'Coordinate announcements, notifications, email and messages from the Contact Us form.',
    routes: ['/admin/notifications', '/admin/announcements', '/admin/contact-enquiries'],
  },
  administration: {
    title: 'Administration', eyebrow: 'System', description: 'Access role-controlled system health, staff, permissions, audit logs, media and manual recovery.',
    routes: ['/admin/system-health', '/admin/accounts', '/admin/roles', '/admin/audit-logs', '/admin/media', '/admin/settings', '/admin/backups'],
  },
};

export default function AdminWorkspacePage({ section = 'administration' }) {
  const { session } = useAuth();
  const config = HUBS[section] || HUBS.administration;
  const byPath = new Map(ADMIN_MODULE_GROUPS.flatMap((group) => group.items.map((item) => [item.to, item])));
  const items = config.routes.map((route) => byPath.get(route)).filter((item) => item && allowed(session, item.requires));

  return <PortalShell section={config.title}>
    <PortalHeading eyebrow={config.eyebrow} title={config.title} description={config.description} />
    {items.length > 0 ? <nav aria-label={config.title} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => {
        const Icon = item.icon;
        return <Link key={item.to} to={item.to} className="group block min-w-0 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500">
          <Card className="flex h-full min-h-28 items-center gap-4 p-4 transition-transform duration-200 motion-safe:group-hover:-translate-y-0.5">
            <span aria-hidden="true" className="rounded-xl bg-surface-2 p-3"><Icon size={22} /></span>
            <span className="min-w-0 flex-1 text-base font-semibold">{item.label}</span>
            <ArrowUpRight size={18} aria-hidden="true" className="shrink-0 text-muted" />
          </Card>
        </Link>;
      })}
    </nav> : <EmptyState title="No modules available">Your role does not currently have access to these features.</EmptyState>}
  </PortalShell>;
}
