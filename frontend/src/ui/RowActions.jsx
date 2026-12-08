import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import { Button } from './Button';
import { cx } from './cx';

const MENU_WIDTH = 224;

/**
 * Table row actions: the most common action stays visible as a button and the rest open from a "⋯" menu,
 * so a row never carries more than two controls. The menu is rendered in a portal with fixed positioning,
 * so a scrolling table cannot clip it. Keyboard: arrows/Home/End move, Escape or Tab close and return focus.
 *
 * primary: { label, icon, onClick | to, ariaLabel } | null
 * items:   [{ label, icon, onClick | to, danger }] (falsy entries are skipped; `to` renders a link)
 */
export function RowActions({ subject, primary, items }) {
  const actions = items.filter(Boolean);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const trigger = useRef(null);
  const menu = useRef(null);
  const placedAt = useRef(null);
  const id = useId();

  const close = (focusTrigger = true) => { setOpen(false); setPosition(null); if (focusTrigger) trigger.current?.focus(); };

  // The menu stays invisible until it has been placed next to its button (measured in a layout effect).
  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    placedAt.current = { top: rect.top, left: rect.left };
    const height = menu.current?.offsetHeight || 0;
    const below = rect.bottom + 6 + height <= window.innerHeight;
    setPosition({
      top: below ? rect.bottom + 6 : Math.max(8, rect.top - 6 - height),
      left: Math.min(Math.max(8, rect.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8),
    });
  }, [open]);

  // Focus the first item only once the menu is in place, and without scrolling: focusing it while it was still
  // drawn off-screen could scroll the page, and any scroll closes the menu again.
  useEffect(() => {
    if (open && position) menu.current?.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [open, position]);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => {
      if (!menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(false);
    };
    const away = () => setOpen(false);
    // Only a scroll that really moves the button closes the menu. A text field scrolling its own content (a long
    // search term when it loses focus) does not, and neither does a scroll event that arrives just after the click
    // from a scroll that ended before it (the button is still where the menu was placed).
    const scrolled = (event) => {
      const target = event.target;
      const holdsButton = target === document || target === document.documentElement || target === document.body || target?.contains?.(trigger.current);
      if (!holdsButton) return;
      const rect = trigger.current?.getBoundingClientRect();
      const placed = placedAt.current;
      if (!rect || !placed || Math.abs(rect.top - placed.top) > 2 || Math.abs(rect.left - placed.left) > 2) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', away);
    window.addEventListener('scroll', scrolled, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', away);
      window.removeEventListener('scroll', scrolled, true);
    };
  }, [open]);

  function onKeyDown(event) {
    const entries = [...menu.current.querySelectorAll('[role="menuitem"]')];
    const index = entries.indexOf(document.activeElement);
    const move = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: entries.length - 1 }[event.key];
    if (move !== undefined) {
      event.preventDefault();
      entries[(move + entries.length) % entries.length]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      close(false);
    }
  }

  return <div className="row-actions">
    {primary && <Button size="sm" icon={primary.icon} aria-label={primary.ariaLabel} onClick={primary.onClick} to={primary.to}>{primary.label}</Button>}
    {actions.length > 0 && <button ref={trigger} type="button" className="ui-icon-btn ui-icon-btn--sm" aria-label={`More actions for ${subject}`}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => (open ? close() : setOpen(true))}>
      <MoreHorizontal size={16} aria-hidden="true" />
    </button>}
    {open && createPortal(<div ref={menu} id={id} role="menu" aria-label={`Actions for ${subject}`} className="ui-menu ui-glass"
      style={{ top: position?.top ?? 0, left: position?.left ?? 0, width: MENU_WIDTH, visibility: position ? 'visible' : 'hidden' }} onKeyDown={onKeyDown}>
      {actions.map(({ label, icon: Icon, onClick, to, danger }) => {
        const content = <>{Icon && <Icon size={16} aria-hidden="true" />}<span>{label}</span></>;
        const className = cx('ui-menu__item', danger && 'ui-menu__item--danger');
        return to
          ? <Link key={label} to={to} role="menuitem" tabIndex={-1} className={className} onClick={() => setOpen(false)}>{content}</Link>
          : <button key={label} type="button" role="menuitem" tabIndex={-1} className={className} onClick={() => { close(); onClick(); }}>{content}</button>;
      })}
    </div>, document.body)}
  </div>;
}
