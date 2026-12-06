import { useEffect } from 'react';
import { Compass, Home } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { CLUB_NAME } from '../../config/brand';
import { Button, GlassPanel } from '../../ui';

export default function NotFoundPage() {
  const { pathname } = useLocation();
  useEffect(() => { document.title = `Page not found — ${CLUB_NAME}`; }, []);
  return <div className="site-container grid min-h-[60svh] place-items-center py-16">
    <GlassPanel className="grid max-w-xl justify-items-center gap-4 p-8 text-center md:p-12">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-surface-2 text-link" aria-hidden="true"><Compass size={26} /></span>
      <p className="eyebrow m-0">Error 404</p>
      <h1 className="m-0 text-3xl md:text-4xl">Page not found</h1>
      <p className="m-0 text-muted">There is no page at <code className="rounded bg-surface-2 px-1.5 py-0.5 text-sm text-ink">{pathname}</code>. It may have moved or never existed.</p>
      <div className="mt-2 flex flex-wrap justify-center gap-3"><Button to="/" variant="primary" icon={Home}>Back to home</Button><Button to="/contact">Contact us</Button></div>
    </GlassPanel>
  </div>;
}
