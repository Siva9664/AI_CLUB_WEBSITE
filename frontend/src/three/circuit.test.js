import { describe, expect, it } from 'vitest';
import { buildCircuit, pointOnTrace } from './circuit';

describe('buildCircuit', () => {
  it('lays out one trace per pin on all four sides, deterministically', () => {
    const a = buildCircuit({ pinsPerSide: 5 });
    expect(a.pins).toHaveLength(20);
    expect(a.traces).toHaveLength(20);
    expect(buildCircuit({ pinsPerSide: 5 })).toEqual(a);
  });

  it('starts every trace outside the chip and keeps it within reach', () => {
    const half = 1.1;
    const reach = 2.6;
    for (const { points, length } of buildCircuit({ half, reach }).traces) {
      expect(Math.max(Math.abs(points[0][0]), Math.abs(points[0][1]))).toBeGreaterThan(half);
      expect(length).toBeGreaterThan(0);
      expect(length).toBeLessThanOrEqual(reach * 1.5);
    }
  });
});

describe('pointOnTrace', () => {
  const trace = { points: [[0, 0], [1, 0], [1, 1]], length: 2 };
  it('interpolates by length across segments and clamps the ends', () => {
    expect(pointOnTrace(trace, 0)).toEqual([0, 0]);
    expect(pointOnTrace(trace, 0.25)).toEqual([0.5, 0]);
    expect(pointOnTrace(trace, 0.75)).toEqual([1, 0.5]);
    expect(pointOnTrace(trace, 2)).toEqual([1, 1]);
    expect(pointOnTrace(trace, -1)).toEqual([0, 0]);
  });
});
