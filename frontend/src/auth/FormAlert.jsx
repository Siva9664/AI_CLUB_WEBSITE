import { CheckCircle2, TriangleAlert } from 'lucide-react';
import { cx } from '../ui';

export function FormAlert({ tone = 'error', children, id }) {
  if (!children) return null;
  const Icon = tone === 'success' ? CheckCircle2 : TriangleAlert;
  return <div id={id} role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-xl border px-4 py-3 text-sm', tone === 'error' ? 'border-[color-mix(in_srgb,var(--danger)_40%,transparent)] bg-[var(--danger-soft)] text-danger' : 'border-[color-mix(in_srgb,var(--success)_40%,transparent)] bg-[var(--success-soft)] text-success')}>
    <Icon size={18} aria-hidden="true" className="mt-0.5 flex-none" /><div className="min-w-0 font-medium">{children}</div>
  </div>;
}
