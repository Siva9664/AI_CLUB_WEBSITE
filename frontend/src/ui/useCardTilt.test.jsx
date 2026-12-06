import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCardTilt } from './useCardTilt';

function Cards() {
  useCardTilt();
  return <div className="ui-card ui-card--interactive" data-testid="card"><span data-testid="inside">text</span></div>;
}

function media({ reduced = false, fine = true } = {}) {
  window.matchMedia = vi.fn((query) => ({
    matches: query.includes('reduced-motion') ? reduced : query.includes('pointer: fine') ? fine : false,
    media: query, addEventListener() {}, removeEventListener() {},
  }));
}

function pointer(target, pointerType = 'mouse') {
  const event = new MouseEvent('pointermove', { bubbles: true, clientX: 90, clientY: 10 });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  target.dispatchEvent(event);
}

function setup(options) {
  media(options);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { callback(0); return 1; });
  const view = render(<Cards />);
  const card = view.getByTestId('card');
  card.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  return { card, inside: view.getByTestId('inside') };
}

describe('useCardTilt', () => {
  it('tilts an interactive card toward a mouse pointer by at most a few degrees', () => {
    const { card, inside } = setup();
    pointer(inside);
    expect(card.style.getPropertyValue('--tilt-x')).toBe('2.40deg');
    expect(card.style.getPropertyValue('--tilt-y')).toBe('2.40deg');
    pointer(document.body);
    expect(card.style.getPropertyValue('--tilt-x')).toBe('');
  });

  it('does nothing when the visitor prefers reduced motion', () => {
    const { card, inside } = setup({ reduced: true });
    pointer(inside);
    expect(card.style.getPropertyValue('--tilt-x')).toBe('');
  });

  it('does nothing for touch input', () => {
    const { card, inside } = setup({ fine: false });
    pointer(inside, 'touch');
    expect(card.style.getPropertyValue('--tilt-x')).toBe('');
  });
});
