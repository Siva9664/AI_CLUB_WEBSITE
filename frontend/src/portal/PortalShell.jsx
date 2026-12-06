import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Bell, ChevronsLeft, ChevronsRight, Globe2, LogOut, Menu } from 'lucide-react';
import ChatWidget from '../chat/ChatWidget';
import { useAuth } from '../context/useAuth';
import { useUnreadCount } from '../lib/useUnread';
import { Avatar, Breadcrumbs, Drawer, cx } from '../ui';
import { Brand } from '../site/Brand';
import ThemeToggle from '../site/ThemeToggle';
import { navigationFor, primaryRouteFor } from './navigation';
import { hasEligibleAssessment } from './student/assessment-state';
import { useStudentAssessmentsV1 } from './student/useStudentAssessmentsV1';
import '../components/Dashboard.css';
import './legacy-bridge.css';

const COLLAPSE_KEY = 'aiclub-sidebar-collapsed';

function readCollapsed() {
  try { return window.localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
}

function SidebarNav({ groups, collapsed, unread, onNavigate, onLogout, pathname }) {
  return <>
    <nav aria-label="Workspace" className="grid gap-5">
      {groups.map((group) => <div key={group.label} className="grid gap-1">
        <p className={cx('portal-group-label', collapsed && 'sr-only')}>{group.label}</p>
        <ul className="m-0 grid list-none gap-0.5 p-0">
          {group.items.map((item) => {
            const Icon = item.icon;
            const count = item.badge === 'unread' && unread > 0 ? (unread > 99 ? '99+' : String(unread)) : null;
            return <li key={item.to}>
              <NavLink to={item.to} onClick={onNavigate} title={collapsed ? item.label : undefined} className={() => cx('portal-link', primaryRouteFor(pathname) === item.to && 'is-active', collapsed && 'is-collapsed')}>
                <Icon size={18} aria-hidden="true" className="flex-none" />
                <span className={collapsed ? 'sr-only' : 'min-w-0 flex-1 truncate'}>{item.label}</span>
                {count && <span className={cx('portal-count', collapsed && 'portal-count--dot')} aria-label={`${count} unread`}>{collapsed ? '' : count}</span>}
              </NavLink>
            </li>;
          })}
        </ul>
      </div>)}
    </nav>
    <div className="mt-auto grid gap-1 border-t border-line pt-4">
      <Link to="/" onClick={onNavigate} title={collapsed ? 'Public website' : undefined} className={cx('portal-link', collapsed && 'is-collapsed')}><Globe2 size={18} aria-hidden="true" /><span className={collapsed ? 'sr-only' : ''}>Public website</span></Link>
      <button type="button" onClick={onLogout} title={collapsed ? 'Logout' : undefined} className={cx('portal-link w-full', collapsed && 'is-collapsed')}><LogOut size={18} aria-hidden="true" /><span className={collapsed ? 'sr-only' : ''}>Logout</span></button>
    </div>
  </>;
}

/**
 * Role-based workspace shell: collapsible sidebar on desktop, drawer on
 * mobile. `legacy` wraps older portal pages so their stylesheet keeps working.
 */
export default function PortalShell({ section, children, legacy = false, crumbs }) {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const unread = useUnreadCount(Boolean(session));
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawer, setDrawer] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) { setLastPath(pathname); setDrawer(false); }
  const role = session?.role === 'admin' ? 'admin' : 'student';
  const assessments = useStudentAssessmentsV1(role === 'student');
  const groups = navigationFor(session, { showAssessments: hasEligibleAssessment(assessments.items) });
  const home = role === 'admin' ? '/admin/dashboard' : '/student/dashboard';
  const notificationsPath = role === 'admin' ? '/admin/inbox' : '/student/notifications';

  useEffect(() => { if (section) document.title = `${section} — SIET AI Club`; }, [section]);

  function toggleCollapsed() {
    setCollapsed((value) => {
      try { window.localStorage.setItem(COLLAPSE_KEY, value ? '0' : '1'); } catch { /* preference not persisted */ }
      return !value;
    });
  }

  async function logout() {
    setDrawer(false);
    await signOut();
    navigate('/login', { replace: true });
  }

  const name = session?.name || session?.member_id || 'Member';
  return <div className={cx('portal', collapsed && 'portal--collapsed')}>
    <a href="#workspace-content" className="skip-link">Skip to content</a>
    <aside className="portal-sidebar" aria-label="Workspace sidebar">
      <div className={cx('mb-6 flex items-center gap-2', collapsed ? 'justify-center' : 'justify-between')}>
        {!collapsed && <Brand to={home} subtitle={role === 'admin' ? 'Administration' : 'Student portal'} size={34} />}
        <button type="button" className="ui-icon-btn ui-icon-btn--sm ui-icon-btn--ghost" onClick={toggleCollapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-pressed={collapsed}>
          {collapsed ? <ChevronsRight size={16} aria-hidden="true" /> : <ChevronsLeft size={16} aria-hidden="true" />}
        </button>
      </div>
      <SidebarNav groups={groups} collapsed={collapsed} unread={unread} pathname={pathname} onLogout={logout} />
    </aside>

    <div className="portal-main">
      <header className="portal-topbar">
        <button type="button" className="ui-icon-btn lg:hidden" aria-label="Open workspace menu" aria-expanded={drawer} aria-controls="portal-drawer" onClick={() => setDrawer(true)}><Menu size={19} aria-hidden="true" /></button>
        <Breadcrumbs className="min-w-0 flex-1 truncate" items={crumbs || [{ label: role === 'admin' ? 'Administration' : 'Workspace', to: home }, { label: section || 'Overview' }]} />
        <ThemeToggle className="hidden sm:inline-flex" />
        <Link to={notificationsPath} className="ui-icon-btn relative" aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}>
          <Bell size={18} aria-hidden="true" />
          {unread > 0 && <span className="portal-bell-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
        </Link>
        <div className="hidden items-center gap-3 md:flex">
          <div className="text-right leading-tight"><p className="m-0 max-w-[12rem] truncate text-sm font-semibold">{name}</p><p className="m-0 text-xs text-subtle">{session?.member_id}</p></div>
          <Avatar name={name} src={session?.avatar_url} size={36} />
        </div>
      </header>
      <main id="workspace-content" tabIndex={-1} className="portal-content outline-none">
        {legacy ? <div className="dash-legacy">{children}</div> : children}
      </main>
    </div>

    <Drawer open={drawer} onClose={() => setDrawer(false)} title={role === 'admin' ? 'Administration' : 'Student portal'} side="left" id="portal-drawer">
      <div className="flex flex-1 flex-col gap-4">
        <ThemeToggle showLabel className="sm:hidden" />
        <SidebarNav groups={groups} collapsed={false} unread={unread} pathname={pathname} onNavigate={() => setDrawer(false)} onLogout={logout} />
      </div>
    </Drawer>
    <ChatWidget />
  </div>;
}
