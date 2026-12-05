import React from 'react';
import './NeuTabs.css';

/* ==========================================================================
   NeuTabs — AI Club Website
   A neumorphic tabs component
   ========================================================================== */

export const NeuTabsProps = {
  /** Currently active tab key */
  active: string,
  /** Callback invoked when a tab is selected */
  onSelect: (tab: string) => void,
  /** React nodes representing the tabs */
  children: React.ReactNode,
  /** Additional CSS class name(s) */
  className?: string,
};

/* ==========================================================================
   NeuTabs — RENDER
   ========================================================================== */

export const NeuTabs: React.FC = ({
  active = 'overview',
  onSelect,
  children,
  className,
}) => {
  const tabs = React.Children.toArray(children).map((child) => {
    return {
      key: child.props?.value || child.props?.name || child.props?.to || 'overview',
      label: child.props?.label || child.props?.children,
    };
  });

  return (
    <div className="neumorphic-tabs">
      <div className="neumorphic-tabs-header">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            className={`neumorphic-tabs-item ${tab.key === active ? 'active' : ''}`}
            onClick={() => onSelect && onSelect(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div className="neumorphic-tabs-content">
        {React.Children.map(children, (child) => child)}
      </div>
    </div>
  );
};

/* ==========================================================================
   NeuTabs — CSS
   ========================================================================== */

export default NeuTabs.CSS = `
.neumorphic-tabs {
  --tab-height: 40px;
  --tab-body-padding: var(--spacing-2);
}

.neumorphic-tabs-header {
  display: flex;
  background: var(--surface-2);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md) var(--radius-md) 0 0;
  padding: var(--spacing-1);
  overflow: hidden;
}

.neumorphic-tabs-item {
  flex: 1;
  padding: var(--spacing-1) 0;
  border-radius: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: 500;
  border: none;
  cursor: pointer;
  transition: color 0.2s var(--easing-expo-out);
}

.neumorphic-tabs-item:hover {
  color: var(--accent-cyan);
}

.neumorphic-tabs-item.active {
  color: var(--text-primary);
  border-bottom: 2px solid var(--accent-cyan);
}

.neumorphic-tabs-content {
  padding: var(--spacing-3) var(--spacing-4);
  background: var(--surface-2);
  border: 1px solid var(--border-glass);
  border-radius: 0 var(--radius-md) var(--radius-md);
}
EOF\n"