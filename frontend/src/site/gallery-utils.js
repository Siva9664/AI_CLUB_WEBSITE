import { safeUrl } from '../lib/apiV1';

export function itemThumbnail(item) {
  return safeUrl(item.thumbnail_url) || (item.media_type === 'photo' ? safeUrl(item.url) : null);
}
