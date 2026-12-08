import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import ChatWidget from '../chat/ChatWidget';
import { useCardTilt } from '../ui';
import Footer from './Footer';
import Navbar from './Navbar';

function ScrollReset() {
  const { pathname, hash } = useLocation();
  useEffect(() => { if (!hash) window.scrollTo({ top: 0, behavior: 'auto' }); }, [pathname, hash]);
  return null;
}

/** Public marketing chrome: skip link, sticky navbar, footer and the assistant. */
export default function SiteLayout() {
  useCardTilt();
  const { pathname } = useLocation();
  return <>
    <a href="#main-content" className="skip-link">Skip to main content</a>
    <div className="lab-backdrop" aria-hidden="true" />
    <ScrollReset />
    <Navbar />
    <main id="main-content" tabIndex={-1} className="outline-none">
      {/* Fade/slide in on each route change (none under reduced motion). */}
      <div key={pathname} className="page-enter"><Outlet /></div>
    </main>
    <Footer />
    <ChatWidget />
  </>;
}
