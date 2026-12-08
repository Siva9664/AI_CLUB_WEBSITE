import { Suspense, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { cx } from '../ui/cx';
import { sceneTier } from './capabilities';
import { useDocumentVisible, useInView } from './visibility';

/**
 * Every 3D or shader scene goes through this gate:
 * - the static `poster` paints first and stays underneath (and is all that shows for tier 'off': reduced motion,
 *   no WebGL2, Data Saver or a weak device);
 * - the scene module (`Scene`, a React.lazy component) is requested only after first paint, when the browser is idle
 *   and the gate is near the viewport, so 3D code is never part of the entry bundle;
 * - `active` is false when the gate is off-screen or the tab is hidden: scenes stop their render loop;
 * - an error boundary replaces a failing scene (lost context, shader error, chunk load failure) with the poster.
 */
export function SceneGate({ Scene, poster, className, sceneProps, label, rootMargin = '120px', tier: forcedTier }) {
  const ref = useRef(null);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const narrow = useMediaQuery('(max-width: 767px)');
  const coarse = useMediaQuery('(hover: none), (pointer: coarse)');
  const pageVisible = useDocumentVisible();
  const inView = useInView(ref, rootMargin);
  const [tier] = useState(() => forcedTier || sceneTier());
  const effectiveTier = reduced ? 'off' : tier === 'high' && (narrow || coarse) ? 'low' : tier;
  const [idle, setIdle] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const enabled = effectiveTier !== 'off' && !failed;

  useEffect(() => {
    if (!enabled || idle) return undefined;
    const start = () => setIdle(true);
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(start, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(start, 400);
    return () => window.clearTimeout(id);
  }, [enabled, idle]);

  // Once requested, the scene stays mounted (paused via `active`) instead of being torn down when scrolled away.
  const [requested, setRequested] = useState(false);
  if (enabled && idle && inView && !requested) setRequested(true);

  const live = enabled && requested;
  return <div ref={ref} className={cx('scene-gate', className)} data-mode={live && ready ? 'webgl' : 'static'} data-tier={effectiveTier} aria-hidden={label ? undefined : 'true'} role={label ? 'img' : undefined} aria-label={label}>
    <div className={cx('scene-gate__poster', live && ready && 'is-hidden')}>{poster}</div>
    {live && <ErrorBoundary fallback={null} onError={() => { setReady(false); setFailed(true); }}>
      <Suspense fallback={null}>
        <Scene {...sceneProps} tier={effectiveTier} active={inView && pageVisible} onReady={() => setReady(true)} />
      </Suspense>
    </ErrorBoundary>}
  </div>;
}
