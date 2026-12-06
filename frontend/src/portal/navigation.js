import { Activity, Archive, BarChart3, Bell, BookOpenCheck, CalendarDays, ClipboardCheck, ClipboardList, FileClock, FolderKanban, Globe2, Images, Inbox, KeyRound, LayoutDashboard, Megaphone, MessagesSquare, MonitorPlay, Newspaper, Settings, ShieldCheck, Trophy, UserRound, UsersRound } from 'lucide-react';
import { allowed, P } from '../lib/permissions';

// Five primary destinations. Detail routes remain accessible through the hub pages.
export const STUDENT_NAV = [
  { to: '/student/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/student/assessments', label: 'Assessments', icon: ClipboardList },
  { to: '/student/community', label: 'Community', icon: MessagesSquare },
  { to: '/student/explore', label: 'Explore', icon: Globe2 },
  { to: '/student/account', label: 'My Account', icon: UserRound },
];

// Permission-bearing feature routes. Always retain these guards even when their links move into a hub.
export const ADMIN_MODULE_GROUPS = [
  { label: 'Overview', items: [
    { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/admin/system-health', label: 'System Health', icon: Activity, requires: [P.HEALTH, P.SETTINGS] },
  ] },
  { label: 'Website', items: [
    { to: '/admin/content', label: 'CMS', icon: Globe2, requires: [P.SITE, P.ABOUT] },
    { to: '/admin/events', label: 'Events', icon: CalendarDays, requires: [P.EVENTS, P.SITE] },
    { to: '/admin/projects', label: 'Projects', icon: FolderKanban, requires: [P.PROJECTS, P.SITE] },
    { to: '/admin/gallery', label: 'Gallery/Albums', icon: Images, requires: [P.GALLERY] },
    { to: '/admin/achievements', label: 'Achievements', icon: Trophy, requires: [P.AWARDS, P.SITE] },
    { to: '/admin/news', label: 'News', icon: Newspaper, requires: [P.NEWS] },
    { to: '/admin/announcements', label: 'Announcements', icon: Megaphone, requires: [P.ANNOUNCEMENTS, P.SITE] },
    { to: '/admin/contact-enquiries', label: 'Contact Enquiries', icon: Inbox, requires: [P.CONTACT] },
  ] },
  { label: 'Academics', items: [
    { to: '/admin/students', label: 'Students', icon: UsersRound, requires: [P.STUDENTS] },
    { to: '/admin/question-banks', label: 'Question Banks', icon: BookOpenCheck, requires: [P.QB_MANAGE, P.QB_APPROVE, P.ASSESS_MANAGE] },
    { to: '/admin/assessments', label: 'Assessments', icon: ClipboardList, requires: [P.ASSESS_MANAGE, P.ASSESS_GRADE, P.ASSESS_RELEASE] },
    { to: '/admin/live-monitoring', label: 'Live Monitoring', icon: MonitorPlay, requires: [P.ASSESS_MONITOR, P.ASSESS_MANAGE] },
    { to: '/admin/assessment-review', label: 'Evaluation/Review', icon: ClipboardCheck, requires: [P.ASSESS_GRADE, P.ASSESS_RELEASE, P.ASSESS_MANAGE] },
    { to: '/admin/analytics', label: 'Analytics/Reports', icon: BarChart3, requires: [P.ANALYTICS, P.REPORTS, P.ASSESS_MANAGE, P.ASSESS_GRADE, P.ASSESS_RELEASE] },
  ] },
  { label: 'Community', items: [
    { to: '/admin/moderation', label: 'Community/Moderation', icon: ShieldCheck, requires: [P.MODERATE] },
  ] },
  { label: 'Communication', items: [
    { to: '/admin/notifications', label: 'Notifications/Email', icon: Bell, requires: [P.NOTIFY, P.EMAIL], badge: 'unread' },
  ] },
  { label: 'System', items: [
    { to: '/admin/accounts', label: 'Accounts', icon: UsersRound, requires: [P.ADMINS] },
    { to: '/admin/roles', label: 'Roles/Permissions', icon: KeyRound, requires: [P.ROLES] },
    { to: '/admin/audit-logs', label: 'Audit Logs', icon: FileClock, requires: [P.AUDIT] },
    { to: '/admin/media', label: 'Media', icon: Images, requires: [P.MEDIA, P.SITE, P.GALLERY] },
    { to: '/admin/settings', label: 'Settings', icon: Settings, requires: [P.SETTINGS] },
    { to: '/admin/backups', label: 'Backup/Restore', icon: Archive, requires: [P.BACKUP_RUN, P.BACKUP_RECOVER, P.BACKUP] },
  ] },
];

// Eight primary destinations, with feature routes available in context.
export const ADMIN_GROUPS = [
  { label: 'Administration', items: [
    { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/admin/students', label: 'Students', icon: UsersRound, requires: [P.STUDENTS] },
    { to: '/admin/assessment-center', label: 'Assessments', icon: ClipboardList, requires: [P.QB_MANAGE, P.QB_APPROVE, P.ASSESS_MANAGE, P.ASSESS_MONITOR, P.ASSESS_GRADE, P.ASSESS_RELEASE, P.ANALYTICS, P.REPORTS] },
    { to: '/admin/website-management', label: 'Website Management', icon: Globe2, requires: [P.SITE, P.ABOUT, P.EVENTS, P.PROJECTS, P.GALLERY, P.AWARDS] },
    { to: '/admin/news', label: 'News', icon: Newspaper, requires: [P.NEWS] },
    { to: '/admin/moderation', label: 'Community', icon: ShieldCheck, requires: [P.MODERATE] },
    { to: '/admin/communications', label: 'Communications', icon: Bell, requires: [P.NOTIFY, P.EMAIL, P.CONTACT, P.ANNOUNCEMENTS] },
    { to: '/admin/administration', label: 'Administration', icon: Settings, requires: [P.ADMINS, P.ROLES, P.AUDIT, P.MEDIA, P.SETTINGS, P.BACKUP_RUN, P.BACKUP_RECOVER, P.BACKUP, P.HEALTH] },
  ] },
];

/**
 * Groups/items the user may see (empty groups removed). For students the
 * Assessments item appears only when `showAssessments` is true (an eligible
 * published assessment exists); History always stays reachable.
 */
export function navigationFor(user, { showAssessments = false } = {}) {
  if (user?.role === 'admin') {
    return ADMIN_GROUPS
      .map((group) => ({ ...group, items: group.items.filter((item) => allowed(user, item.requires)) }))
      .filter((group) => group.items.length);
  }
  return [{ label: 'Workspace', items: STUDENT_NAV.filter((item) => item.to !== '/student/assessments' || showAssessments) }];
}


/** Primary navigation destination for a deep, permission-guarded module route. */
export function primaryRouteFor(path) {
  if (typeof path !== 'string') return null;
  const matches = (base) => path === base || path.startsWith(`${base}/`);
  if (matches('/student/attempts') || matches('/student/assessments')) return '/student/assessments';
  if (matches('/student/profile') || matches('/student/history') || matches('/student/settings')
      || matches('/student/notifications')) return '/student/account';
  if (matches('/student/news') || matches('/student/gallery') || matches('/student/achievements')) return '/student/explore';
  if (matches('/admin/question-banks') || matches('/admin/assessments') || matches('/admin/live-monitoring')
      || matches('/admin/assessment-review') || matches('/admin/analytics')) return '/admin/assessment-center';
  if (matches('/admin/content') || matches('/admin/events') || matches('/admin/projects')
      || matches('/admin/gallery') || matches('/admin/achievements')) return '/admin/website-management';
  if (matches('/admin/notifications') || matches('/admin/inbox') || matches('/admin/announcements')
      || matches('/admin/contact-enquiries')) return '/admin/communications';
  if (matches('/admin/system-health') || matches('/admin/accounts') || matches('/admin/roles')
      || matches('/admin/audit-logs') || matches('/admin/media') || matches('/admin/settings')
      || matches('/admin/backups')) return '/admin/administration';
  if (matches('/admin/community') || matches('/admin/moderation')) return '/admin/moderation';
  return path;
}

/** Permission required for an admin route path (used by route guards). */
export function requirementFor(path) {
  for (const group of [...ADMIN_GROUPS, ...ADMIN_MODULE_GROUPS]) {
    const item = group.items.find((entry) => entry.to === path);
    if (item) return item.requires;
  }
  return undefined;
}
