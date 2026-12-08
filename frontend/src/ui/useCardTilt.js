import { useEffect } from 'react';

export const MAX_DEGREES = 6;

/**
 * 3D tilt (at most 6°) for interactive cards (`.ui-card--interactive`) that follows a mouse pointer, plus the
 * position of a light reflection (--glare-x/--glare-y). One delegated listener for the whole page; skipped for
 * touch pointers and when the visitor prefers reduced motion. Values go to CSS custom properties.
 */
export function useCardTilt(enabled = true) {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) return undefined;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    let card = null;
    let frame = 0;
    const reset = (target) => { ['--tilt-x', '--tilt-y', '--glare-x', '--glare-y'].forEach((name) => target?.style.removeProperty(name)); };
    const move = (event) => {
      if (motion.matches || !fine.matches || event.pointerType !== 'mouse') return;
      const next = event.target instanceof Element ? event.target.closest('.ui-card--interactive') : null;
      if (next !== card) { reset(card); card = next; }
      if (!card || frame) return;
      const { clientX, clientY } = event;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (!card) return;
        const rect = card.getBoundingClientRect();
        const x = (clientX - rect.left) / rect.width - 0.5;
        const y = (clientY - rect.top) / rect.height - 0.5;
        card.style.setProperty('--tilt-x', `${(x * MAX_DEGREES * 2).toFixed(2)}deg`);
        card.style.setProperty('--tilt-y', `${(-y * MAX_DEGREES * 2).toFixed(2)}deg`);
        card.style.setProperty('--glare-x', `${((x + 0.5) * 100).toFixed(1)}%`);
        card.style.setProperty('--glare-y', `${((y + 0.5) * 100).toFixed(1)}%`);
      });
    };
    const leave = () => { reset(card); card = null; };
    document.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      document.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', leave);
      if (frame) window.cancelAnimationFrame(frame);
      reset(card);
    };
  }, [enabled]);
}
