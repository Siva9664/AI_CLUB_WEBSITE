import React from 'react';
import './EmptyState.css';

/* ==========================================================================
   EmptyState — AI Club Website
   An empty state component with illustration and action
   ========================================================================== */

export const EmptyStateProps = {
  /** React node to display as the empty state icon */
  icon?: React.ReactNode,
  /** Title text to display */
  title?: string,
  /** Description text to display */
  description?: string,
  /** Text for the action button */
  actionText?: string,
  /** Callback invoked when the action button is clicked */
  actionOnClick?: () => void,
  /** Additional CSS class name(s) */
  className?: string,
};

/* ==========================================================================
   EmptyState — RENDER
   ========================================================================== */

export const EmptyState: React.FC = ({
  icon,
  title = 'Nothing Here Yet',
  description = 'There is no content to display.',
  actionText = 'Try Again',
  actionOnClick,
  className,
}) => {
  return (
    <div className="empty-state glass-panel ${className}">
      {icon && <div className="empty-state-icon">{icon}</div>}
      <h2 className="empty-state-title text-2xl font-bold text-text-primary mb-2">
        {title}
      </h2>
      <p className="empty-state-description text-text-muted mb-6">
        {description}
      </p>
      {actionText && (
        <button
          onClick={actionOnClick}
          className="empty-state-action NeuButton variant-primary"
        >
          {actionText}
        </button>
      )}
    </div>
  );
};

/* ==========================================================================
   EmptyState — CSS
   ========================================================================== */

export default EmptyState.CSS = `
.empty-state {
  padding: var(--spacing-8) var(--spacing-4);
  text-align: center;
}

.empty-state-icon {
  width: 6rem;
  height: 6rem;
  margin: 0 auto var(--spacing-4);
  color: var(--accent-cyan);
}

.empty-state-title {
  font-size: var(--text-xl);
  font-weight: 600;
  color: var(--text-primary);
  margin-bottom: var(--spacing-2);
}

.empty-state-description {
  color: var(--text-muted);
  font-size: var(--text-sm);
  line-height: var(--line-height-relaxed);
  margin-bottom: var(--spacing-4);
}

.empty-state-action {
  margin-top: var(--spacing-3);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .empty-state {
    transition: none !important;
  }
}
`;