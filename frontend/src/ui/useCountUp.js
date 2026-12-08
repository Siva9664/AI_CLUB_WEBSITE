import { useEffect, useRef, useState } from 'react';

const easeOut = (t) => 1 - (1 - t) ** 3;

/**
 * Counts from 0 to `target` once the element scrolls into view (about 0.9 s, ease-out). Reduced motion, a missing
 * IntersectionObserver or a non-numeric target show the final value at once, so the real number is never hidden.
 */
export function useCountUp(target, { duration = 900 } = {}) {
  const ref = useRef(null);
  const numeric = typeof target === 'number' && Number.isFinite(target);
  const instant = !numeric || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined'
    || Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const [value, setValue] = useState(instant ? target : 0);
  useEffect(() => {
    const node = ref.current;
    if (instant || !node) return undefined;
    let frame = 0;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        setValue(Math.round(target * easeOut(t)));
        if (t < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    }, { threshold: 0.4 });
    observer.observe(node);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [target, duration, instant]);
  return [ref, instant ? target : value];
}
