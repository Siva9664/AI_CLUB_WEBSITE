import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { cx } from './cx';

export function Breadcrumbs({ items, className }) {
  return <nav aria-label="Breadcrumb" className={cx('ui-breadcrumbs', className)}>
    <ol>
      {items.map((item, index) => {
        const last = index === items.length - 1;
        return <li key={`${item.label}-${index}`} className="flex items-center gap-1.5">
          {last || !item.to ? <span aria-current={last ? 'page' : undefined}>{item.label}</span> : <Link to={item.to}>{item.label}</Link>}
          {!last && <ChevronRight size={14} aria-hidden="true" />}
        </li>;
      })}
    </ol>
  </nav>;
}
