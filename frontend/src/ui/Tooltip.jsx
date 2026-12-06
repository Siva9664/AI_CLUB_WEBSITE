import { cloneElement, useId, useState } from 'react';
import { cx } from './cx';

/** Tooltip shown on hover and keyboard focus; dismissible with Escape. */
export function Tooltip({ label, children, placement = 'top' }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const trigger = cloneElement(children, { 'aria-describedby': open ? id : undefined });
  return <span className="ui-tooltip-wrap" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}>
    {trigger}
    {open && <span role="tooltip" id={id} className={cx('ui-tooltip', placement === 'bottom' && 'ui-tooltip--bottom')}>{label}</span>}
  </span>;
}
