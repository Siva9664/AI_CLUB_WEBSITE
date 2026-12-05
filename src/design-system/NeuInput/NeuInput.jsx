import React from 'react';
import './NeuInput.css';

/* ==========================================================================
   NeuInput — AI Club Website
   A neumorphic input component for forms
   ========================================================================== */

export const NeuInputProps = {
  /** HTML input type attribute */
  type: string,
  /** Placeholder text for the input */
  placeholder: string,
  /** Controlled input value */
  value: string,
  /** Change handler callback */
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void,
  /** Whether the input is disabled */
  disabled: boolean,
  /** Whether the input is required */
  required: boolean,
  /** Additional CSS class name(s) */
  className: string,
};

/* ==========================================================================
   NeuInput — RENDER
   ========================================================================== */

export const NeuInput: React.FC = ({
  type = 'text',
  placeholder,
  value,
  onChange,
  disabled,
  required,
  className,
}) => {
  return (
    <input
      type={type}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      disabled={disabled}
      required={required}
      className="neumorphic"
    />
  );
};

/* ==========================================================================
   NeuInput — CSS
   ========================================================================== */

export default NeuInput.CSS = `
.neumorphic {
  font-family: var(--font-mono);
  background: var(--surface);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  padding: var(--spacing-2) var(--spacing-3);
  color: var(--text-primary);
  width: 100%;
  transition: var(--duration-normal) var(--easing-expo-out);
  caret-color: var(--accent-cyan);
}

.neumorphic::focus {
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

.neumorphic[type=email] {
  border-radius: var(--radius-md);
}

.neumorphic[type=password] {
  border-radius: var(--radius-md);
}

.neumorphic[type=number] {
  border-radius: var(--radius-md);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .neumorphic {
    transition: none !important;
    box-shadow: var(--depth-raised) !important;
  }
}
EOF\n"