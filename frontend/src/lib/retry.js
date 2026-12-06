// Retrying requests that met a busy or briefly unreachable server (see retryBusy).
const RETRYABLE = new Set([0, 429, 502, 503, 504]);

/** A busy or briefly unreachable server: 503 SERVER_BUSY, 429 from the proxy, gateway errors, no connection. */
export function isRetryable(error) {
  return RETRYABLE.has(error?.status);
}

/**
 * Runs `request` again while the server is busy, waiting Retry-After (or 1, 2, 4 … s) with ±25 % jitter so a
 * whole exam hall does not retry in step. Only for requests that are safe to repeat: answer saves (ordered by
 * client_seq), submit (Idempotency-Key), loading an attempt, starting (which resumes an existing attempt) and
 * signing in.
 * `retryOn` narrows which errors are retried. A 429 that asks for a longer wait than `maxWaitMs` (a real rate limit) is returned at once.
 */
export async function retryBusy(request, { attempts = 4, baseMs = 1000, maxWaitMs = 8000, onWait, retryOn = isRetryable,
  sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), random = Math.random } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      const hinted = error?.retryAfter ? error.retryAfter * 1000 : baseMs * 2 ** (attempt - 1);
      if (attempt >= attempts || !retryOn(error) || hinted > maxWaitMs) throw error;
      const wait = Math.round(hinted * (0.75 + random() * 0.5));
      onWait?.(wait, attempt, error);
      await sleep(wait);
    }
  }
}
