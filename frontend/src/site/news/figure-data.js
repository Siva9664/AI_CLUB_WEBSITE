// Shared, three.js-free helpers for an article's verified data figure (see backend app/services/news/figures.py):
// a two-way table with one value per pair of an X category and a Z series. Used by the static view, the table and
// the lazily loaded 3D view, so all three read the same numbers the same way.

// Categorical hues in fixed order (the dataviz reference palette, validated for colour-vision deficiency), stepped
// separately for the light and the dark surface. A series keeps its slot: colour follows the series, never its rank.
export const SERIES = {
  light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};

export function theme() {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export const seriesColor = (index, mode = theme()) => SERIES[mode][index % SERIES[mode].length];

/** True when the figure has the shape the server guarantees (defensive: a broken figure is simply not drawn). */
export function validFigure(figure) {
  const columns = figure?.x?.categories?.length || 0;
  const series = figure?.z?.categories?.length || 0;
  return columns >= 2 && series >= 2 && Array.isArray(figure.values) && figure.values.length === series
    && figure.values.every((row) => Array.isArray(row) && row.length === columns && row.every((value) => Number.isFinite(value) && value >= 0));
}

export function maxValue(figure) {
  return Math.max(0, ...figure.values.flat());
}

/** "1,234.5 points": the value as written in the source, with its unit. */
export function formatValue(value, unit = '') {
  const text = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value);
  if (!unit) return text;
  return unit === '%' ? `${text}%` : `${text} ${unit}`;
}

/** Up to five round tick values from 0 to at least `max` (for the value axis). */
export function ticks(max) {
  if (!(max > 0)) return [0, 1];
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) || rough;
  const values = [];
  for (let value = 0; value < max + step * 0.999; value += step) values.push(Number(value.toPrecision(12)));
  return values;
}

/** The text a screen reader hears for the figure: what it shows and where the largest value is. */
export function describe(figure) {
  let best = { value: -1, x: 0, z: 0 };
  figure.values.forEach((row, z) => row.forEach((value, x) => { if (value > best.value) best = { value, x, z }; }));
  return `3D bar chart of ${figure.value.label}${figure.value.unit ? ` (${figure.value.unit})` : ''} by ${figure.x.label} and ${figure.z.label}. `
    + `Highest: ${figure.x.categories[best.x]}, ${figure.z.categories[best.z]}, ${formatValue(best.value, figure.value.unit)}. `
    + 'All values are in the table below.';
}
