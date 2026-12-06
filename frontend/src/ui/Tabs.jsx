import { useId, useRef } from 'react';
import { cx } from './cx';

/**
 * Tabs with roving focus (WAI-ARIA tabs pattern). When `panels` is false the
 * component acts as a segmented filter (aria-pressed buttons) instead.
 */
export function Tabs({ items, value, onChange, label, className, asFilter = false, idPrefix }) {
  const autoId = useId();
  const base = idPrefix || autoId;
  const refs = useRef([]);
  const index = Math.max(0, items.findIndex((item) => item.value === value));

  function onKeyDown(event) {
    if (asFilter) return;
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % items.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    onChange(items[next].value);
    refs.current[next]?.focus();
  }

  if (asFilter) {
    return <div className={cx('ui-tabs', className)} role="group" aria-label={label}>
      {items.map((item) => <button key={item.value} type="button" className="ui-tab" aria-pressed={item.value === value} onClick={() => onChange(item.value)}>
        {item.label}{item.count !== undefined && <span className="ml-1.5 text-subtle">{item.count}</span>}
      </button>)}
    </div>;
  }
  return <div className={cx('ui-tabs', className)} role="tablist" aria-label={label} onKeyDown={onKeyDown}>
    {items.map((item, position) => <button key={item.value} ref={(node) => { refs.current[position] = node; }} type="button" role="tab" id={`${base}-tab-${item.value}`} aria-controls={`${base}-panel-${item.value}`} aria-selected={item.value === value} tabIndex={item.value === value ? 0 : -1} className="ui-tab" onClick={() => onChange(item.value)}>
      {item.label}
    </button>)}
  </div>;
}

export function TabPanel({ value, active, idPrefix, children, className }) {
  if (value !== active) return null;
  return <div role="tabpanel" id={`${idPrefix}-panel-${value}`} aria-labelledby={`${idPrefix}-tab-${value}`} tabIndex={0} className={className}>{children}</div>;
}
