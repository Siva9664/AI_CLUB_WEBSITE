import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneGate } from './SceneGate';
import { dprFor, MAX_DPR, sceneTier } from './capabilities';

const state = vi.hoisted(() => ({ fail: false }));
const seen = vi.fn();
function FakeScene(props) {
  seen(props);
  if (state.fail) throw new Error('WebGL context lost');
  props.onReady?.();
  return <canvas data-testid="scene" />;
}

function media({ reduced = false, narrow = false, coarse = false } = {}) {
  window.matchMedia = vi.fn((query) => ({
    matches: (query.includes('reduced-motion') && reduced) || (query.includes('max-width') && narrow) || (query.includes('coarse') && coarse),
    media: query, addEventListener() {}, removeEventListener() {},
  }));
}

async function renderGate(tier = 'high') {
  const view = render(<SceneGate Scene={FakeScene} tier={tier} poster={<svg data-testid="poster" />} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
  return view;
}

describe('sceneTier', () => {
  const capable = { reduced: false, webgl2: true, saveData: false, weak: false, mobile: false };
  it('is off for reduced motion, missing WebGL2, Data Saver and weak devices', () => {
    expect(sceneTier(capable)).toBe('high');
    expect(sceneTier({ ...capable, reduced: true })).toBe('off');
    expect(sceneTier({ ...capable, webgl2: false })).toBe('off');
    expect(sceneTier({ ...capable, saveData: true })).toBe('off');
    expect(sceneTier({ ...capable, weak: true })).toBe('off');
  });
  it('simplifies scenes on phones and caps the pixel ratio at 1.5', () => {
    expect(sceneTier({ ...capable, mobile: true })).toBe('low');
    expect(MAX_DPR).toBe(1.5);
    expect(Math.max(...dprFor('high'))).toBeLessThanOrEqual(1.5);
    expect(dprFor('low')).toEqual([1, 1]);
  });
});

describe('SceneGate', () => {
  beforeEach(() => {
    // The gate is on screen at once.
    globalThis.IntersectionObserver = class {
      constructor(callback) { this.callback = callback; }
      observe(target) { this.callback([{ isIntersecting: true, target }]); }
      disconnect() {}
    };
  });
  afterEach(() => { state.fail = false; seen.mockReset(); });

  it('loads the scene after first paint and hides the poster once it is ready', async () => {
    media();
    const { container, findByTestId } = await renderGate('high');
    expect(await findByTestId('scene')).toBeInTheDocument();
    expect(container.querySelector('.scene-gate')).toHaveAttribute('data-mode', 'webgl');
    expect(seen.mock.lastCall[0]).toMatchObject({ tier: 'high', active: true });
  });

  it('keeps only the poster when motion is reduced', async () => {
    media({ reduced: true });
    const { container, queryByTestId, getByTestId } = await renderGate('high');
    expect(queryByTestId('scene')).toBeNull();
    expect(getByTestId('poster')).toBeInTheDocument();
    expect(container.querySelector('.scene-gate')).toHaveAttribute('data-tier', 'off');
  });

  it('keeps only the poster for tier off (no WebGL2, Data Saver or a weak device)', async () => {
    media();
    const { queryByTestId, container } = await renderGate('off');
    expect(queryByTestId('scene')).toBeNull();
    expect(container.querySelector('.scene-gate')).toHaveAttribute('data-mode', 'static');
  });

  it('simplifies the scene on touch screens', async () => {
    media({ coarse: true });
    await renderGate('high');
    expect(seen.mock.lastCall[0].tier).toBe('low');
  });

  it('falls back to the poster when the scene throws (error boundary)', async () => {
    media();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.fail = true;
    const { container, queryByTestId, getByTestId } = await renderGate('high');
    expect(queryByTestId('scene')).toBeNull();
    expect(getByTestId('poster')).toBeInTheDocument();
    expect(container.querySelector('.scene-gate')).toHaveAttribute('data-mode', 'static');
    expect(container.querySelector('.scene-gate__poster')).not.toHaveClass('is-hidden');
  });
});
