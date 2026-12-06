import { Link } from 'react-router-dom';
import { ArrowUpRight, Bell, BookOpenCheck, History, Images, Newspaper, Settings, Trophy, UserRound } from 'lucide-react';
import { Card } from '../../ui';
import PortalHeading from '../PortalHeading';
import PortalShell from '../PortalShell';

const HUBS = {
  explore: {
    title: 'Explore the club', eyebrow: 'Discover', description: 'Find the latest club news, gallery highlights and student achievements.',
    items: [
      { to: '/student/news', label: 'News', description: 'AI Club news and technology updates', icon: Newspaper },
      { to: '/student/gallery', label: 'Gallery', description: 'Events, albums and highlights', icon: Images },
      { to: '/student/achievements', label: 'Achievements', description: 'Celebrate club projects and accomplishments', icon: Trophy },
    ],
  },
  account: {
    title: 'My account', eyebrow: 'Personal workspace', description: 'Your protected profile, account preferences and assessment history.',
    items: [
      { to: '/student/profile', label: 'Profile', description: 'Review your student identity and profile', icon: UserRound },
      { to: '/student/settings', label: 'Preferences', description: 'Update permitted account settings', icon: Settings },
      { to: '/student/history', label: 'Assessment history', description: 'Revisit earlier attempts and available results', icon: History },
      { to: '/student/notifications', label: 'Notifications', description: 'Messages and club announcements', icon: Bell },
      { to: '/change-password', label: 'Change password', description: 'Protect your account access', icon: BookOpenCheck },
    ],
  },
};

export default function StudentWorkspacePage({ section = 'explore' }) {
  const config = HUBS[section] || HUBS.explore;
  return <PortalShell section={config.title}>
    <PortalHeading eyebrow={config.eyebrow} title={config.title} description={config.description} />
    <nav aria-label={config.title} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {config.items.map((item) => {
        const Icon = item.icon;
        return <Link key={item.to} to={item.to} className="group block min-w-0 rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500">
          <Card className="flex h-full min-h-32 items-start gap-3 p-4 transition-transform duration-200 motion-safe:group-hover:-translate-y-0.5">
            <span className="rounded-xl bg-surface-2 p-3"><Icon size={21} aria-hidden="true" /></span>
            <span className="grid min-w-0 flex-1 gap-1"><span className="font-semibold">{item.label}</span><span className="text-sm text-muted">{item.description}</span></span>
            <ArrowUpRight size={17} aria-hidden="true" className="shrink-0 text-subtle" />
          </Card>
        </Link>;
      })}
    </nav>
  </PortalShell>;
}
