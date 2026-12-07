import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Every table styled .ui-table must sit directly inside the shared scroller (.ui-table-wrap or
// .ui-table-scroll), which keeps a wide table from making the whole page scroll sideways.
const SRC = path.resolve(__dirname, '..');
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  if (statSync(full).isDirectory()) return files(full);
  return /\.jsx$/.test(name) && !/\.test\.jsx$/.test(name) ? [full] : [];
});

describe('ui-table scrolling', () => {
  it('wraps every ui-table in the shared horizontal scroller', () => {
    const unwrapped = [];
    for (const file of files(SRC)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/<table className="ui-table\b/g)) {
        const before = source.slice(Math.max(0, match.index - 200), match.index);
        const opener = before.slice(before.lastIndexOf('<div'));
        if (!/className="(ui-table-wrap|ui-table-scroll)\b[^"]*"[^>]*>\s*$/.test(opener)) unwrapped.push(`${path.relative(SRC, file)} at offset ${match.index}`);
      }
    }
    expect(unwrapped).toEqual([]);
  });

  it('the scroller scrolls and is the containing block of positioned cell content (.sr-only link text)', () => {
    const css = readFileSync(path.resolve(__dirname, 'app.css'), 'utf8');
    const rule = css.match(/\.ui-table-wrap, \.ui-table-scroll \{([^}]*)\}/);
    expect(rule?.[1]).toMatch(/overflow-x:\s*auto/);
    expect(rule?.[1]).toMatch(/position:\s*relative/);
  });
});
