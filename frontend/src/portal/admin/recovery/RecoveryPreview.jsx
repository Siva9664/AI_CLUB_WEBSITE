import { Badge, Button, Select } from '../../../ui';
import { ACTIONS, ACTION_META, formatValue, isSelectable, rowKey } from './recovery-shared';

export function ActionBadge({ action }) {
  const meta = ACTION_META[action] || { label: action, tone: 'neutral' };
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

function Changes({ changes }) {
  const entries = Object.entries(changes || {});
  if (!entries.length) return null;
  return <dl className="m-0 grid gap-1 text-sm">
    {entries.map(([field, pair]) => {
      const [current, backup] = Array.isArray(pair) ? pair : [null, pair];
      return <div key={field} className="grid gap-0.5 [overflow-wrap:anywhere]">
        <dt className="text-xs font-semibold text-subtle">{field}</dt>
        <dd className="m-0"><span className="text-muted">{formatValue(field, current)}</span><span aria-label="changes to"> {'→'} </span><span className="font-medium">{formatValue(field, backup)}</span></dd>
      </div>;
    })}
  </dl>;
}

export function RecoveryRow({ row, selected, onToggle, disabled }) {
  const selectable = isSelectable(row);
  const label = row.name || row.member_id || `row ${row.row}`;
  return <li className="grid gap-2 rounded-xl border border-[var(--border,rgba(128,128,128,.3))] p-3 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.4fr)] sm:items-start sm:gap-4" data-action={row.action}>
    <div className="flex items-center gap-2">
      <input type="checkbox" className="size-4" checked={selected} disabled={!selectable || disabled} onChange={() => onToggle(row)}
        aria-label={selectable ? `Select row ${row.row}, ${label}` : `Row ${row.row}, ${label}, cannot be applied (${ACTION_META[row.action]?.label || row.action})`} />
      <ActionBadge action={row.action} />
    </div>
    <div className="min-w-0 text-sm">
      <p className="m-0 font-semibold [overflow-wrap:anywhere]">{row.name || 'Unnamed'}</p>
      <p className="m-0 text-muted [overflow-wrap:anywhere]">Row {row.row}{row.member_id ? `, member ${row.member_id}` : ''}</p>
    </div>
    <div className="grid min-w-0 gap-2">
      <Changes changes={row.changes} />
      {row.problems?.length > 0 && <ul className="m-0 list-disc pl-5 text-sm text-[var(--danger,#b42318)]" aria-label={`Problems for row ${row.row}`}>
        {row.problems.map((problem) => <li key={problem} className="[overflow-wrap:anywhere]">{problem}</li>)}
      </ul>}
    </div>
  </li>;
}

/** Summary counts, an action filter, bulk selection and the rows of a preview. */
export default function RecoveryPreview({ preview, selected, onSelectedChange, filter, onFilterChange, disabled }) {
  const rows = preview.rows || [];
  const summary = preview.summary || {};
  const visible = filter === 'all' ? rows : rows.filter((row) => row.action === filter);
  const selectableVisible = visible.filter(isSelectable);
  const options = [{ value: 'all', label: `All (${rows.length})` }, ...ACTIONS.map((action) => ({ value: action, label: `${ACTION_META[action].label} (${rows.filter((row) => row.action === action).length})` }))];

  function toggle(row) {
    const next = new Set(selected);
    if (next.has(rowKey(row))) next.delete(rowKey(row)); else next.add(rowKey(row));
    onSelectedChange(next);
  }
  const selectAllVisible = () => onSelectedChange(new Set([...selected, ...selectableVisible.map(rowKey)]));

  return <section aria-label="Recovery preview" className="grid gap-3">
    <ul className="m-0 flex list-none flex-wrap gap-2 p-0 text-sm" aria-label="Preview summary">
      <li><Badge>{summary.total ?? rows.length} rows</Badge></li>
      {ACTIONS.map((action) => <li key={action}><Badge tone={summary[action] ? ACTION_META[action].tone : 'neutral'}>{summary[action] ?? 0} {ACTION_META[action].label.toLowerCase()}</Badge></li>)}
    </ul>
    <div className="flex flex-wrap items-end gap-2">
      <Select label="Show rows" value={filter} onChange={(event) => onFilterChange(event.target.value)} options={options} fieldClassName="w-56" />
      <Button size="sm" onClick={selectAllVisible} disabled={disabled || selectableVisible.length === 0}>Select all create and update rows shown</Button>
      <Button size="sm" onClick={() => onSelectedChange(new Set())} disabled={disabled || selected.size === 0}>Clear selection</Button>
      <p className="m-0 text-sm text-muted" role="status">{selected.size} selected</p>
    </div>
    <p className="m-0 text-xs text-subtle">Only rows that would be created or updated can be selected. Conflicts, invalid rows and unchanged rows are never applied.</p>
    {visible.length === 0
      ? <p className="m-0 text-sm text-muted">No rows match this filter.</p>
      : <ul className="m-0 grid list-none gap-2 p-0" aria-label="Preview rows">
        {visible.map((row) => <RecoveryRow key={rowKey(row)} row={row} selected={selected.has(rowKey(row))} onToggle={toggle} disabled={disabled} />)}
      </ul>}
  </section>;
}
