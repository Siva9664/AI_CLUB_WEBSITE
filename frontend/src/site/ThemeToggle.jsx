import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/useTheme';
import { cx } from '../ui';

/** Neumorphic dark/light switch. Checked = dark theme. */
export default function ThemeToggle({ className, showLabel = false }) {
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';
  return <button type="button" role="switch" aria-checked={dark} aria-label="Dark theme" title={dark ? 'Switch to light theme' : 'Switch to dark theme'} onClick={toggleTheme} className={cx('theme-switch', className)}>
    <span className="theme-switch__track" aria-hidden="true">
      <Sun size={13} className="theme-switch__icon theme-switch__icon--sun" />
      <Moon size={13} className="theme-switch__icon theme-switch__icon--moon" />
      <span className="theme-switch__thumb">{dark ? <Moon size={12} /> : <Sun size={12} />}</span>
    </span>
    {showLabel && <span className="text-sm font-semibold text-ink">{dark ? 'Dark' : 'Light'} theme</span>}
  </button>;
}
