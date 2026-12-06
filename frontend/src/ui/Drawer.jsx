import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useFocusTrap } from './useFocusTrap';
import { cx } from './cx';

/** Off-canvas dialog used for mobile navigation. */
export function Drawer({ open, onClose, title, side = 'right', children, id, className }) {
  if (!open) return null;
  return createPortal(<DrawerBody {...{ onClose, title, side, children, id, className }} />, document.body);
}

function DrawerBody({ onClose, title, side, children, id, className }) {
  const ref = useRef(null);
  const autoId = useId();
  useFocusTrap(ref, { onEscape: onClose });
  return <>
    <div className="ui-scrim" onClick={onClose} aria-hidden="true" />
    <div ref={ref} id={id} role="dialog" aria-modal="true" aria-labelledby={`${autoId}-title`} tabIndex={-1} className={cx('ui-drawer', side === 'left' ? 'ui-drawer--left' : 'ui-drawer--right', className)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={`${autoId}-title`} className="m-0 text-base font-semibold text-muted">{title}</h2>
        <button type="button" className="ui-icon-btn ui-icon-btn--sm" onClick={onClose} aria-label="Close menu"><X size={16} aria-hidden="true" /></button>
      </div>
      {children}
    </div>
  </>;
}
