import { cx } from './cx';

/**
 * Circular progress (SVG). `value` of `max`; the ring drains clockwise. Pass `label` and the ARIA values are exposed
 * as a progressbar; children are centred inside the ring (for example the seconds left).
 */
export function ProgressRing({ value, max = 100, size = 72, stroke = 6, label, className, children, tone = 'accent' }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const fraction = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return <div className={cx('ui-ring', `ui-ring--${tone}`, className)} style={{ width: size, height: size }}
    {...(label ? { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': max, 'aria-valuenow': value } : { 'aria-hidden': 'true' })}>
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="ui-ring-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--cyan)" />
          <stop offset="1" stopColor="var(--violet)" />
        </linearGradient>
      </defs>
      <circle className="ui-ring__track" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" />
      <circle className="ui-ring__value" cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} fill="none" strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - fraction)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
    {children !== undefined && <span className="ui-ring__label">{children}</span>}
  </div>;
}
