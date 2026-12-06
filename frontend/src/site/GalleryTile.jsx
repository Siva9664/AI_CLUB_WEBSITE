import { Film, PlayCircle } from 'lucide-react';
import { itemThumbnail } from './gallery-utils';
import { cx } from '../ui';


/** Square-ish thumbnail button for a GalleryItem; dimensions reserved to avoid layout shift. */
export function GalleryTile({ item, onOpen, className }) {
  const thumb = itemThumbnail(item);
  const video = item.media_type !== 'photo';
  return <button type="button" onClick={onOpen} className={cx('gallery-tile group', className)} aria-label={`${video ? 'Play video' : 'View photo'}: ${item.title || item.alt_text || 'gallery item'}`}>
    {thumb ? <img src={thumb} alt={item.alt_text || ''} width="480" height="360" loading="lazy" decoding="async" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
      : <span className="grid h-full w-full place-items-center text-subtle" aria-hidden="true"><Film size={28} /></span>}
    {video && <span className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white" aria-hidden="true"><PlayCircle size={18} /></span>}
    {item.title && <span className="gallery-tile__caption">{item.title}</span>}
  </button>;
}
