import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CLUB_NAME, LOGO } from '../config/brand';
import { safeUrl } from '../lib/apiV1';
import { cx } from '../ui';
import { useSite } from './site-context';

/** Typographic mark — used when no image can be loaded and in the exam header. */
export function Wordmark({ size = 36 }) {
  return <span aria-hidden="true" className="brand-mark" style={{ width: size, height: size, fontSize: size * 0.42 }}>AI</span>;
}

function apiLogo(site) {
  if (!LOGO.allowApiOverride) return null;
  const url = safeUrl(site?.logo_url);
  return url && url !== LOGO.src ? url : null;
}

/** Club logo (aspect ratio preserved). Order: API override → configured logo → emblem → wordmark. */
export function BrandLogo({ size = 36 }) {
  const { site } = useSite();
  const [stage, setStage] = useState(0);
  const override = apiLogo(site);
  const width = Math.round(size * LOGO.aspectRatio);
  const next = () => setStage((value) => value + 1);
  const common = { alt: '', height: size, decoding: 'async', onError: next, className: 'flex-none object-contain', style: { height: size, width: 'auto' } };
  const candidates = [override ? 'override' : null, 'configured', 'fallback'].filter(Boolean);
  const current = candidates[stage];
  if (current === 'override') return <img src={override} {...common} />;
  if (current === 'configured') {
    return <picture className="flex-none">
      <source type="image/webp" srcSet={`${LOGO.derivatives.webp[0]} 1x, ${LOGO.derivatives.webp[1]} 2x, ${LOGO.derivatives.webp[2]} 4x`} />
      <img src={LOGO.derivatives.png} width={width} {...common} />
    </picture>;
  }
  if (current === 'fallback') return <img src={LOGO.fallback} {...common} />;
  return <Wordmark size={size} />;
}

export function Brand({ to = '/', subtitle, className, onClick, size = 36 }) {
  return <Link to={to} onClick={onClick} className={cx('group inline-flex min-w-0 items-center gap-3 rounded-xl', className)}>
    <BrandLogo size={size} />
    <span className="grid min-w-0 leading-tight">
      <span className="truncate font-display text-[1.05rem] font-bold tracking-tight text-ink">{CLUB_NAME}</span>
      {subtitle && <span className="truncate text-[0.7rem] font-semibold uppercase tracking-[0.14em] text-subtle">{subtitle}</span>}
    </span>
    <span className="sr-only"> — home</span>
  </Link>;
}
