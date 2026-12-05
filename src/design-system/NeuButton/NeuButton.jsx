import React from 'react';
import './NeuButton.css';

/* ==========================================================================
   NeuButton — AI Club Website
   A neumorphic button component for tactile interactive controls
   ========================================================================== */

const NeuButtonProps = {
  children: React.ReactNode,
  className: string,
  variant: 'primary' | 'secondary' | 'ghost' | 'danger',
  size: 'sm' | 'md' | 'lg',
  disabled: boolean,
  loading: boolean,
  icon: React.ReactNode,
  onClick: () => void,
}

/* ==========================================================================
   NeuButton — RENDER
   ========================================================================== */

export const NeuButton: React.FC<NeuButtonProps> = ({
  children,
  className,
  variant = 'primary',
  size = 'md',
  disabled = false,
  loading = false,
  icon,
  onClick,
}) => {
  const buttonSize = {
    sm: 'height: 32px; padding: 0 12px; font-size: 0.875rem;',
    md: 'height: 40px; padding: 0 16px; font-size: 1rem;',
    lg: 'height: 48px; padding: 0 24px; font-size: 1.125rem;',
  }[size];

  const variantStyles = {
    primary: {
      background: 'var(--surface)';
      border: '1px solid var(--border-glass)';
      box-shadow: 'var(--neumoshadow)';
      color: 'var(--text-primary)';
    },
    secondary: {
      background: 'var(--surface-2)';
      border: '1px solid var(--border-glass)';
      box-shadow: 'var(--neumoshadow)';
      color: 'var(--text-secondary)';
    },
    ghost: {
      background: 'transparent';
      border: 'none';
      box-shadow: 'none';
      color: 'var(--text-primary)';
    },
    danger: {
      background: 'var(--error)';
      border: 'none';
      color: 'white';
    },
  }[variant];

  return (
    <button
      className="neumorphic"
      onClick={onClick}
      disabled={disabled || loading}
      style={{
        ...variantStyles,
        [size]: buttonSize,
      }
      }
    >
      {loading ? (
        <span className="neumorphic-loading" />
      ) : (
        <>
          {icon}
          {children}
        </>
      )}
    </button>
  );
};

/* ==========================================================================
   NeuButton — CSS
   ========================================================================== */

export default NeuButton.CSS = `
.neumorphic {
  font-family: var(--font-mono);
  background: var(--surface-2);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  box-shadow: var(--neumoshadow);
  color: var(--text-primary);
  transition: var(--duration-normal) var(--easing-expo-out);
  cursor: pointer;
}

.neumorphic:focus {
  outline: var(--focus-ring);
  outline-offset: var(--focus-ring-offset);
}

.neumorphic:focus-visible {
  outline: var(--focus-ring);
  outline-offset: var(--focus-ring-offset);
}

.neumorphic:hover {
  box-shadow: var(--neumoshadow);
}

.neumorphic:active {
  box-shadow: var(--depth-pressed);
  transform: translateY(2px);
}

.neumorphic:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Variants */
.neumorphic.primary {
  background: var(--surface);
  border: 1px solid var(--border-glass);
  box-shadow: var(--neumoshadow);
  color: var(--text-primary);
}

.neumorphic.secondary {
  background: var(--surface-2);
  border: 1px solid var(--border-glass);
  box-shadow: var(--neumoshadow);
  color: var(--text-secondary);
}

.neumorphic.ghost {
  background: transparent;
  border: none;
  box-shadow: none;
  color: var(--text-primary);
}

.neumorphic.danger {
  background: var(--error);
  border: none;
  color: white;
}

/* Sizes */
.neumorphic.sm {
  height: 32px;
  padding: 0 12px;
  font-size: 0.875rem;
}

.neumorphic.md {
  height: 40px;
  padding: 0 16px;
  font-size: 1rem;
}

.neumorphic.lg {
  height: 48px;
  padding: 0 24px;
  font-size: 1.125rem;
}

/* Loading state */
.neumorphic-loading {
  width: 1em;
  height: 1em;
  border: 2px solid currentColor;
  border-radius: 50%;
  border-top-color: transparent;
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
EOF\n"