import { cx } from './cx';

/** Accessible switch (role="switch"). */
export function Toggle({ checked, onChange, label, description, disabled, className, hideLabel = false, id }) {
  return <button id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange?.(!checked)} className={cx('ui-toggle bg-transparent border-0 p-0 text-left text-ink', className)}>
    <span className="ui-toggle__track" aria-hidden="true"><span className="ui-toggle__thumb" /></span>
    <span className={hideLabel ? 'sr-only' : 'grid'}>
      <span className="text-sm font-semibold">{label}</span>
      {description && <span className="text-xs text-subtle">{description}</span>}
    </span>
  </button>;
}
