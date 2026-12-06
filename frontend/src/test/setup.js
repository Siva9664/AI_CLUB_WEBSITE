import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

function mediaQueryList(query, matches = false) {
  return { matches, media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() };
}

beforeEach(() => {
  window.matchMedia = vi.fn((query) => mediaQueryList(query, false));
  window.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  // jsdom has no WebGL: the hero renders its static SVG fallback in tests.
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null);
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  vi.unstubAllGlobals();
});
