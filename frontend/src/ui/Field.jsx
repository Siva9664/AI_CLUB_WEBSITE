import { forwardRef, useId } from 'react';
import { cx } from './cx';

function FieldShell({ id, label, hint, error, required, children, className, hideLabel }) {
  return <div className={cx('ui-field', className)}>
    {label && <label htmlFor={id} className={cx('ui-label', hideLabel && 'sr-only')}>{label}{required && <span className="ui-required" aria-hidden="true">*</span>}</label>}
    {children}
    {hint && !error && <p id={`${id}-hint`} className="ui-hint m-0">{hint}</p>}
    {error && <p id={`${id}-error`} className="ui-error m-0" role="alert">{error}</p>}
  </div>;
}

function describedBy(id, hint, error, extra) {
  return [error ? `${id}-error` : hint ? `${id}-hint` : null, extra].filter(Boolean).join(' ') || undefined;
}

export const Input = forwardRef(function Input({ label, hint, error, required, id: givenId, className, fieldClassName, icon: Icon, hideLabel, action, ...props }, ref) {
  const autoId = useId();
  const id = givenId || autoId;
  const input = <input ref={ref} id={id} required={required} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, hint, error, props['aria-describedby'])} className={cx('ui-input', className)} {...props} />;
  return <FieldShell {...{ id, label, hint, error, required, hideLabel }} className={fieldClassName}>
    {Icon || action ? <div className="ui-input-wrap">{Icon && <Icon size={17} aria-hidden="true" />}{input}{action && <span className="ui-input-action">{action}</span>}</div> : input}
  </FieldShell>;
});

export const Textarea = forwardRef(function Textarea({ label, hint, error, required, id: givenId, className, fieldClassName, hideLabel, ...props }, ref) {
  const autoId = useId();
  const id = givenId || autoId;
  return <FieldShell {...{ id, label, hint, error, required, hideLabel }} className={fieldClassName}>
    <textarea ref={ref} id={id} required={required} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, hint, error)} className={cx('ui-input', className)} {...props} />
  </FieldShell>;
});

export const Select = forwardRef(function Select({ label, hint, error, required, id: givenId, className, fieldClassName, options = [], children, hideLabel, ...props }, ref) {
  const autoId = useId();
  const id = givenId || autoId;
  return <FieldShell {...{ id, label, hint, error, required, hideLabel }} className={fieldClassName}>
    <select ref={ref} id={id} required={required} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, hint, error)} className={cx('ui-input', className)} {...props}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      {children}
    </select>
  </FieldShell>;
});

export function Slider({ label, id: givenId, valueLabel, ...props }) {
  const autoId = useId();
  const id = givenId || autoId;
  return <div className="ui-field">
    <div className="flex items-center justify-between"><label htmlFor={id} className="ui-label">{label}</label>{valueLabel && <span className="text-sm text-muted">{valueLabel}</span>}</div>
    <input id={id} type="range" className="ui-slider" {...props} />
  </div>;
}
