import { useState } from 'react';
import { cx } from './cx';
import { initials } from './text';

export function Avatar({ name, src, size = 40, className }) {
  const [failed, setFailed] = useState(false);
  return <span className={cx('ui-avatar', className)} style={{ width: size, height: size, fontSize: Math.max(11, size * 0.36) }} aria-hidden={src && !failed ? undefined : 'true'}>
    {src && !failed ? <img src={src} alt={name ? `${name}` : ''} width={size} height={size} loading="lazy" decoding="async" onError={() => setFailed(true)} /> : initials(name)}
  </span>;
}
