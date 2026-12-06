import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ThemeToggle from '../site/ThemeToggle';
import { ThemeProvider } from './ThemeContext';
import { THEME_STORAGE_KEY } from './theme-context';

function renderToggle() {
  return render(<ThemeProvider><ThemeToggle /></ThemeProvider>);
}

describe('theme persistence', () => {
  it('defaults to the system preference when nothing is saved', () => {
    window.matchMedia = vi.fn((query) => ({ matches: query.includes('light'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    renderToggle();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('switch', { name: 'Dark theme' })).toHaveAttribute('aria-checked', 'false');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('uses the saved theme over the system preference', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    window.matchMedia = vi.fn((query) => ({ matches: query.includes('light'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    renderToggle();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('toggling saves the explicit choice and survives a remount (reload)', async () => {
    const user = userEvent.setup();
    const { unmount } = renderToggle();
    expect(document.documentElement.dataset.theme).toBe('dark');
    await user.click(screen.getByRole('switch', { name: 'Dark theme' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    unmount();
    document.documentElement.removeAttribute('data-theme');
    act(() => { renderToggle(); });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('switch', { name: 'Dark theme' })).toHaveAttribute('aria-checked', 'false');
  });

  it('the pre-paint script applies the saved theme before React loads', async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    const source = await import('../../public/theme-init.js?raw');
    new Function(source.default)();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});
