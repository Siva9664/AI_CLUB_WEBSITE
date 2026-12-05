
import React from 'react';
import './NeuIconButton.css';

/* ==========================================================================
   NeuIconButton — AI Club Website
   A neumorphic icon button component
   ========================================================================== */

export const NeuIconButtonProps = {
  /** React node representing the icon to display inside the button */
  icon: React.ReactNode,
  /** Callback invoked when the button is clicked */
  onClick?: () => void,
  /** Visual variant of the button: 'primary', 'secondary', or 'ghost' */
  variant?: 'primary' | 'secondary' | 'ghost',
  /** Size of the button: 'sm', 'md', or 'lg' */
  size?: 'sm' | 'md' | 'lg',
  /** Whether the button should be disabled */
  disabled?: boolean,
  /** Additional CSS class name(s) to apply to the button */
  className?: string,
};

/* ==========================================================================
   NeuIconButton — RENDER
   ========================================================================== */

export const NeuIconButton: React.FC = ({
  icon,
  onClick,
  variant = 'primary',
  size = 'md',
  disabled,
  className,
}) => {
  const sizeStyles = {
    sm: 'w-8 h-8',
    md: 'w-10 h-10',
    lg: 'w-12 h-12',
  };

  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`neumorphic-icon-button ${variant} ${sizeStyles[size]} ${className}`}
      aria-label="Icon button"
    >
      {icon}
    </button>
  );
};

/* ==========================================================================
   NeuIconButton — CSS
   ========================================================================== */

export default NeuIconButton.CSS = `
.neumorphic-icon-button {
  padding: 0;
  border: none;
  border-radius: var(--radius-full);
  background: var(--surface);
  color: var(--text-primary);
  cursor: pointer;
  transition: var(--duration-fast) var(--easing-expo-out);
  flex-shrink: 0;
}

.neumorphic-icon-button:hover {
  box-shadow: var(--neumoshadow);
}

.neumorphic-icon-button:active {
  box-shadow: var(--depth-pressed);
  transform: translateY(2px);
}

.neumorphic-icon-button:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
}

.neumorphic-icon-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Variants */
.neumorphic-icon-button.variant-primary {
  background: var(--accent-cyan);
  color: var(--background);
}

.neumorphic-icon-button.variant-secondary {
  background: var(--surface-2);
  color: var(--text-primary);
}

.neumorphic-icon-button.variant-ghost {
  background: transparent;
  color: var(--text-primary);
  box-shadow: var(--neumoshadow);
}

/* Size presets */
.neumorphic-icon-button.sm { width: 32px; height: 32px; }
.neumorphic-icon-button.md { width: 40px; height: 40px; }
.neumorphic-icon-button.lg { width: 48px; height: 48px; }

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .neumorphic-icon-button {
    transition: none !important;
  }
}
`;