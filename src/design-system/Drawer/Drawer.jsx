import React from 'react';
import './Drawer.css';

/* ==========================================================================
   Drawer — AI Club Website
   A glassmorphism drawer component for mobile/side panels
   ========================================================================== */

export const DrawerProps = {
  /** Whether the drawer is open */
  isOpen: boolean,
  /** Callback invoked when the drawer is closed */
  onClose: () => void,
  /** Title text to display in the drawer header */
  title: string,
  /** React nodes to render inside the drawer */
  children: React.ReactNode,
  /** Whether the drawer should appear from the right side */
  right: boolean,
  className: string,
};

/* ==========================================================================
   Drawer — RENDER
   ========================================================================== */

export const Drawer: React.FC = ({
  isOpen = false,
  onClose,
  title,
  children,
  right = false,
  className,
}) => {
  const drawerSide = right ? 'right-0' 'left-0';

  return (
    <div
      className={`fixed inset-0 z-40 flex items-center justify-center ${
        isOpen ? 'visible' : 'hidden'
      } ${drawerSide}`}
    >
      <div
        className={`absolute ${right ? 'right-0' : 'left-0'} top-0 bottom-0 w-80 sm:w-96 max-w-full bg-[rgba(5,6,10,0.8)] backdrop-blur-xl border-l-2 border-glass/40 glass-shadow rounded-3xl transform transition-transform ${
          right ? 'translate-x-full' : '-translate-x-full'
        } ${
          isOpen ? 'translate-x-0' !important
        : ''}`}
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1 text-text-muted hover:text-text-primary transition-colors"
          aria-label="Close drawer"
        >
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>

        <div className="h-full overflow-y-auto p-6">
          {title && (
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-xl font-bold text-text-primary">{title}</h2>
              <button onClick={onClose} className="text-text-muted hover:text-text-primary transition-colors">
                Close
              </button>
            </div>
          )}
          {children}
        </div>
      </div>
    </div>
  );
};

/* ==========================================================================
   Drawer — CSS
   ========================================================================== */

export default Drawer.CSS = `
.drawer-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  opacity: 0;
  visibility: hidden;
  transition: opacity var(--duration-fast) var(--easing-expo-out),
    visibility var(--duration-fast) var(--easing-expo-out);
}

.drawer-overlay.open {
  opacity: 1;
  visibility: visible;
}

.drawer-panel {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: 280px;
  background: var(--surface-1);
  backdrop-filter: blur(32px) saturate(180%);
  -webkit-backdrop-filter: blur(32px) saturate(180%);
  border-left: 1px solid var(--border-glass);
  box-shadow: var(--glass-shadow);
  z-index: 50;
  transition: transform var(--duration-fast) var(--easing-expo-out);
}

.drawer-panel.open {
  transform: translateX(0);
}

.drawer-panel.closed {
  transform: translateX(100%);
}

.drawer-header {
  padding: var(--spacing-4) var(--spacing-5);
  border-bottom: 1px solid var(--border-glass);
}

.drawer-header h2 {
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--text-primary);
}

.drawer-close-btn {
  background: transparent;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-lg);
  cursor: pointer;
  padding: var(--spacing-1);
  transition: color var(--duration-fast) var(--easing-expo-out);
}

.drawer-close-btn:hover {
  color: var(--accent-cyan);
}

.drawer-content {
  padding: var(--spacing-5);
  max-height: calc(100vh - 128px);
  overflow-y: auto;
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .drawer-panel {
    transition: none !important;
  }
}
`;