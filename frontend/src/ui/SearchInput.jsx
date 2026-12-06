import { useId } from 'react';
import { Search, X } from 'lucide-react';
import { cx } from './cx';

export function SearchInput({ value, onChange, label = 'Search', placeholder = 'Search…', className, id: givenId }) {
  const autoId = useId();
  const id = givenId || autoId;
  return <div className={cx('ui-field', className)} role="search">
    <label htmlFor={id} className="sr-only">{label}</label>
    <div className="ui-input-wrap">
      <Search size={17} aria-hidden="true" />
      <input id={id} type="search" className="ui-input pr-10" value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)} autoComplete="off" />
      {value && <span className="ui-input-action"><button type="button" className="ui-icon-btn ui-icon-btn--sm ui-icon-btn--ghost" onClick={() => onChange('')} aria-label="Clear search"><X size={15} aria-hidden="true" /></button></span>}
    </div>
  </div>;
}
