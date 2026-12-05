import React, { useState, useRef } from 'react';
import './Toast.css';

/* ==========================================================================
   Toast — AI Club Website
   A toast notification component for transient messages
   ========================================================================== */

const ToastProps = {
  message: string,
  type: 'success' | 'error' | 'warning' | 'info',
  duration: number,
  closable: boolean,
}

/* ==========================================================================
   Toast — RENDER
   ========================================================================== */

export const Toast: React.FC = ({
  message,
  type = 'info',
  duration = 5000,
  closable = true,
}) => {
  const [isVisible, setVisible] = useState(true);
  const ref = useRef<HTMLDivElement>(null);

  useState(() => {
    const timeout = setTimeout(() => setVisible(false), duration);
    return () => clearTimeout(timeout);
  });

  const typeStyles = {
    success: { borderColor: 'var(--success)', background: 'rgba(var(--success), 0.1)' },
    error: { borderColor: 'var(--error)', background: 'rgba(var(--error), 0.1)' },
    warning: { borderColor: 'var(--warning)', background: 'rgba(var(--warning), 0.1)' },
    info: { borderColor: var(--accent-cyan), background: 'rgba(var(--accent-cyan), 0.1)' },
  }[type];

  return isVisible ? (
    <div
      ref={ref}
      className="toast"
      role="alert"
      aria-live="polite"
      style={typeStyles}
    >
      <div className="toast-content">
        <span className="toast-icon">
          {type === 'success' ? '✓' : type === 'error' ? '✗' : type === 'warning' ? '!' : 'ℹ'}
        </span>
        <span className="toast-message">{message}</span>
        {closable && (
          <button
            className="toast-close"
            onClick={() => setVisible(false)}
            aria-label="Close toast"
          >
            ×
          </button>
        )}
      </div>
    </div>
  ) : null;
};

/* ==========================================================================
   Toast — RENDER
   ========================================================================== */

export default Toast.CSS = `
/* Toast container */
.toast {
  position: fixed;
  inset: auto;
  right: var(--spacing-4);
  bottom: var(--spacing-4);
  background: var(--surface-2);
  backdrop-filter: var(--glass-blur) var(--glass-saturate);
  -webkit-backdrop-filter: var(--glass-blur) var(--glass-saturate);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  padding: var(--spacing-3) var(--spacing-4);
  box-shadow: var(--elevation-glass-3);
  color: var(--text-primary);
  z-index: var(--z-toast);
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  transition: var(--duration-normal) var(--easing-expo-out);
  box-shadow: var(--elevation-glass-3);
  width: calc(280px + 100vw - 100%);
  max-width: 320px;
}

/* Toast visible */
.toast.visible {
  animation: toast-in 0.3s var(--easing-expo-out);
}

@keyframes toast-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* Toast close button */
.toast-close {
  margin-left: var(--spacing-3);
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-lg);
  cursor: pointer;
  padding: var(--spacing-1);
}

.toast-close:hover {
  color: var(--accent-cyan);
}

/* Toast types */
.toast.success {
  border-color: var(--success);
}

.toast.error {
  border-color: var(--error);
}

.toast.warning {
  border-color: var(--warning);
}

.toast.info {
  border-color: var(--accent-cyan);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .toast {
    transition: none !important;
  }
  .toast.visible {
    animation: none !important;
  }
}
EOF\n"