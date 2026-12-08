import { describe, expect, it, vi } from 'vitest';
import { retryImport } from './lazy-route';

const now = () => Promise.resolve();

describe('retryImport', () => {
  it('returns the module on the first success without waiting', async () => {
    const load = vi.fn().mockResolvedValue({ default: 'page' });
    const wait = vi.fn(now);
    await expect(retryImport(load, { wait })()).resolves.toEqual({ default: 'page' });
    expect(load).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
  });

  it('waits and retries once after a failed import', async () => {
    const load = vi.fn().mockRejectedValueOnce(new TypeError('Importing a module script failed.')).mockResolvedValue({ default: 'page' });
    const wait = vi.fn(now);
    await expect(retryImport(load, { wait, delay: 800 })()).resolves.toEqual({ default: 'page' });
    expect(wait).toHaveBeenCalledWith(800);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('passes the second failure on to the error boundary', async () => {
    const load = vi.fn().mockRejectedValue(new TypeError('Failed to fetch dynamically imported module'));
    await expect(retryImport(load, { wait: now })()).rejects.toThrow('Failed to fetch dynamically imported module');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
