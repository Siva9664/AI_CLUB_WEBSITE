import { useEffect, useSyncExternalStore } from 'react';
import { v1 } from './apiV1';

// Keep server state outside component effects so focus and polling refreshes do
// not synchronously enqueue React state updates during an effect.
let snapshot = { items: [], loading: true, error: '' };
let requestNumber = 0;
const subscribers = new Set();

function getSnapshot() {
  return snapshot;
}

function subscribe(listener) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

function publish(next) {
  snapshot = next;
  subscribers.forEach((listener) => listener());
}

async function refresh() {
  const currentRequest = ++requestNumber;
  try {
    const result = await v1.get('/student/assessments');
    if (currentRequest === requestNumber) {
      publish({ items: result.items || [], loading: false, error: '' });
    }
  } catch (cause) {
    if (currentRequest === requestNumber) {
      publish({ items: [], loading: false, error: cause.message });
    }
  }
}

export function useStudentAssessments(enabled = true) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    refresh();
    const check = () => {
      if (active && !document.hidden) refresh();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('aiclub:assessments-changed', check);
    const timer = window.setInterval(check, 45_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('aiclub:assessments-changed', check);
    };
  }, [enabled]);

  return {
    items: enabled ? state.items : [],
    loading: enabled && state.loading,
    error: enabled ? state.error : '',
    refresh,
  };
}
