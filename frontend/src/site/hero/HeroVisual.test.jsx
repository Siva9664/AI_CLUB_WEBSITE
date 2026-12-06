import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../context/ThemeContext';
import HeroVisual from './HeroVisual';

vi.mock('./network-layout', async (original) => ({ ...(await original()), hasWebGL: () => true }));
vi.mock('./NeuralScene', () => ({ default: () => <canvas data-testid="webgl-scene" /> }));

function prefersReducedMotion(reduced) {
  window.matchMedia = vi.fn((query) => ({
    matches: reduced && query.includes('prefers-reduced-motion'), media: query,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
}

async function renderHero() {
  const view = render(<ThemeProvider><HeroVisual /></ThemeProvider>);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
  return view;
}

describe('HeroVisual', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows only the static image when the visitor prefers reduced motion', async () => {
    prefersReducedMotion(true);
    const { container, queryByTestId } = await renderHero();
    expect(container.querySelector('.hero-visual svg')).not.toBeNull();
    expect(queryByTestId('webgl-scene')).toBeNull();
    expect(container.querySelector('.hero-visual')).toHaveAttribute('data-mode', 'static');
  });

  it('loads the 3D scene after first paint when motion is allowed', async () => {
    prefersReducedMotion(false);
    const { findByTestId, container } = await renderHero();
    expect(await findByTestId('webgl-scene')).toBeInTheDocument();
    expect(container.querySelector('.hero-visual svg')).not.toBeNull();
  });
});
