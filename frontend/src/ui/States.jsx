import { Inbox, Loader2, RefreshCw, TriangleAlert } from 'lucide-react';
import { cx } from './cx';

export function Skeleton({ className, style, rounded }) {
  return <span aria-hidden="true" className={cx('ui-skeleton', rounded && 'rounded-full', className)} style={style} />;
}

export function EmptyState({ icon: Icon = Inbox, title, children, action, className, headingLevel = 3 }) {
  const Heading = `h${headingLevel}`;
  return <div className={cx('ui-state', className)}>
    <span className="ui-state__icon" aria-hidden="true"><Icon size={22} /></span>
    <Heading>{title}</Heading>
    {children && <p>{children}</p>}
    {action}
  </div>;
}

export function ErrorState({ title = 'Something went wrong', error, onRetry, className, headingLevel = 3 }) {
  const Heading = `h${headingLevel}`;
  const message = typeof error === 'string' ? error : error?.message;
  return <div className={cx('ui-state ui-state--error', className)} role="alert">
    <span className="ui-state__icon" aria-hidden="true"><TriangleAlert size={22} /></span>
    <Heading>{title}</Heading>
    {message && <p>{message}</p>}
    {onRetry && <button type="button" className="ui-btn ui-btn--sm" onClick={onRetry}><RefreshCw size={15} aria-hidden="true" /><span>Try again</span></button>}
  </div>;
}

export function LoadingState({ label = 'Loading…', className }) {
  return <div className={cx('flex items-center justify-center gap-3 py-12 text-muted', className)} role="status" aria-live="polite">
    <Loader2 size={20} className="animate-spin" aria-hidden="true" />
    <span className="text-sm font-medium">{label}</span>
  </div>;
}
