import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Every text colour token must reach WCAG AA (4.5:1) on every surface, in both themes, including
// badges, which put the tone on its own tinted "-soft" background over a surface.
const css = readFileSync(path.resolve(__dirname, 'app.css'), 'utf8');

function block(selector) {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
}

const rgb = (value) => {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) return { channels: [0, 2, 4].map((index) => parseInt(hex[1].slice(index, index + 2), 16)), alpha: 1 };
  const parts = value.match(/^rgba?\(([^)]+)\)$/)[1].split(',').map(Number);
  return { channels: parts.slice(0, 3), alpha: parts[3] ?? 1 };
};
const over = (top, base) => top.channels.map((channel, index) => channel * top.alpha + base[index] * (1 - top.alpha));
const luminance = (channels) => {
  const [r, g, b] = channels.map((value) => { const c = value / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };

const THEMES = { dark: block(':root[data-theme="dark"]'), light: block(':root[data-theme="light"]') };
const SURFACES = ['bg', 'surface-solid', 'surface-2', 'surface-3', 'glass-card'];
const TEXT = ['ink', 'muted', 'subtle', 'link', 'violet-ink', 'danger', 'success', 'warning'];
const BADGES = { link: 'info-soft', 'violet-ink': 'violet-soft', success: 'success-soft', warning: 'warning-soft', danger: 'danger-soft' };

describe.each(Object.entries(THEMES))('%s theme tokens', (theme, tokens) => {
  it('defines every token the checks need', () => {
    for (const name of [...SURFACES, ...TEXT, ...Object.values(BADGES)]) expect(tokens[name], `${theme} --${name}`).toBeTruthy();
  });

  // A translucent surface is measured where it is placed: over the page background.
  const solid = (surface) => over(rgb(tokens[surface]), rgb(tokens.bg).channels);

  it.each(TEXT)('--%s reaches 4.5:1 on every surface', (name) => {
    for (const surface of SURFACES) {
      const ratio = contrast(rgb(tokens[name]).channels, solid(surface));
      expect(ratio, `${theme}: --${name} on --${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(Object.entries(BADGES))('badge text --%s reaches 4.5:1 on --%s over every surface', (name, soft) => {
    for (const surface of SURFACES) {
      const background = over(rgb(tokens[soft]), solid(surface));
      const ratio = contrast(rgb(tokens[name]).channels, background);
      expect(ratio, `${theme}: --${name} badge on --${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
