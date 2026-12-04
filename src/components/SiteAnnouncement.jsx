import { Megaphone } from 'lucide-react';
import { usePublishedContent,usePublicSettings } from '../lib/useCms';

export default function SiteAnnouncement() {
  const settings = usePublicSettings();
  const {items}=usePublishedContent({page:'home',type:'announcement'});
  const entry=items[0];
  const text=entry?.body||entry?.excerpt||entry?.title||settings['announcement.text'];
  if (!text || (!entry&&!settings['announcement.enabled'])) return null;
  return <div className="site-announcement"><Megaphone size={14}/><span>{text}</span></div>;
}
