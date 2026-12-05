import React from 'react';
import './Skeleton.css';

/* ==========================================================================
   Skeleton — AI Club Website
   A skeleton loader component for placeholders
   ========================================================================== */

const SkeletonProps = {
  width: string | number,
  height: string | number,
  rounds: boolean,
  animated: boolean,
  className: string,
  children: React.ReactNode,
}

/* ==========================================================================
   Skeleton — RENDER
   ========================================================================== */

export const Skeleton: React.FC<SkeletonProps> = ({
  width = '100%',
  height = '1rem',
  rounds = false,
  animated = true,
  className,
  children,
}) => {
  const baseClass = 'skeleton';

  return (
    <div
      className={`skeleton ${className}`}
      style={{
        width: width,
        height: typeof height === 'number' ? `${height}rem` : height,
      }}
    >
      {children || (
        <div className="skeleton-items">
          {animated && (
            <div
              className={`skeleton-item${rounds ? ' rounds' : ''}`}
              style={{
                width: '40%',
                marginBottom: 'var(--spacing-1)',
                animation: 'skeleton-pulse 1.5s var(--easing-expo-out) infinite',
              }}
            />
          )}
          {(!rounds || rounds) && (
            <>
              <div
                className={`skeleton-item${!rounds ? ' square' : ''}`}
                style={{
                  width: '60%',
                  height: 'var(--spacing-1)',
                  marginBottom: 'var(--spacing-1)',
                  animation: 'skeleton-pulse 1.5s var(--easing-expo-out) infinite',
                }}
              />
              <div
                className={`skeleton-item${!rounds ? ' square' : ''}`}
                style={{
                  width: '80%',
                  height: 'var(--spacing-0.5)',
                  marginBottom: 'var(--spacing-1)',
                  animation: 'skeleton-pulse 1.5s var(--easing-expo-out) infinite',
                }}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
};

/* ==========================================================================
   Skeleton — CSS
   ========================================================================== */

export default Skeleton.CSS = `
.skeleton {
  background: var(--surface-2);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.skeleton.items {
  display: flex;
  gap: var(--spacing-2);
}

.skeleton-item {
  background: var(--surface-3);
  border-radius: var(--radius-sm);
  animation: skeleton-pulse 1.5s var(--easing-expo-out) infinite;
  @keyframes skeleton-pulse {
    0% {
      opacity: 1;
    }
    50% {
      opacity: 0.5;
    }
    100% {
      opacity: 1;
    }
  }
}

.skeleton-rounds {
  border-radius: var(--radius-full);
}

.skeleton-square {
  border-radius: var(--radius-sm);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .skeleton-item {
    animation: none !important;
    opacity: 1 !important;
  }
}
`;