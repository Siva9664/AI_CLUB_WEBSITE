import { ExternalLink as Icon } from 'lucide-react';
import { safeUrl } from '../lib/apiV1';
import { cx } from '../ui';

/** Link that opens a vetted http(s) URL in a new tab. Renders nothing for unsafe URLs. */
export function OutboundLink({ href, children, className, icon = true, ...props }) {
  const url = safeUrl(href);
  if (!url) return null;
  return <a href={url} target="_blank" rel="noopener noreferrer" className={cx('inline-flex items-center gap-1.5', className)} {...props}>
    {children}{icon && <Icon size={13} aria-hidden="true" />}<span className="sr-only"> (opens in a new tab)</span>
  </a>;
}
