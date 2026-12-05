import React from 'react';
import './NeuToggle.css';

/* ==========================================================================
   NeuToggle — AI Club Website
   A neumorphic toggle/switch component
   ========================================================================== */

const NeuToggleProps = {
  checked: boolean,
  onChange: (checked: boolean) => void,
  disabled: boolean,
  size: 'sm' | 'md',
  className: string,
  children: React.ReactNode,
}

/* ==========================================================================
   NeuToggle — RENDER
   ========================================================================== */

export const NeuToggle: React.FC<NeuToggleProps> = ({
  checked = false,
  onChange,
  disabled,
  size = 'md',
  className,
  children,
}) => {
  const toggleSize = size === 'sm' ? 'height: 24px; width: 40px;' : 'height: 32px; width: 56px;';

  return (
    <div
      className="neumorphic-toggle"
      style={toggleSize}
      onClick={() => onChange && onChange(!checked)}
      disabled={disabled}
    >
      <span
        className="neumorphic-toggle-track"
        style={{
          background: checked ? 'var(--accent-cyan)' : 'var(--surface-2)',
        }
      }
      />
      <span
        className="neumorphic-toggle-thumb"
        style={{
          background: checked ? 'var(--background)' : 'var(--surface-2)',
          left: checked ? 'calc(100% - 20px)' : '4px',
          width: '16px',
          height: '16px',
        }
      />
    </div>
  );
};

/* ==========================================================================
   NeuToggle — CSS
   ========================================================================== */

export default NeuToggle.CSS = `
.neumorphic-toggle {
  position: relative;
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-full);
  background: var(--surface-2);
  box-shadow: var(--neumoshadow);
  cursor: pointer;
  transition: var(--duration-normal) var(--easing-expo-out);
}

.neumorphic-toggle .neumorphic-toggle-track {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-full);
  transition: background 0.2s var(--easing-expo-out);
}

.neumorphic-toggle .neumorphic-toggle-thumb {
  position: absolute;
  top: 2px;
  left: 4px;
  width: 16px;
  height: 16px;
  border-radius: var(--radius-full);
  background: var(--surface-2);
  transition: left 0.2s var(--easing-expo-out), background 0.2s var(--easing-expo-out);
}

.neumorphic-toggle:active .neumorphic-toggle-thumb {
  left: calc(100% - 20px);
}

.neumorphic-toggle:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .neumorphic-toggle {
    transition: none !important;
  }
}
EOF\n"