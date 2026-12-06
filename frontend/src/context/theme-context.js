import { createContext } from 'react';

export const ThemeContext = createContext(null);
export const THEME_STORAGE_KEY = 'aiclub-theme';

export function readSavedTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dark' || saved === 'light' ? saved : null;
  } catch {
    return null;
  }
}

export function systemTheme() {
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export function initialTheme() {
  return readSavedTheme() || systemTheme();
}
