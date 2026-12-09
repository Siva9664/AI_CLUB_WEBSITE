import { useEffect } from 'react';

function setMeta(attribute, key, value) {
  let element = document.head.querySelector(`meta[${attribute}="${key}"]`);
  const created = !element;
  if (!element) {
    element = document.createElement('meta');
    element.setAttribute(attribute, key);
    element.dataset.pageMeta = 'true';
    document.head.append(element);
  }
  const previous = element.getAttribute('content');
  element.setAttribute('content', value);
  return () => { if (created) element.remove(); else if (previous !== null) element.setAttribute('content', previous); };
}

/**
 * Title, description, canonical link, Open Graph tags, robots and optional JSON-LD for the current page; everything
 * is restored when the page unmounts. ``noindex`` keeps portal pages out of search engines.
 */
export function useDocumentMeta({ title, description, path, type = 'website', jsonLd = null, noindex = false, enabled = true }) {
  const ld = jsonLd ? JSON.stringify(jsonLd) : '';
  useEffect(() => {
    if (!enabled || !title) return undefined;
    const undo = [];
    const previousTitle = document.title;
    document.title = title;
    const url = path ? new URL(path, window.location.origin).href : window.location.href;
    if (description) undo.push(setMeta('name', 'description', description), setMeta('property', 'og:description', description));
    undo.push(setMeta('property', 'og:title', title), setMeta('property', 'og:type', type), setMeta('property', 'og:url', url));
    if (noindex) undo.push(setMeta('name', 'robots', 'noindex, nofollow'));
    let canonical = null;
    if (!noindex) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      canonical.href = url;
      document.head.append(canonical);
    }
    let script = null;
    if (ld) {
      script = document.createElement('script');
      script.type = 'application/ld+json';
      script.textContent = ld.replace(/</g, '\\u003c');
      document.head.append(script);
    }
    return () => {
      document.title = previousTitle;
      undo.reverse().forEach((restore) => restore());
      canonical?.remove();
      script?.remove();
    };
  }, [enabled, title, description, path, type, ld, noindex]);
}
