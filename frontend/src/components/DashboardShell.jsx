import { Activity,BarChart3,CalendarDays,ClipboardCheck,Bell,ClipboardList,FileStack,FolderKanban,Globe2,Home,Images,LayoutDashboard,LogOut,Menu,Megaphone,Newspaper,ScrollText,Settings,ShieldCheck,SlidersHorizontal,Trophy,UserRound,UsersRound,MessagesSquare } from 'lucide-react';
import { useEffect,useRef,useState } from 'react';
import { Link,useLocation,useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { hasPermission,PERMISSIONS } from '../../../shared/permissions';
import { useUnreadNotifications } from '../lib/useNotifications';
import { useStudentAssessments } from '../lib/useStudentAssessments';
import { usePublicSettings } from '../lib/useCms';
import DashboardSheet from './DashboardSheet';
import ThemeToggle from './ThemeToggle';
import './Dashboard.css';

const studentNavigation = [['/student/dashboard','Overview',LayoutDashboard],['/student/community','Community',MessagesSquare],['/student/assessments','Assessments',ClipboardList],['/student/achievements','Achievements',Trophy],['/student/gallery','Gallery',Images],['/student/news','News',Newspaper],['/student/profile','My profile',UserRound]];
const adminGroups = [
  { label:'Dashboard', items:[['/admin/dashboard','Overview',LayoutDashboard],['/admin/system-health','System Health',Activity]] },
  { label:'Website Management', items:[
    ['/admin/content','Site Content',Globe2,[PERMISSIONS.CONTENT_SITE,PERMISSIONS.CONTENT_ABOUT,PERMISSIONS.CONTENT_GALLERY,PERMISSIONS.CONTENT_NEWS]],
    ['/admin/events','Events',CalendarDays,PERMISSIONS.CONTENT_SITE],
    ['/admin/news','News Management',Newspaper,PERMISSIONS.CONTENT_NEWS],
    ['/admin/gallery','Gallery and Albums',Images,PERMISSIONS.CONTENT_GALLERY],
    ['/admin/achievements','Achievements',Trophy,PERMISSIONS.CONTENT_SITE],
    ['/admin/guests','Guests',UserRound,PERMISSIONS.CONTENT_SITE],
    ['/admin/projects','Projects',FolderKanban,PERMISSIONS.CONTENT_SITE],
    ['/admin/announcements','Announcements',Megaphone,PERMISSIONS.CONTENT_SITE],
    ['/admin/contact','Contact Details',Globe2,PERMISSIONS.MANAGE_SETTINGS],
    ['/admin/navigation-footer','Navigation and Footer',SlidersHorizontal,PERMISSIONS.MANAGE_SETTINGS],
    ['/admin/website-preview','Website Preview',Globe2,[PERMISSIONS.CONTENT_SITE,PERMISSIONS.CONTENT_ABOUT,PERMISSIONS.CONTENT_GALLERY,PERMISSIONS.CONTENT_NEWS]],
  ] },
  { label:'Academic Management', items:[
    ['/admin/students','Students',UsersRound,PERMISSIONS.MANAGE_STUDENTS],
    ['/admin/assessments','Assessments',ClipboardList,[PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS]],
    ['/admin/assessments','Question Bank',ClipboardList,PERMISSIONS.MANAGE_ASSESSMENTS],
    ['/admin/assessment-review','Assessment Review',ClipboardCheck,[PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS]],
    ['/admin/analytics','Analytics',BarChart3,[PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS]],
    ['/admin/analytics','Results and Reports',BarChart3,[PERMISSIONS.MANAGE_ASSESSMENTS,PERMISSIONS.GRADE_ASSESSMENTS,PERMISSIONS.RELEASE_ASSESSMENTS]],
  ] },
  { label:'Community Management', items:[
    ['/admin/community','Community',MessagesSquare],
    ['/admin/moderation','Moderation',ShieldCheck,PERMISSIONS.MODERATE_COMMUNITY],
    ['/admin/moderation','Reports',ShieldCheck,PERMISSIONS.MODERATE_COMMUNITY],
  ] },
  { label:'Communication', items:[['/notifications','Notifications',Bell,PERMISSIONS.SEND_NOTIFICATIONS]] },
  { label:'System Administration', items:[
    ['/admin/admins','Admin Accounts',UsersRound,PERMISSIONS.SUPER_ADMIN],
    ['/admin/roles','Roles and Permissions',ShieldCheck,PERMISSIONS.SUPER_ADMIN],
    ['/admin/activity','Activity Logs',ScrollText,PERMISSIONS.READ_AUDIT],
    ['/admin/files','File Manager',FileStack,[PERMISSIONS.CONTENT_SITE,PERMISSIONS.CONTENT_ABOUT,PERMISSIONS.CONTENT_GALLERY,PERMISSIONS.CONTENT_NEWS]],
    ['/admin/settings','Site Settings',Settings,PERMISSIONS.MANAGE_SETTINGS],
  ] },
];

export default function DashboardShell({ section='Overview',children }) {
  const { session,signOut } = useAuth();
  const settings=usePublicSettings();
  const { unread } = useUnreadNotifications(session?.id);
  const role = session?.role || 'student';
  const {items:availableAssessments,loading:assessmentsLoading,error:assessmentsError}=useStudentAssessments(role==='student');
  const showAssessments=role==='student'&&!assessmentsLoading&&!assessmentsError&&availableAssessments.some(a=>(a.status==='published'&&a.availability==='active'&&a.attemptsUsed<a.attemptLimit)||a.latestAttempt?.status==='in_progress'||Boolean(a.latestAttempt?.resultsAvailable));
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen,setMenuOpen] = useState(false);
  const menuTrigger = useRef(null);
  useEffect(() => {
    const desktop = window.matchMedia('(min-width:901px)');
    const closeOnDesktop = event => { if (event.matches) setMenuOpen(false); };
    desktop.addEventListener('change',closeOnDesktop);
    return () => desktop.removeEventListener('change',closeOnDesktop);
  },[]);
  async function logout() {
    await signOut();
    navigate('/login',{ replace:true });
  }
  const configuredLogo=typeof settings['branding.dashboardLogo']==='string'?settings['branding.dashboardLogo']:'';
  const brandLogo=configuredLogo.startsWith('/')&&!configuredLogo.startsWith('//')?configuredLogo:'/ai-club-new-logo.png';
  const clubName=typeof settings['club.name']==='string'&&settings['club.name'].trim()?settings['club.name'].trim():'AI CLUB';
  const sidebarProps = { role,session,unread,pathname:location.pathname,logout,onNavigate:() => setMenuOpen(false),showAssessments,assessmentsLoading,brandLogo,clubName };
  return <div className={`dash-app dash-app--${role}`}>
    <a className="dash-skip" href="#workspace-content">Skip to workspace</a>
    <aside className="dash-sidebar"><SidebarContent {...sidebarProps}/></aside>
    <div className="dash-main">
      <header className="dash-topbar">
        <button ref={menuTrigger} className="dash-menu portal-icon-button" onClick={() => setMenuOpen(true)} aria-label="Open dashboard menu" aria-haspopup="dialog" aria-expanded={menuOpen}><Menu size={20}/></button>
        <div className="dash-breadcrumb"><span>{role === 'admin' ? 'Administration' : 'Member workspace'}</span><span aria-hidden="true">/</span><strong>{section}</strong></div>
        <ThemeToggle />
        <Link to="/notifications" className={`dash-notification-link${location.pathname === '/notifications' ? ' is-active' : ''}`} aria-current={location.pathname === '/notifications' ? 'page' : undefined} aria-label={unread > 0 ? `Open notifications, ${unread} unread` : 'Open notifications'}><Bell size={19} aria-hidden="true"/>{unread>0&&<span className="dash-notification-badge" aria-hidden="true">{unread>99?'99+':unread}</span>}</Link>
        <div className="dash-user"><div><strong>{session?.name}</strong><small>{session?.member_id}</small></div><span className="dash-avatar" aria-hidden="true">{session?.name?.split(/\s+/).map(word => word[0]).join('').slice(0,2).toUpperCase()}</span></div>
      </header>
      <main className="dash-content" id="workspace-content" tabIndex={-1}>{children}</main>
    </div>
    {menuOpen && <DashboardSheet title="Workspace navigation" eyebrow="AI CLUB" navigation returnFocusRef={menuTrigger} onClose={() => setMenuOpen(false)}><SidebarContent {...sidebarProps}/></DashboardSheet>}
  </div>;
}

