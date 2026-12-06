import { Link } from 'react-router-dom';
import { ExternalLink, Mail, MapPin } from 'lucide-react';
import { CLUB_NAME, INSTITUTION, LOCATION } from '../config/brand';
import { safeUrl } from '../lib/apiV1';
import { Brand } from './Brand';
import { PUBLIC_NAV } from './nav-config';
import { useSite } from './site-context';

const YEAR = new Date().getFullYear();

export default function Footer() {
  const { site } = useSite();
  const email = site?.contact?.email;
  const socials = (site?.socials || []).map((item) => ({ ...item, url: safeUrl(item.url) })).filter((item) => item.url && item.platform);
  return <footer className="mt-24 border-t border-line bg-[color-mix(in_srgb,var(--bg-soft)_80%,transparent)]">
    <div className="site-container grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr]">
      <div className="grid content-start gap-4">
        <Brand subtitle="Sri Shakthi · Coimbatore" />
        <p className="m-0 max-w-sm text-sm text-muted">{INSTITUTION}</p>
        <p className="m-0 inline-flex items-center gap-2 text-sm text-muted"><MapPin size={15} aria-hidden="true" />{LOCATION}</p>
      </div>
      <nav aria-label="Footer">
        <h2 className="mb-3 mt-0 text-sm font-semibold uppercase tracking-[0.14em] text-subtle">Explore</h2>
        <ul className="m-0 grid list-none gap-2 p-0 text-sm">
          {PUBLIC_NAV.map((item) => <li key={item.to}><Link className="text-muted hover:text-ink" to={item.to}>{item.label}</Link></li>)}
          <li><Link className="text-muted hover:text-ink" to="/login">Member login</Link></li>
        </ul>
      </nav>
      {(email || socials.length > 0) && <div>
        <h2 className="mb-3 mt-0 text-sm font-semibold uppercase tracking-[0.14em] text-subtle">Connect</h2>
        <ul className="m-0 grid list-none gap-2 p-0 text-sm">
          {email && <li><a className="inline-flex items-center gap-2 text-muted hover:text-ink" href={`mailto:${email}`}><Mail size={15} aria-hidden="true" />{email}</a></li>}
          {socials.map((item) => <li key={item.url}><a className="inline-flex items-center gap-2 text-muted hover:text-ink" href={item.url} target="_blank" rel="noopener noreferrer">{item.platform}<ExternalLink size={13} aria-hidden="true" /><span className="sr-only">(opens in a new tab)</span></a></li>)}
        </ul>
      </div>}
    </div>
    <div className="border-t border-line">
      <div className="site-container flex flex-wrap items-center justify-between gap-2 py-5 text-xs text-subtle">
        <p className="m-0">© {YEAR} {CLUB_NAME}, {INSTITUTION}.</p>
        <p className="m-0">{LOCATION}</p>
      </div>
    </div>
  </footer>;
}
