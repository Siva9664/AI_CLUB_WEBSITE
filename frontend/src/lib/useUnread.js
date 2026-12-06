import { useCallback, useEffect, useState } from 'react';
import { apiV1 } from './apiV1';

export const NOTIFICATIONS_CHANGED = 'aiclub:notifications-changed';
export const notifyInboxChanged = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED));

/** Unread notification count from GET /api/v1/me/notifications/unread-count (polled, not pushed). */
export function useUnreadCount(enabled) {
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(async () => {
    try {
      const data = await apiV1('/me/notifications/unread-count');
      setUnread(Math.max(0, Number(data?.unread) || 0));
    } catch { /* keep the last known value */ }
  }, []);
  useEffect(() => {
    if (!enabled) return undefined;
    const kick = () => { if (!document.hidden) refresh(); };
    const first = setTimeout(kick, 0);
    const timer = setInterval(kick, 60_000);
    document.addEventListener('visibilitychange', kick);
    window.addEventListener(NOTIFICATIONS_CHANGED, kick);
    return () => { clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', kick); window.removeEventListener(NOTIFICATIONS_CHANGED, kick); };
  }, [enabled, refresh]);
  return enabled ? unread : 0;
}
