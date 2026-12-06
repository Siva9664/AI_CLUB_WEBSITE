import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, LayoutDashboard, LogIn, LogOut, Menu, UserRound } from 'lucide-react';
import { useAuth } from '../context/useAuth';
import { workspacePath } from '../lib/auth-routing';
import { Avatar, Drawer, cx } from '../ui';
import { Brand } from './Brand';
import ThemeToggle from './ThemeToggle';
import { PUBLIC_NAV } from './nav-config';


const linkClass = ({ isActive }) => cx('nav-link', isActive && 'is-active');

function AccountMenu({ session, onSignOut }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const { pathname } = useLocation();
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) { setLastPath(pathname); setOpen(false); }

  useEffect(() => {
    if (!open) return undefined;
    const dismiss = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => { if (event.key === 'Escape') { setOpen(false); ref.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [open]);

  const name = session.name?.trim() || session.member_id || 'Member';
  const workspace = workspacePath(session);
  return <div ref={ref} className="relative">
    <button type="button" className="ui-btn ui-btn--sm gap-2 pl-1.5" aria-expanded={open} aria-controls="account-menu" onClick={() => setOpen((value) => !value)}>
      <Avatar name={name} src={session.avatar_url} size={26} />
      <span className="max-w-[9rem] truncate">{name.split(/\s+/)[0]}</span>
      <span className="sr-only">account menu</span>
      <ChevronDown size={15} aria-hidden="true" />
    </button>
    {open && <div id="account-menu" className="ui-glass absolute right-0 top-[calc(100%+0.5rem)] z-50 grid w-64 gap-1 p-2">
      <div className="px-3 py-2"><p className="m-0 truncate text-sm font-semibold">{name}</p><p className="m-0 truncate text-xs text-subtle">{session.member_id}</p></div>
      <Link to={workspace} className="menu-item"><LayoutDashboard size={16} aria-hidden="true" />{session.must_change_password ? 'Update password' : 'Open workspace'}</Link>
      {session.role === 'student' && !session.must_change_password && <Link to="/student/profile" className="menu-item"><UserRound size={16} aria-hidden="true" />My profile</Link>}
      <button type="button" className="menu-item" onClick={onSignOut}><LogOut size={16} aria-hidden="true" />Sign out</button>
    </div>}
  </div>;
}

export default function Navbar() {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) { setLastPath(pathname); setDrawerOpen(false); }

  useEffect(() => {
    const desktop = window.matchMedia?.('(min-width: 1024px)');
    if (!desktop?.addEventListener) return undefined;
    const close = (event) => { if (event.matches) setDrawerOpen(false); };
    desktop.addEventListener('change', close);
    return () => desktop.removeEventListener('change', close);
  }, []);

  async function handleSignOut() {
    setDrawerOpen(false);
    await signOut();
    navigate('/', { replace: true });
  }

  return <header className="site-header">
    <div className="site-container flex h-16 items-center gap-4 lg:h-[4.5rem]">
      <Brand subtitle="Sri Shakthi · Coimbatore" className="mr-auto" />
      <nav aria-label="Primary" className="hidden lg:block">
        <ul className="m-0 flex list-none items-center gap-1 p-0">
          {PUBLIC_NAV.map((item) => <li key={item.to}><NavLink to={item.to} end={item.end} className={linkClass}>{item.label}</NavLink></li>)}
        </ul>
      </nav>
      <div className="hidden items-center gap-3 lg:flex">
        <ThemeToggle />
        {session ? <AccountMenu session={session} onSignOut={handleSignOut} /> : <Link to="/login" className="ui-btn ui-btn--primary ui-btn--sm"><LogIn size={16} aria-hidden="true" />Login</Link>}
      </div>
      <button type="button" className="ui-icon-btn lg:hidden" aria-label="Open menu" aria-expanded={drawerOpen} aria-controls="mobile-navigation" onClick={() => setDrawerOpen(true)}><Menu size={20} aria-hidden="true" /></button>
    </div>
    <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Menu" id="mobile-navigation">
      <nav aria-label="Primary">
        <ul className="m-0 grid list-none gap-1 p-0">
          {PUBLIC_NAV.map((item) => <li key={item.to}><NavLink to={item.to} end={item.end} className={({ isActive }) => cx('drawer-link', isActive && 'is-active')}>{item.label}</NavLink></li>)}
        </ul>
      </nav>
      <div className="mt-6 grid gap-4 border-t border-line pt-6">
        <ThemeToggle showLabel />
        {session ? <>
          <Link to={workspacePath(session)} className="ui-btn ui-btn--primary ui-btn--block"><LayoutDashboard size={17} aria-hidden="true" />{session.must_change_password ? 'Update password' : 'Open workspace'}</Link>
          <button type="button" className="ui-btn ui-btn--block" onClick={handleSignOut}><LogOut size={17} aria-hidden="true" />Sign out</button>
        </> : <Link to="/login" className="ui-btn ui-btn--primary ui-btn--block"><LogIn size={17} aria-hidden="true" />Login</Link>}
      </div>
    </Drawer>
  </header>;
}
