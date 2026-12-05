import React from 'react';
import './DataTable.css';

/* ==========================================================================
   DataTable — AI Club Website
   A responsive data table component
   ========================================================================== */

// DataTableProps — props specification for DataTable component
// @ts-ignore — type annotations for runtime use only
const DataTableProps = {
  columns: [],
  rows: [],
  selectable: false,
  onSelect: undefined,
  className: undefined,
  showHeader: true,
};

/* ==========================================================================
   DataTable — RENDER
   ========================================================================== */

export const DataTable: React.FC = ({
  columns,
  rows,
  selectable = false,
  onSelect,
  className,
  showHeader = true,
}) => {
  return (
    <div className="neumorphic-data-table {className}">
      {showHeader && (
        <div className="data-table-header">
          <div className="data-table-row">
            {columns.map((col, colIndex) => (
              <div key={colIndex} className="data-table-cell">
                {col}
              </div>
            ))}
          </div>
        </div>
      )}

      {rows.map((row, rowIndex) => (
        <div key={rowIndex} className="data-table-row">
          {row.map((cell, cellIndex) => (
            <div
              key={cellIndex}
              className="data-table-cell"
              onClick={() => onSelect && onSelect(rowIndex)}
              role="button"
              tabIndex={selectable}
            >
              {cell}
            </div>
          ))}
        </div>
      ))}

      {rows.length === 0 && (
        <div className="data-table-empty">
          No data available
        </div>
      )}
    </div>
  );
};

/* ==========================================================================
   DataTable — CSS
   ========================================================================== */

export default DataTable.CSS = `
.neumorphic-data-table {
  width: 100%;
  background: var(--surface);
  border: 1px solid var(--border-glass);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.data-table-header {
  display: flex;
  background: var(--surface-2);
  border-bottom: 1px solid var(--border-glass);
}

.data-table-row {
  display: flex;
}

.data-table-cell {
  padding: var(--spacing-3) var(--spacing-4);
  flex: 1;
  border-bottom: 1px solid var(--border-glass);
  color: var(--text-primary);
  font-size: var(--text-sm);
  transition: background var(--duration-fast) var(--easing-expo-out);
}

.data-table-cell:hover {
  background: var(--surface-2);
}

.data-table-cell:first-child {
  border-radius: var(--radius-md) var(--radius-md) 0 0;
}

.data-table-cell:last-child {
  border-radius: 0 var(--radius-md) var(--radius-md) 0;
}

.data-table-empty {
  padding: var(--spacing-8) var(--spacing-4);
  text-align: center;
  color: var(--text-muted);
  font-size: var(--text-sm);
}

/* Row selection highlighting */
.data-table-row.selectable {
  cursor: pointer;
}

.data-table-row.selectable:hover {
  background: var(--surface-2);
}

/* Reduced motion */
@media (prefers-reduced-motion: reduce) {
  .data-table-cell {
    transition: none !important;
  }
}
`;