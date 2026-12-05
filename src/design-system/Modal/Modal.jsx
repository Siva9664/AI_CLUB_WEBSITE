import React from 'react';
import './Modal.css';

/* ==========================================================================
   Modal — AI Club Website
   A glassmorphism-styled modal dialog component
   ========================================================================== */

export const ModalProps = {
  /** Whether the modal is open */
  isOpen: boolean,
  /** Callback invoked when the modal is closed */
  onClose: function() {},
  /** React nodes to display inside the modal */
  children: React.ReactNode,
  /** Optional modal title */
  title: string,
  /** Modal size: 'sm', 'md', or 'lg' */
  size?: 'sm' | 'md' | 'lg',
  /** Whether pressing Escape closes the modal */
  canEscapeKey: boolean,
  /** Whether to display a backdrop overlay */
  showOverlay: boolean,
};

/* ==========================================================================
   Modal — RENDER
   ========================================================================== */

export const Modal: React.FC = ({
  isOpen,
  onClose,
  children,
  title,
  size = 'md',
  canEscapeKey = true,
  showOverlay = true,
}) => {
  const sizeStyles = {
    sm: 'max-width: 400px;',
    md: 'max-width: 600px;',
    lg: 'max-width: 800px;',
  }[size];

  return isOpen ? (
    <div
      className="modal-backdrop"
      onClick={showOverlay ? onClose : undefined}
      onKeyDown={canEscapeKey && event.key === 'Escape' ? onClose : undefined}
    >
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        {title && (
          <div className="modal-header">
            <span className="modal-title">{title}</span>
            <button
              className="modal-close"
              onClick={onClose}
              aria-label="Close modal"
            >
              ×
            </button>
          </div>
        )}
        <div className="modal-body">{children}</div>
      </div>
    </div>
  ) : null;
};

/* ==========================================================================
   Modal — CSS
   ========================================================================== */

export default Modal.CSS = `
/* Modal backdrop */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: var(--z-modal);
  opacity: 0;
  transition: opacity 0.2s var(--easing-expo-out);
}

.modal-backdrop.open {
  opacity: 1;
}

.modal-content {
  background: var(--surface-2);
  backdrop-filter: var(--glass-blur) var(--glass-saturate);
  -webkit-backdrop-filter: var(--glass-blur) var(--glass-saturate);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-lg);
  width: 100%;
  max-width: var(--max-width-md);
  max-width: calc(var(--max-width-md));
  max-height: 90vh;
  overflow-y: auto;
  animation: modal-enter 0.2s var(--easing-expo-out);
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-3) var(--spacing-4);
  border-bottom: 1px solid var(--border-glass);
}

.modal-title {
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--text-primary);
}

.modal-close {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-lg);
  cursor: pointer;
  padding: var(--spacing-1);
}

.modal-close:hover {
  color: var(--accent-cyan);
}

.modal-body {
  padding: var(--spacing-4) var(--spacing-4);
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  padding: var(--spacing-3) var(--spacing-4);
  border-top: 1px solid var(--border-glass);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .modal-backdrop {
    transition: none !important;
  }
  .modal-content {
    animation: none !important;
  }
}

/* Modal sizes */
.modal-sm { max-width: 400px; }
.modal-md { max-width: 600px; }
.modal-lg { max-width: 800px; }
EOF\n"