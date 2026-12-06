import { useEffect } from 'react';

const MAX_DEGREES = 3;

/**
 * Slight 3D tilt for interactive cards (`.ui-card--interactive`) that follows a mouse pointer.
 * One delegated listener for the whole page; skipped for touch pointers and when the visitor prefers
 * reduced motion. The tilt is written to CSS custom properties that the stylesheet applies.
 */
export function useCardTilt(enabled = true) {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) return undefined;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    let card = null;
    let frame = 0;
    const reset = (target) => { target?.style.removeProperty('--tilt-x'); target?.style.removeProperty('--tilt-y'); };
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
