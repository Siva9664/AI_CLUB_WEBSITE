import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useFocusTrap } from './useFocusTrap';
import { cx } from './cx';

/** Modal dialog with focus trap, Escape to close and focus restoration. */
export function Modal({ open, onClose, title, description, children, footer, size = 'md', initialFocusRef, className, hideTitle = false, labelledBy }) {
  if (!open) return null;
  return createPortal(<ModalBody {...{ onClose, title, description, children, footer, size, initialFocusRef, className, hideTitle, labelledBy }} />, document.body);
}

function ModalBody({ onClose, title, description, children, footer, size, initialFocusRef, className, hideTitle, labelledBy }) {
  const ref = useRef(null);
  const id = useId();
  useFocusTrap(ref, { onEscape: onClose, initialFocusRef });
  return <>
    <div className="ui-scrim" onClick={onClose} aria-hidden="true" />
    <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={labelledBy || `${id}-title`} aria-describedby={description ? `${id}-desc` : undefined} tabIndex={-1} className={cx('ui-dialog', size === 'wide' && 'ui-dialog--wide', size === 'full' && 'ui-dialog--full', className)}>
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className={hideTitle ? 'sr-only' : 'min-w-0'}>
          <h2 id={`${id}-title`} className="m-0 text-xl">{title}</h2>
          {description && <p id={`${id}-desc`} className="mt-1 mb-0 text-sm text-muted">{description}</p>}
        </div>
        <button type="button" className="ui-icon-btn ui-icon-btn--sm ml-auto" onClick={onClose} aria-label="Close dialog"><X size={16} aria-hidden="true" /></button>
      </div>
      {children}
      {footer && <div className="mt-6 flex flex-wrap justify-end gap-3">{footer}</div>}
    </div>
  </>;
}

export { Modal as Dialog };
