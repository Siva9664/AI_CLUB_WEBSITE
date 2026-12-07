import { useEffect, useRef, useState } from 'react';

const FOCUSABLE = 'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

export function focusableWithin(node) {
  if (!node) return [];
  return Array.from(node.querySelectorAll(FOCUSABLE)).filter((element) => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true');
}

/**
 * Traps keyboard focus inside `ref` while `active`, closes on Escape, locks
 * page scroll and restores focus to the previously focused element.
 */
export function useFocusTrap(ref, { active = true, onEscape, initialFocusRef, lockScroll = true } = {}) {
  const escapeRef = useRef(onEscape);
  useEffect(() => { escapeRef.current = onEscape; }, [onEscape]);
  // The element focused when the component first rendered: an `autoFocus` field inside the dialog takes focus
  // before the effect below runs, and focus must still return to the control that opened the dialog.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : document.activeElement));

  useEffect(() => {
    if (!active) return undefined;
    const node = ref.current;
    const previous = node && node.contains(document.activeElement) ? opener : document.activeElement;
    const first = initialFocusRef?.current || focusableWithin(node)[0] || node;
    first?.focus?.({ preventScroll: true });

    const onKeyDown = (event) => {
      if (event.key === 'Escape' && escapeRef.current) {
        event.stopPropagation();
        escapeRef.current(event);
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = focusableWithin(node);
      if (!items.length) { event.preventDefault(); node.focus(); return; }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === firstItem || !node.contains(document.activeElement))) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    const overflow = document.body.style.overflow;
    if (lockScroll) document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (lockScroll) document.body.style.overflow = overflow;
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [active, ref, initialFocusRef, lockScroll, opener]);
}
