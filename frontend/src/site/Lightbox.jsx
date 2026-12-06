import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { safeUrl } from '../lib/apiV1';
import { Modal } from '../ui';
import { OutboundLink } from './ExternalLink';
import { formatDate, hostOf } from './format';
import { itemThumbnail } from './gallery-utils';

function Media({ item }) {
  const url = safeUrl(item.url);
  if (item.media_type === 'photo' && url) {
    return <img src={url} alt={item.alt_text || item.title || ''} className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-xl object-contain" />;
  }
  if (item.media_type === 'video' && url) {
    return <video src={url} poster={itemThumbnail(item) || undefined} controls preload="metadata" className="mx-auto max-h-[70dvh] w-full rounded-xl bg-black" aria-label={item.alt_text || item.title}>
      <track kind="captions" />
    </video>;
  }
  const external = safeUrl(item.external_url) || url;
  const thumb = itemThumbnail(item);
  return <div className="grid justify-items-center gap-4 rounded-xl bg-surface-2 p-8 text-center">
    {thumb && <img src={thumb} alt={item.alt_text || ''} className="max-h-[50dvh] w-auto max-w-full rounded-lg object-contain" />}
    {external ? <OutboundLink href={external} className="ui-btn ui-btn--primary">Watch on {hostOf(external) || 'the video site'}</OutboundLink> : <p className="m-0 text-muted">This video is not available.</p>}
  </div>;
}

/** Accessible media preview with previous/next (buttons and arrow keys). */
export function Lightbox({ items, index, onClose, onIndex }) {
  const item = index === null || index === undefined ? null : items[index];
  const count = items.length;

  useEffect(() => {
    if (!item) return undefined;
    const onKey = (event) => {
      if (event.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'VIDEO'].includes(event.target.tagName)) return;
      if (event.key === 'ArrowRight' && count > 1) onIndex((index + 1) % count);
      if (event.key === 'ArrowLeft' && count > 1) onIndex((index - 1 + count) % count);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [item, index, count, onIndex]);

  if (!item) return null;
  return <Modal open onClose={onClose} title={item.title || item.alt_text || 'Gallery item'} description={count > 1 ? `Item ${index + 1} of ${count}. Use the left and right arrow keys to browse.` : undefined} size="wide">
    <div className="grid gap-4">
      <Media item={item} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-w-2xl text-sm">
          {item.caption && <p className="m-0 text-ink">{item.caption}</p>}
          <p className="m-0 mt-1 text-subtle">
            {[item.event_date && formatDate(item.event_date), item.credit && `Credit: ${item.credit}`].filter(Boolean).join(' · ')}
          </p>
          {item.album_slug && <Link className="mt-1 inline-block font-semibold text-link" to={`/gallery?album=${encodeURIComponent(item.album_slug)}`} onClick={onClose}>View album</Link>}
        </div>
        {count > 1 && <div className="flex gap-2">
          <button type="button" className="ui-icon-btn" onClick={() => onIndex((index - 1 + count) % count)} aria-label="Previous item"><ChevronLeft size={18} aria-hidden="true" /></button>
          <button type="button" className="ui-icon-btn" onClick={() => onIndex((index + 1) % count)} aria-label="Next item"><ChevronRight size={18} aria-hidden="true" /></button>
        </div>}
      </div>
    </div>
  </Modal>;
}
