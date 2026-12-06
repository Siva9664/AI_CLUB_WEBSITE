import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Clock3, LayoutDashboard, LogIn, ShieldX } from 'lucide-react';
import { CLUB_NAME } from '../config/brand';
import { useAuth } from '../context/useAuth';
import { workspacePath } from '../lib/auth-routing';
import { Button, GlassPanel } from '../ui';

function StatusCard({ icon: Icon, eyebrow, title, children, actions }) {
  return <div className="site-container grid min-h-[70svh] place-items-center py-16">
    <GlassPanel className="grid max-w-xl justify-items-center gap-4 p-8 text-center md:p-12">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-surface-2 text-link" aria-hidden="true"><Icon size={26} /></span>
      <p className="eyebrow m-0">{eyebrow}</p>
      <h1 className="m-0 text-3xl md:text-4xl">{title}</h1>
      <p className="m-0 text-muted">{children}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-3">{actions}</div>
    </GlassPanel>
  </div>;
}

export function UnauthorizedPage() {
  const { session } = useAuth();
  useEffect(() => { document.title = `Access denied — ${CLUB_NAME}`; }, []);
  return <StatusCard icon={ShieldX} eyebrow="Error 403" title="You don't have access to this page"
    actions={session ? <Button to={workspacePath(session)} variant="primary" icon={LayoutDashboard}>Go to my workspace</Button> : <Button to="/login" variant="primary" icon={LogIn}>Login</Button>}>
    {session ? 'Your account does not include the permission needed for this area. Ask a super administrator if you think this is a mistake.' : 'Sign in with an account that has access to this area.'}
  </StatusCard>;
}

export function SessionExpiredPage() {
  const { state } = useLocation();
  useEffect(() => { document.title = `Session expired — ${CLUB_NAME}`; }, []);
  return <StatusCard icon={Clock3} eyebrow="Signed out" title="Your session has expired"
    actions={<><Button to="/login" state={{ from: state?.from }} variant="primary" icon={LogIn}>Sign in again</Button><Button to="/">Back to home</Button></>}>
    For your security you were signed out. Sign in again to continue where you left off.
  </StatusCard>;
}
