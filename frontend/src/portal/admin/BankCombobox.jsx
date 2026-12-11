import { useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cx } from '../../ui';

const LEVELS = ['easy', 'medium', 'hard'];
const approved = (bank) => LEVELS.reduce((sum, level) => sum + (Number(bank?.approved_by_difficulty?.[level]) || 0), 0);
const breakdown = (bank) => LEVELS.map((level) => `${level[0].toUpperCase()}${level.slice(1)} ${bank?.approved_by_difficulty?.[level] ?? 0}`).join(' · ');

/**
 * Searchable question-bank dropdown (ARIA combobox with a list box). Type to filter by title; arrow keys move, Enter
 * chooses, Escape closes. `options` are the banks this row may use (banks chosen in other rows are left out).
 */
export default function BankCombobox({ label, value, options, onChange, error, hint, hideLabel = false }) {
  const id = useId();
  const listId = `${id}-list`;
  const input = useRef(null);
  const selected = options.find((bank) => bank.id === value);
  const [query, setQuery] = useState(null); // null: not typing, the chosen title is shown
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const term = (query ?? '').trim().toLowerCase();
  const matches = query === null ? options : options.filter((bank) => bank.title.toLowerCase().includes(term));

  const choose = (bank) => { onChange(bank.id); setQuery(null); setOpen(false); };
  const close = () => { setQuery(null); setOpen(false); };
  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive((index) => Math.min(index + 1, matches.length - 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
    else if (event.key === 'Enter' && open) { event.preventDefault(); if (matches[active]) choose(matches[active]); }
    else if (event.key === 'Escape' && open) { event.preventDefault(); close(); }
  };
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return <div className="ui-field relative min-w-0">
    <label htmlFor={id} className={cx('ui-label', hideLabel && 'sr-only')}>{label}</label>
    <div className="relative">
      <input ref={input} id={id} type="text" role="combobox" autoComplete="off" className={cx('ui-input pr-9', error && 'is-invalid')}
        aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-invalid={error ? true : undefined} aria-describedby={describedBy}
        aria-activedescendant={open && matches[active] ? `${listId}-${matches[active].id}` : undefined}
        placeholder="Search and choose a question bank" value={query ?? selected?.title ?? ''}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(0); }}
        onFocus={() => { setOpen(true); setActive(Math.max(0, options.findIndex((bank) => bank.id === value))); }}
        onBlur={close} onKeyDown={onKeyDown} />
      <button type="button" tabIndex={-1} aria-hidden="true" className="absolute inset-y-0 right-0 grid w-9 place-items-center text-subtle"
        onMouseDown={(event) => { event.preventDefault(); input.current?.focus(); setOpen((value) => !value); }}><ChevronDown size={16} /></button>
    </div>
    {open && <ul id={listId} role="listbox" aria-label={label} className="absolute left-0 right-0 top-full z-30 m-0 mt-1 max-h-72 list-none overflow-auto rounded-xl border border-line bg-[var(--surface-solid)] p-1 shadow-lg">
      {matches.map((bank, index) => <li key={bank.id} id={`${listId}-${bank.id}`} role="option" aria-selected={bank.id === value}
        className={cx('grid cursor-pointer gap-0.5 rounded-lg px-3 py-2 text-sm', index === active && 'bg-[var(--surface-2)]', bank.id === value && 'font-semibold')}
        onMouseDown={(event) => { event.preventDefault(); choose(bank); }} onMouseEnter={() => setActive(index)}>
        <span className="[overflow-wrap:anywhere]">{bank.title}</span>
        <span className="text-xs text-subtle">{approved(bank)} approved · {breakdown(bank)}</span>
      </li>)}
      {matches.length === 0 && <li className="px-3 py-2 text-sm text-muted" role="presentation">{options.length ? 'No banks match the search.' : 'Every question bank is already in the list.'}</li>}
    </ul>}
    {hint && !error && <p id={`${id}-hint`} className="ui-hint m-0">{hint}</p>}
    {error && <p id={`${id}-error`} className="ui-error m-0" role="alert">{error}</p>}
  </div>;
}
