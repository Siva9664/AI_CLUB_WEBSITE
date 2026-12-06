import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cx } from './cx';

const VARIANTS = { primary: 'ui-btn--primary', secondary: '', ghost: 'ui-btn--ghost', outline: 'ui-btn--outline', danger: 'ui-btn--danger' };
const SIZES = { sm: 'ui-btn--sm', md: '', lg: 'ui-btn--lg' };

/** Button; renders a router Link when `to` is set or an anchor when `href` is set. */
export const Button = forwardRef(function Button({ variant = 'secondary', size = 'md', block = false, loading = false, icon: Icon, iconRight: IconRight, to, href, className, children, disabled, type = 'button', ...props }, ref) {
  const classes = cx('ui-btn', VARIANTS[variant], SIZES[size], block && 'ui-btn--block', className);
  const content = <>
    {loading ? <Loader2 size={17} className="animate-spin" aria-hidden="true" /> : Icon && <Icon size={17} aria-hidden="true" />}
    <span>{children}</span>
    {IconRight && <IconRight size={17} aria-hidden="true" />}
  </>;
  if (to) return <Link ref={ref} to={to} className={classes} {...props}>{content}</Link>;
  if (href) return <a ref={ref} href={href} className={classes} {...props}>{content}</a>;
  return <button ref={ref} type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>{content}</button>;
});

export const IconButton = forwardRef(function IconButton({ label, icon: Icon, size = 'md', variant = 'raised', className, iconSize, ...props }, ref) {
  return <button ref={ref} type="button" aria-label={label} title={props.title ?? label} className={cx('ui-icon-btn', size === 'sm' && 'ui-icon-btn--sm', variant === 'ghost' && 'ui-icon-btn--ghost', className)} {...props}>
    <Icon size={iconSize ?? (size === 'sm' ? 16 : 18)} aria-hidden="true" />
  </button>;
});
