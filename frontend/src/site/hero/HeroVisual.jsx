import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useTheme } from '../../context/useTheme';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { usePrefersReducedMotion } from '../../lib/usePrefersReducedMotion';
import { cx, ErrorBoundary } from '../../ui';
import NeuralFallback from './NeuralFallback';
import { hasWebGL } from './network-layout';

const NeuralScene = lazy(() => import('./NeuralScene'));

function useDocumentVisible() {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

/**
 * Hero network visual. The static SVG paints immediately; the WebGL scene is
 * fetched after first paint (idle) and only when motion is allowed and WebGL
 * exists. Rendering pauses when the hero is off-screen or the tab is hidden.
 */
export default function HeroVisual({ className }) {
  const { theme } = useTheme();
  const reduced = usePrefersReducedMotion();
  const mobile = useMediaQuery('(max-width: 767px)');
  const pageVisible = useDocumentVisible();
  const ref = useRef(null);
  const [inView, setInView] = useState(true);
  const [webgl] = useState(hasWebGL);
  const [load, setLoad] = useState(false);
  const [ready, setReady] = useState(false);
  // If the 3D scene throws (or its chunk fails to load) the static poster stays in place.
  const [failed, setFailed] = useState(false);
  const enabled = webgl && !reduced && !failed;

  useEffect(() => {
    if (!enabled) return undefined;
    const start = () => setLoad(true);
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(start, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(start, 400);
    return () => window.clearTimeout(id);
  }, [enabled]);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { rootMargin: '80px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const show3d = enabled && load;
  return <div ref={ref} className={cx('hero-visual', className)} data-mode={show3d && ready ? 'webgl' : 'static'} aria-hidden="true">
    <NeuralFallback className={cx('absolute inset-0 h-full w-full transition-opacity duration-700', show3d && ready && 'opacity-0')} />
    {show3d && <ErrorBoundary fallback={null} onError={() => { setReady(false); setFailed(true); }}>
      <Suspense fallback={null}>
        <NeuralScene active={inView && pageVisible} theme={theme} mobile={mobile} onReady={() => setReady(true)} />
      </Suspense>
    </ErrorBoundary>}
  </div>;
}
