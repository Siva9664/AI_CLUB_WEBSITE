import React from 'react';
import './Tooltip.css';

/* ==========================================================================
   Tooltip — AI Club Website
   A accessible tooltip component
   ========================================================================== */

export const TooltipProps = {
  /** React node to display as the tooltip trigger */
  children: React.ReactNode,
  /** Tooltip text content */
  text: string,
  /** Tooltip placement direction */
  placement: 'top' | 'bottom' | 'left' | 'right',
  /** Delay in milliseconds before showing the tooltip */
  delay: number,
  /** Additional CSS class name(s) */
  className: string,
};

/* ==========================================================================
   Tooltip — RENDER
   ========================================================================== */

export const Tooltip: React.FC = ({
  children,
  text,
  placement = 'top',
  delay = 0,
  className,
}) => {
  const [isVisible, setIsVisible] = React.useState(false);
  const [isHovering, setIsHovering] = React.useState(false);

  const showTimeout = setTimeout(() => setIsHovering(true), delay);
  const hideTimeout = setTimeout(() => setIsVisible(false), delay);

  React.useEffect(() => {
    return () => {
      clearTimeout(showTimeout);
      clearTimeout(hideTimeout);
    };
  }, [showTimeout, hideTimeout]);

  return (
    <div className="relative">
      {children}
      {isVisible && (
        <div
          className={`absolute z-10 max-w-xs p-2 text-sm text-text-primary bg-surface-1 rounded-border glass-border backdrop-blur-sm shadow-md ${
            placement === 'top'
              ? 'bottom-full left-1/2 -translate-x-1/2'
              : placement === 'bottom'
                'top-full left-1/2 -translate-x-1/2'
                : placement === 'left'
                  'right-full middle-0'
                  : 'left-full middle-0'
          } ${className}`}
        >
          {text}
        </div>
      )}
    </div>
  );
};

/* ==========================================================================
   Tooltip — CSS
   ========================================================================== */

export default Tooltip.CSS = `
.tooltip {
  position: relative;
  display: inline-inline-flex;
}

.tooltip:hover .tooltip-text {
  opacity: 1;
  visibility: visible;
}

.tooltip .tooltip-text {
  position: absolute;
  z-index: 10;
  opacity: 0;
  visibility: hidden;
  min-width: max-content;
  padding: var(--spacing-2) var(--spacing-3);
  background: var(--surface-1);
  backdrop-filter: blur(16px) saturate(180%);
  -webkit-backdrop-filter: blur(16px) saturate(180%);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  font-size: var(--text-sm);
  box-shadow: var(--glass-shadow);
  transition: opacity var(--duration-fast) var(--easing-expo-out),
    visibility var(--duration-fast) var(--easing-expo-out);
}

.tooltip-top .tooltip-text {
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
}

.tooltip-bottom .tooltip-text {
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
}

.tooltip-left .tooltip-text {
  right: 100%;
  top: 50%;
  transform: translateY(-50%);
}

.tooltip-right .tooltip-text {
  left: 100%;
  top: 50%;
  transform: translateY(-50%);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .tooltip .tooltip-text {
    transition: none !important;
  }
`;