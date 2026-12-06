import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../lib/apiV1';
import { isRetryable, retryBusy } from './exam-model';

const busy = (retryAfter) => new ApiError('busy', { status: 503, code: 'SERVER_BUSY', retryAfter });
const noJitter = { random: () => 0.5 };

describe('retryBusy', () => {
  it('retries busy and unreachable servers, never client errors', () => {
    expect([0, 429, 502, 503, 504].every((status) => isRetryable({ status }))).toBe(true);
    expect([400, 401, 403, 404, 409, 422, 500].some((status) => isRetryable({ status }))).toBe(false);
  });

  it('waits Retry-After (or 1, 2, 4 s) and succeeds once the server recovers', async () => {
    const sleep = vi.fn(async () => {});
    const request = vi.fn().mockRejectedValueOnce(busy(2)).mockRejectedValueOnce(busy()).mockResolvedValueOnce('saved');
    await expect(retryBusy(request, { sleep, ...noJitter })).resolves.toBe('saved');
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([2000, 2000]);
  });

  it('gives up after the last attempt and does not retry wrong codes or long rate limits', async () => {
    const sleep = vi.fn(async () => {});
    await expect(retryBusy(vi.fn().mockRejectedValue(busy()), { sleep, attempts: 3, ...noJitter })).rejects.toMatchObject({ status: 503 });
    expect(sleep).toHaveBeenCalledTimes(2);
    const wrongCode = vi.fn().mockRejectedValue(new ApiError('wrong', { status: 403, code: 'INVALID_ACCESS_CODE' }));
    await expect(retryBusy(wrongCode, { sleep })).rejects.toMatchObject({ status: 403 });
    expect(wrongCode).toHaveBeenCalledTimes(1);
    const limited = vi.fn().mockRejectedValue(new ApiError('slow down', { status: 429, retryAfter: 600 }));
    await expect(retryBusy(limited, { sleep })).rejects.toMatchObject({ status: 429 });
    expect(limited).toHaveBeenCalledTimes(1);
  });

  it('spreads retries with jitter so a whole hall does not retry at the same moment', async () => {
    const waits = [];
    for (const random of [0, 0.999]) {
      const sleep = vi.fn(async (ms) => { waits.push(ms); });
      await retryBusy(vi.fn().mockRejectedValueOnce(busy(4)).mockResolvedValue('ok'), { sleep, random: () => random });
    }
    expect(waits[0]).toBe(3000);
    expect(waits[1]).toBeGreaterThan(4900);
  });
});
