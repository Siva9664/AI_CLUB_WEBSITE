import React from 'react';
import { NeuInput } from '../NeuInput/NeuInput';
import { NeuButton } from '../NeuButton/NeuButton';
import './Form.css';

/* ==========================================================================
   Form — AI Club Website
   A reusable form component using design system primitives
   ========================================================================== */

const FormProps = {
  method?: 'post' | 'get';
  action?: string;
  onSubmit?: (data: Record<string, string>) => void;
  children: React.ReactNode;
  className?: string;
  reset?: boolean;
}

/* ==========================================================================
   Form — RENDER
   ========================================================================== */

export const Form: React.FC<FormProps> = ({
  method = 'post',
  action,
  onSubmit,
  children,
  className,
  reset = false,
}) => {
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget as HTMLFormElement);
    const data: Record<string, string> = {};
    formData.forEach((value, key) => {
      data[key] = value as string;
    });
    if (onSubmit) {
      onSubmit(data);
    }
  };

  return (
    <form
      className={`glass-form ${className}`}
      method={method}
      action={action}
      onSubmit={handleSubmit}
    >
      {children}
      <div className="flex gap-3 pt-4">
        <NeuButton type="submit" variant="primary" size="md">
          Submit
        </NeuButton>
        {reset && (
          <NeuButton type="reset" variant="secondary" size="md">Reset</NeuButton>
        )}
      </div>
    </form>
  );
};

/* ==========================================================================
   Form — CSS
   ========================================================================== */

export default Form.CSS = `
.glass-form {
  background: var(--surface);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  padding: var(--spacing-4) var(--spacing-5);
  backdrop-filter: blur(16px) saturate(180%);
  -webkit-backdrop-filter: blur(16px) saturate(180%);
}

.glass-form input,
.glass-form select,
.glass-form textarea {
  width: 100%;
  padding: var(--spacing-2) var(--spacing-3);
  margin-bottom: var(--spacing-3);
  background: var(--surface-2);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  font-size: var(--text-sm);
  transition: var(--duration-fast) var(--easing-expo-out);
}

.glass-form input:focus,
.glass-form select:focus,
.glass-form textarea:focus {
  outline: var(--focus-ring);
  border-color: var(--accent-cyan);
}

.glass-form . NeuInput {
  margin-bottom: var(--spacing-3);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .glass-form input,
  .glass-form select,
  .glass-form textarea {
    transition: none !important;
  }
}
`;