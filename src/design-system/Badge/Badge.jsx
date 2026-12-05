import React from 'react';
import './Badge.css';

/* ==========================================================================
   Badge — AI Club Website
   A badge/label component for categorization
   ========================================================================== */

const BadgeProps = {
  text: string,
  variant: 'primary' | 'secondary' | 'success' | 'warning' | 'danger',
  pill: boolean,
  className: string,
}

/* ==========================================================================
   Badge — RENDER
   ========================================================================== */

export const Badge: React.FC = ({
  text,
  variant = 'primary',
  pill = false,
  className,
}) => {
  const variantStyles = {
    primary: 'bg-accent-cyan text-[var(--background)]',
    secondary: 'bg-surface-2 text-text-primary',
    success: 'bg-green-100 text-green-800',
    warning: 'bg-yellow-100 text-yellow-800',
    danger: 'bg-red-100 text-red-800',
  };

  return (
    <span className={`inline-flex items-center rounded ${pill ? 'px-2 py-1' : 'px-2'} ${
      variantStyles[variant]
    } ${className}`}>
      {text}
    </span>
  );
};

/* ==========================================================================
   Badge — CSS
   ========================================================================== */

export default Badge.CSS = `
.badge {
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 1;
}

.badge-pill {
  padding: var(--spacing-1) var(--spacing-2);
  border-radius: var(--radius-full);
}

.badge-primary {
  background: var(--accent-cyan);
  color: var(--background);
}

.badge-secondary {
  background: var(--surface-2);
  color: var(--text-primary);
}

.badge-success {
  background: var(--success);
  color: var(--success-foreground);
}

.badge-warning {
  background: var(--warning);
  color: var(--warning-foreground);
}

.badge-danger {
  background: var(--danger);
  color: var(--danger-foreground);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .badge {
    transition: none !important;
  }
}
`;