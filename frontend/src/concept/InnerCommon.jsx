import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { safeExternalLinks,safeInternalLinks,usePublicSettings } from '../lib/useCms';
import './InnerPages.css';
import '../styles/UnifiedTheme.css';

const COPYRIGHT_YEAR = new Date().getFullYear();

export function ConceptFooter() {
  const settings=usePublicSettings();
  const clubName=typeof settings['club.name']==='string'&&settings['club.name'].trim()?settings['club.name'].trim():'AI CLUB';
  const links=safeInternalLinks(settings['footer.quickLinks'],[{label:'Home',to:'/'},{label:'Events',to:'/events'},{label:'Gallery',to:'/gallery'},{label:'Achievements',to:'/achievements'},{label:'Guests',to:'/guests'},{label:'About',to:'/about'},{label:'News',to:'/news'},{label:'Contact',to:'/contact'}]);
  const socials=safeExternalLinks(settings['footer.socialLinks']);
  const configuredLogo=typeof settings['branding.logo']==='string'?settings['branding.logo']:'';
  const logo=configuredLogo.startsWith('/')&&!configuredLogo.startsWith('//')?configuredLogo:'/ai-club-new-logo.png';
  const description=typeof settings['footer.description']==='string'&&settings['footer.description'].trim()?settings['footer.description'].trim():'Ideas, people and impact through responsible AI learning.';
  const copyright=typeof settings['footer.copyright']==='string'&&settings['footer.copyright'].trim()?settings['footer.copyright'].trim():`© ${COPYRIGHT_YEAR} ${clubName} · Sri Shakthi Institute of Engineering and Technology`;
  return <footer className="concept-footer">
    <div className="concept-wrap concept-footer__inner">
      <Link to="/" className="concept-footer__brand">
        <span className="concept-footer__symbol"><img src={logo} alt="" onError={event => { event.currentTarget.onerror = null; event.currentTarget.src = "/ai-club-emblem.png"; }}/></span>
        <span><strong>{clubName}</strong><small>Ideas. People. Impact.</small></span>
      </Link>
      <div className="concept-footer__links"><nav aria-label="Footer navigation">{links.map(link=><Link key={link.to} to={link.to}>{link.label}</Link>)}</nav>{socials.length>0&&<nav aria-label="Social links">{socials.map(link=><a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">{link.label}</a>)}</nav>}</div>
      <span className="concept-footer__note">{description}{settings['contact.email']&&<> · <a href={`mailto:${settings['contact.email']}`}>{settings['contact.email']}</a></>}</span>
      <span className="concept-footer__note">{copyright}</span>
    </div>
  </footer>;
}

export function ConceptCTA({ title = 'Good ideas grow together.', subtitle = 'Explore a community where curiosity becomes something real.' }) {
  return <section className="concept-cta concept-wrap">
    <div className="concept-cta__copy"><span className="concept-kicker">BE PART OF THE STORY</span><h2>{title}</h2><p>{subtitle}</p></div>
    <Link className="concept-button concept-button--solid" to="/login">Join AI Club <ArrowRight size={17}/></Link>
  </section>;
}

export function ConceptHeading({ kicker, children, description }) {
  return <div className="concept-section-head">
    <div><span className="concept-kicker">{kicker}</span><h2>{children}</h2></div>
    {description && <p>{description}</p>}
  </div>;
}
