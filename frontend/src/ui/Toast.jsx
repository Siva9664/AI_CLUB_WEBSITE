import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react';
import { ToastContext } from './toast-context';
import { cx } from './cx';

const ICONS = { info: Info, success: CheckCircle2, error: TriangleAlert, warning: TriangleAlert };
// Errors and warnings stay until the person dismisses them, so they can be read at any pace (WCAG 2.2.1);
// success and info messages hide after a few seconds.
const STICKY = new Set(['error', 'warning']);
const AUTO_HIDE_MS = 5000;

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());
  const dismiss = useCallback((id) => {
    setToasts((items) => items.filter((item) => item.id !== id));
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);
  const push = useCallback(({ title, description, tone = 'info', duration = AUTO_HIDE_MS }) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((items) => [...items.slice(-3), { id, title, description, tone }]);
    if (duration && !STICKY.has(tone)) timers.current.set(id, setTimeout(() => dismiss(id), duration));
    return id;
  }, [dismiss]);
  useEffect(() => { const map = timers.current; return () => map.forEach((timer) => clearTimeout(timer)); }, []);
  return <ToastContext.Provider value={push}>
    {children}
    <div className="ui-toast-region" role="region" aria-label="Notifications">
      <div aria-live="polite" aria-atomic="false" className="grid gap-2">
        {toasts.map((toast) => {
          const Icon = ICONS[toast.tone] || Info;
          return <div key={toast.id} className={cx('ui-toast', toast.tone === 'error' && 'ui-toast--error', toast.tone === 'success' && 'ui-toast--success', toast.tone === 'warning' && 'ui-toast--warning')} role={STICKY.has(toast.tone) ? 'alert' : 'status'}>
            <Icon size={18} aria-hidden="true" className="mt-0.5 flex-none text-link" />
            <div className="min-w-0 flex-1"><p className="m-0 text-sm font-semibold">{toast.title}</p>{toast.description && <p className="m-0 mt-0.5 text-sm text-muted">{toast.description}</p>}</div>
            <button type="button" className="ui-icon-btn ui-icon-btn--sm ui-icon-btn--ghost" aria-label="Dismiss notification" onClick={() => dismiss(toast.id)}><X size={14} aria-hidden="true" /></button>
          </div>;
        })}
      </div>
    </div>
  </ToastContext.Provider>;
}
