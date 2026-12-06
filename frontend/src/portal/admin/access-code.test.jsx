import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeRemaining, groupCode, useAccessCode } from './access-code';

describe('access code countdown', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-03-01T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('computes whole seconds and never goes negative', () => {
    expect(codeRemaining(10_000, 0)).toBe(10);
    expect(codeRemaining(10_000, 9_001)).toBe(1);
    expect(codeRemaining(10_000, 20_000)).toBe(0);
    expect(codeRemaining(null, 0)).toBe(0);
  });

  it('groups a six-digit code', () => {
    expect(groupCode('123456')).toBe('123 456');
    expect(groupCode('')).toBe('');
  });

  it('counts down from expires_in and fetches the next code at zero', async () => {
    const codes = [{ code: '111111', expires_in: 60, window_seconds: 60 }, { code: '222222', expires_in: 60, window_seconds: 60 }];
    const request = vi.fn(async () => codes.shift());
    const { result } = renderHook(() => useAccessCode('a1', { request, tickMs: 100 }));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.code).toBe('111111');
    expect(result.current.remaining).toBe(60);
    expect(request).toHaveBeenCalledWith('/admin/assessments/a1/access-code');

    await act(async () => { await vi.advanceTimersByTimeAsync(25_000); });
    expect(result.current.remaining).toBe(35);
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(35_200); });
    expect(request).toHaveBeenCalledTimes(2);
    expect(result.current.code).toBe('222222');
    expect(result.current.remaining).toBeGreaterThan(55);
  });

  it('reports an error when the assessment has no code', async () => {
    const request = vi.fn(async () => { throw Object.assign(new Error('Access codes exist only while the assessment is published.'), { status: 409 }); });
    const { result } = renderHook(() => useAccessCode('a1', { request }));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.error.status).toBe(409);
    expect(result.current.code).toBe('');
    expect(result.current.remaining).toBe(0);
  });
});
