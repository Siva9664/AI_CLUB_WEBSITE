import { useSyncExternalStore } from 'react';

let currentTime = Date.now();
const listeners = new Set();
let timer = null;

function getSnapshot() {
  return currentTime;
}

function subscribe(listener) {
  listeners.add(listener);
  if (!timer) {
    currentTime = Date.now();
    timer = window.setInterval(() => {
      currentTime = Date.now();
      listeners.forEach((notify) => notify());
    }, 30_000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      window.clearInterval(timer);
      timer = null;
    }
  };
}

export function useClockNow() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
