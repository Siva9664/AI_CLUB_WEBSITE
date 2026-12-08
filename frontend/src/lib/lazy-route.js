import { lazy } from 'react';

export const RETRY_DELAY_MS = 800;

/**
 * Loads a route chunk once more after a short pause when the first import fails.
 *
 * A failed import has two common causes. One is a network blip, where the second attempt usually succeeds.
 * The other is the user leaving the page while the chunk is still loading. WebKit cancels the load and rejects
 * the import before the old page goes away, which would otherwise flash the crash screen and log an error.
 * When the page is leaving, the retry timer never fires because the document is gone. Only a second failure
 * reaches the route's error boundary.
 */
export function retryImport(load, { delay = RETRY_DELAY_MS, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  return () => load().catch(() => wait(delay).then(load));
}

export function lazyRoute(load, options) {
  return lazy(retryImport(load, options));
}
