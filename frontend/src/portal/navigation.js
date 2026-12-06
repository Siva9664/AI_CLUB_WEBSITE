import { Activity, Archive, BarChart3, Bell, BookOpenCheck, CalendarDays, ClipboardCheck, ClipboardList, FileClock, FolderKanban, Globe2, History, Images, Inbox, KeyRound, LayoutDashboard, Megaphone, MessagesSquare, MonitorPlay, Newspaper, Settings, ShieldCheck, Trophy, UserRound, UsersRound } from 'lucide-react';
import { allowed, P } from '../lib/permissions';

// Student sidebar — exactly these items, in this order (Logout is rendered as an action).
export const STUDENT_NAV = [
  { to: '/student/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/student/profile', label: 'Profile', icon: UserRound },
  { to: '/student/assessments', label: 'Assessments', icon: ClipboardList },
  { to: '/student/history', label: 'History', icon: History },
  { to: '/student/community', label: 'Community', icon: MessagesSquare },
  { to: '/student/news', label: 'News', icon: Newspaper },
  { to: '/student/gallery', label: 'Gallery', icon: Images },
  { to: '/student/achievements', label: 'Achievements', icon: Trophy },
  { to: '/student/notifications', label: 'Notifications', icon: Bell, badge: 'unread' },
  { to: '/student/settings', label: 'Settings', icon: Settings },
];

// Admin sidebar groups. `requires` is any-of; visibility only — the backend enforces access.
export const ADMIN_GROUPS = [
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
    { to: '/admin/backups', label: 'Backup/Restore', icon: Archive, requires: [P.BACKUP] },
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

/** Permission required for an admin route path (used by route guards). */
export function requirementFor(path) {
  for (const group of ADMIN_GROUPS) {
    const item = group.items.find((entry) => entry.to === path);
    if (item) return item.requires;
  }
  return undefined;
}
