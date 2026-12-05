import React from 'react';
import './ErrorState.css';

/* ==========================================================================
   ErrorState — AI Club Website
   An error state component for 404/500 pages
   ========================================================================== */

const ErrorStateProps = {
  title: string,
  message: string,
  fallbackUrl: string,
  fallbackText: string,
  className: string,
  retryable: boolean,
  onRetry: () => void,
};

/* ==========================================================================
   ErrorState — RENDER
   ========================================================================== */

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Page Not Found',
  message = 'The page you are looking for does not exist.',
  fallbackUrl = '/',
  fallbackText = 'Go Home',
  className,
  retryable = false,
  onRetry,
}) => {
  return (
    <div className="error-state glass-panel ${className}">
      <div className="error-state-code text-6xl font-bold text-text-muted mb-4">
        404
      </div>
      <h2 className="error-state-title text-2xl font-bold text-text-primary mb-2">
        {title}
      </h2>
      <p className="error-state-message text-text-muted mb-6">
        {message}
      </p>
      {fallbackText && (
        <div className="error-state-footer">
          <a
            href={fallbackUrl}
            className="error-state-link NeuButton variant-secondary"
          >
            {fallbackText}
          </a>
        </div>
      )}
      {retryable && onRetry && (
        <div className="error-state-retry mt-6">
          <NeuButton variant="secondary" onClick={onRetry} size="sm">
            Retry
          </NeuButton>
        </div>
      )}
    </div>
  );
};

/* ==========================================================================
   ErrorState — CSS
   ========================================================================== */

export default ErrorState.CSS = `
.error-state {
  padding: var(--spacing-8) var(--spacing-4);
  text-align: center;
}

.error-state-code {
  font-size: var(--text-6xl);
  color: var(--surface-2);
}

.error-state-title {
  font-size: var(--text-xl);
  font-weight: 600;
  color: var(--text-primary);
  margin: var(--spacing-2) 0 var(--spacing-4);
}

.error-state-message {
  color: var(--text-muted);
  font-size: var(--text-sm);
  line-height: var(--line-height-relaxed);
}

.error-state-footer {
  margin-top: var(--spacing-4);
}

.error-state-link {
  margin-right: var(--spacing-2);
}

.error-state-retry {
  margin-top: var(--spacing-3);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .error-state {
    transition: none !important;
  }
}
`;