import { cx } from './cx';

export function Card({ as: Tag = 'div', interactive = false, className, children, ...props }) {
  return <Tag className={cx('ui-card', interactive && 'ui-card--interactive', className)} {...props}>{children}</Tag>;
}

export function GlassPanel({ as: Tag = 'div', className, children, ...props }) {
  return <Tag className={cx('ui-glass', className)} {...props}>{children}</Tag>;
}

const TONES = { neutral: '', cyan: 'ui-badge--cyan', violet: 'ui-badge--violet', success: 'ui-badge--success', warning: 'ui-badge--warning', danger: 'ui-badge--danger' };

export function Badge({ tone = 'neutral', icon: Icon, className, children, ...props }) {
  return <span className={cx('ui-badge', TONES[tone], className)} {...props}>{Icon && <Icon size={13} aria-hidden="true" />}{children}</span>;
}
