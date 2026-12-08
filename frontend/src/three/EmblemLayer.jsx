import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../context/useTheme';
import { useMediaQuery } from '../lib/useMediaQuery';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { GlassIcon } from '../ui/GlassIcon';
import { sceneTier } from './capabilities';
import { EmblemContext, useEmblems } from './emblem-context';
import { useDocumentVisible } from './visibility';

const EmblemScene = lazy(() => import('./EmblemScene'));

/**
 * Provides the emblem registry and, on capable desktops, one shared canvas that draws every registered emblem
 * (drei <View> per slot). Phones, touch screens, weak devices, Data Saver and reduced motion keep the static glass
 * icons. The canvas renders only while at least one emblem is on screen and the tab is visible.
 */
export function EmblemProvider({ children }) {
  const { theme } = useTheme();
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const narrow = useMediaQuery('(max-width: 1023px)');
  const coarse = useMediaQuery('(hover: none), (pointer: coarse)');
  const pageVisible = useDocumentVisible();
  const [tier] = useState(() => sceneTier());
  const enabled = tier === 'high' && !reduced && !narrow && !coarse;
  const [slots, setSlots] = useState([]);
  const [visible, setVisible] = useState(() => new Set());
  const [idle, setIdle] = useState(false);
  const [live, setLive] = useState(false);
  const [failed, setFailed] = useState(false);
  const observer = useRef(null);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    observer.current = new IntersectionObserver((entries) => setVisible((previous) => {
      const next = new Set(previous);
      entries.forEach((entry) => (entry.isIntersecting ? next.add(entry.target) : next.delete(entry.target)));
      return next;
    }), { rootMargin: '80px' });
    slots.forEach((slot) => slot.ref.current && observer.current.observe(slot.ref.current));
    return () => observer.current?.disconnect();
  }, [slots]);

  useEffect(() => {
    if (!enabled || idle) return undefined;
    const start = () => setIdle(true);
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(start, { timeout: 2500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(start, 800);
    return () => window.clearTimeout(id);
  }, [enabled, idle]);

  const register = useCallback((slot) => {
    setSlots((previous) => [...previous.filter((item) => item.id !== slot.id), slot]);
    return () => setSlots((previous) => previous.filter((item) => item.id !== slot.id));
  }, []);
  const value = useMemo(() => ({ register, live: live && !failed }), [register, live, failed]);
  const show = enabled && idle && !failed && slots.length > 0;

  return <EmblemContext.Provider value={value}>
    {children}
    {show && <ErrorBoundary fallback={null} onError={() => { setLive(false); setFailed(true); }}>
      <Suspense fallback={null}>
        <EmblemScene slots={slots} theme={theme} tier="high" active={pageVisible && visible.size > 0} onReady={() => setLive(true)} />
      </Suspense>
    </ErrorBoundary>}
  </EmblemContext.Provider>;
}

/** A section's emblem slot: the glass icon is the poster; the 3D glyph replaces it when the shared canvas is live. */
export function SectionEmblem({ id, kind, icon, tone }) {
  const emblems = useEmblems();
  const ref = useRef(null);
  const register = emblems?.register;
  useEffect(() => (register ? register({ id, kind, ref }) : undefined), [register, id, kind]);
  return <span ref={ref} className="section-emblem" data-emblem={kind} data-live={emblems?.live ? 'true' : 'false'} aria-hidden="true">
    <span className="section-emblem__icon"><GlassIcon icon={icon} tone={tone} size="sm" /></span>
  </span>;
}