function SidebarContent({ role,session,unread,pathname,logout,onNavigate,showAssessments,assessmentsLoading,brandLogo,clubName }) {
  const active = to => pathname === to || pathname.startsWith(`${to}/`);
  const permitted = permission => !permission || (Array.isArray(permission)
    ? permission.some(item => hasPermission(session,item))
    : hasPermission(session,permission));
  const renderLink = ([to,label,Icon,permission]) => {
    if (!permitted(permission) || !(to!=='/student/assessments'||showAssessments)) return null;
    const selected = active(to);
    return <Link key={`${to}-${label}`} to={to} aria-current={selected ? 'page' : undefined} className={selected ? 'active' : ''} onClick={onNavigate}><Icon size={18} aria-hidden="true"/><span>{label}</span>{label==='Notifications'&&unread>0&&<span className="dash-notification-count">{unread>99?'99+':unread}</span>}</Link>;
  };
  return <>
    <Link to={role === 'admin' ? '/admin/dashboard' : '/student/dashboard'} className="dash-brand" onClick={onNavigate}><img src={brandLogo} onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = "/ai-club-emblem.png"; }} alt=""/><span><strong>{clubName}</strong><small>{role === 'admin' ? 'ADMINISTRATION' : 'STUDENT PORTAL'}</small></span></Link>
    <nav aria-label={role === 'admin' ? 'Administrator dashboard' : 'Student dashboard'}>
      {role==='admin' ? adminGroups.map(group => {
        const visible = group.items.filter(item => permitted(item[3]));
        if (!visible.length) return null;
        return <details className="dash-nav-group" key={group.label} open={visible.some(item => active(item[0]))}>
          <summary>{group.label}</summary>
          <div>{visible.map(renderLink)}</div>
        </details>;
      }) : <><span className="dash-nav-label">WORKSPACE</span>{studentNavigation.map(renderLink)}{assessmentsLoading&&<span className="dash-assessment-loading" role="status">Checking assessments...</span>}</>}
    </nav>
    <div className="dash-sidebar__bottom"><div className="dash-sidebar__identity"><span className="dash-nav-label">{role === 'admin' ? 'ADMINISTRATOR' : 'STUDENT MEMBER'}</span><strong>{session?.member_id}</strong></div><Link to="/" onClick={onNavigate}><Home size={17} aria-hidden="true"/> Public website</Link><button onClick={logout}><LogOut size={17} aria-hidden="true"/> Sign out</button></div>
  </>;
}
