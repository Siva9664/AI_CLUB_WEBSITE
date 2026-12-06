import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cx } from './cx';

function pageList(page, pages) {
  const set = new Set([1, pages, page - 1, page, page + 1].filter((value) => value >= 1 && value <= pages));
  const sorted = [...set].sort((a, b) => a - b);
  const result = [];
  sorted.forEach((value, index) => {
    if (index && value - sorted[index - 1] > 1) result.push(`gap-${value}`);
    result.push(value);
  });
  return result;
}

export function Pagination({ page, pageSize, total, onChange, label = 'Pagination', className }) {
  const pages = Math.max(1, Math.ceil((total || 0) / (pageSize || 1)));
  if (pages <= 1) return null;
  return <nav aria-label={label} className={cx('ui-pagination', className)}>
    <button type="button" className="ui-page-btn" onClick={() => onChange(page - 1)} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={16} aria-hidden="true" className="mx-auto" /></button>
    {pageList(page, pages).map((item) => typeof item === 'string'
      ? <span key={item} className="px-1 text-subtle" aria-hidden="true">…</span>
      : <button key={item} type="button" className="ui-page-btn" aria-current={item === page ? 'page' : undefined} aria-label={`Page ${item}`} onClick={() => onChange(item)}>{item}</button>)}
    <button type="button" className="ui-page-btn" onClick={() => onChange(page + 1)} disabled={page >= pages} aria-label="Next page"><ChevronRight size={16} aria-hidden="true" className="mx-auto" /></button>
  </nav>;
}
