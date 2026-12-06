import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Pagination } from './Pagination';
import { EmptyState } from './States';
import { cx } from './cx';

function compare(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined || a === '') return 1;
  if (b === null || b === undefined || b === '') return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * Sortable, paginated table. Below the md breakpoint each row is rendered as a
 * card (definition list) so tables stay readable on phones.
 * columns: [{ key, header, render?(row), sortValue?(row), sortable? }]
 */
export function DataTable({ columns, rows, rowKey = 'id', caption, pageSize = 10, emptyTitle = 'Nothing to show yet', emptyText, initialSort, className }) {
  const [sort, setSort] = useState(initialSort || null);
  const [page, setPage] = useState(1);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((item) => item.key === sort.key);
    const value = column?.sortValue || ((row) => row[sort.key]);
    return [...rows].sort((a, b) => compare(value(a), value(b)) * (sort.direction === 'asc' ? 1 : -1));
  }, [rows, sort, columns]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pages);
  const visible = sorted.slice((current - 1) * pageSize, current * pageSize);

  function toggleSort(key) {
    setPage(1);
    setSort((previous) => (previous?.key === key ? { key, direction: previous.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: 'asc' }));
  }

  if (!rows.length) return <EmptyState title={emptyTitle}>{emptyText}</EmptyState>;

  const cell = (column, row) => (column.render ? column.render(row) : row[column.key] ?? '—');
  return <div className={cx('grid gap-4', className)}>
    <div className="ui-table-wrap hidden md:block">
      <table className="ui-table">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((column) => {
              const active = sort?.key === column.key;
              const ariaSort = active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : column.sortable === false ? undefined : 'none';
              return <th key={column.key} scope="col" aria-sort={ariaSort}>
                {column.sortable === false ? column.header : <button type="button" onClick={() => toggleSort(column.key)}>
                  {column.header}
                  {active ? (sort.direction === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />) : <ArrowUpDown size={13} aria-hidden="true" className="opacity-60" />}
                </button>}
              </th>;
            })}
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => <tr key={row[rowKey]}>{columns.map((column) => <td key={column.key}>{cell(column, row)}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
    <ul className="ui-table-cards md:hidden" aria-label={caption}>
      {visible.map((row) => <li key={row[rowKey]} className="ui-table-card">
        <dl>{columns.map((column) => <div key={column.key} className="contents"><dt>{column.header}</dt><dd>{cell(column, row)}</dd></div>)}</dl>
      </li>)}
    </ul>
    <Pagination page={current} pageSize={pageSize} total={sorted.length} onChange={setPage} label={caption ? `${caption} pages` : 'Table pages'} />
  </div>;
}
