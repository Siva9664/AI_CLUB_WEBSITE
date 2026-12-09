import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Box, Image as ImageIcon } from 'lucide-react';
import { hasWebGL2, prefersSaveData } from '../../three/capabilities';
import { useInView } from '../../three/visibility';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { ErrorBoundary } from '../../ui/ErrorBoundary';
import { Button } from '../../ui';
import { OutboundLink } from '../ExternalLink';
import { describe, formatValue, maxValue, seriesColor, ticks, validFigure } from './figure-data';

// three.js, React Three Fiber and drei load only when an article with a figure is open and the figure is near the view.
const DataFigure3D = lazy(() => import('./DataFigure3D'));

const COS = Math.cos(Math.PI / 6);
const SIN = Math.sin(Math.PI / 6);
const FOOT = [0.18, 0.82]; // a bar's footprint inside its cell: a clear gap between neighbours
const HEIGHT = 3.2; // the tallest bar, in cell units

/**
 * The static view: the same bars drawn isometrically in SVG. It is the view without WebGL, with Data Saver or reduced
 * motion, while the 3D code loads, and whenever the 3D view fails. Each bar names its values on hover (and the table
 * below lists every value), so nothing depends on colour or on the 3D view.
 */
export function StaticFigure({ figure }) {
  const geometry = useMemo(() => {
    const columns = figure.x.categories.length;
    const rows = figure.z.categories.length;
    const top = ticks(maxValue(figure)).at(-1) || 1;
    const scale = HEIGHT / top;
    const point = (x, z, h = 0) => [(x - z) * COS, (x + z) * SIN - h * scale];
    const bars = [];
    figure.values.forEach((row, z) => row.forEach((value, x) => bars.push({ x, z, value })));
    bars.sort((a, b) => (a.x + a.z) - (b.x + b.z) || a.x - b.x); // back to front
    const corners = [point(0, 0, top), point(columns, rows), point(columns + 1.6, 0), point(0, rows + 1.6), point(-0.8, 0, top)];
    const xs = corners.map(([x]) => x);
    const ys = corners.map(([, y]) => y);
    return { columns, rows, top, point, bars, box: [Math.min(...xs) - 1.4, Math.min(...ys) - 0.4, Math.max(...xs) - Math.min(...xs) + 2.8, Math.max(...ys) - Math.min(...ys) + 1] };
  }, [figure]);
  const { columns, rows, top, point, bars, box } = geometry;
  const poly = (points) => points.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');
  const unit = figure.value.unit;
  return <svg viewBox={box.map((value) => value.toFixed(3)).join(' ')} className="news-figure__svg" role="img" aria-label={describe(figure)}>
    <polygon points={poly([point(0, 0), point(columns, 0), point(columns, rows), point(0, rows)])} className="news-figure__floor" />
    {ticks(top).map((value) => {
      const [x, y] = point(0, 0, value);
      return <g key={value} className="news-figure__tick">
        <polyline points={poly([point(0, rows, value), point(0, 0, value), point(columns, 0, value)])} />
        <text x={x - 0.15} y={y + 0.08} textAnchor="end">{formatValue(value)}</text>
      </g>;
    })}
    {bars.map(({ x, z, value }) => {
      const [a, b] = FOOT;
      const color = seriesColor(z);
      const topFace = [point(x + a, z + a, value), point(x + b, z + a, value), point(x + b, z + b, value), point(x + a, z + b, value)];
      const right = [point(x + b, z + a), point(x + b, z + b), point(x + b, z + b, value), point(x + b, z + a, value)];
      const left = [point(x + a, z + b), point(x + b, z + b), point(x + b, z + b, value), point(x + a, z + b, value)];
      return <g key={`${x}-${z}`} className="news-figure__bar">
        <title>{`${figure.x.categories[x]}, ${figure.z.categories[z]}: ${formatValue(value, unit)}`}</title>
        <polygon points={poly(left)} fill={color} /><polygon points={poly(left)} className="news-figure__shade-1" />
        <polygon points={poly(right)} fill={color} /><polygon points={poly(right)} className="news-figure__shade-2" />
        <polygon points={poly(topFace)} fill={color} />
      </g>;
    })}
    {figure.x.categories.map((name, x) => {
      const [px, py] = point(x + 0.5, rows + 0.25);
      return <text key={name} x={px} y={py + 0.2} textAnchor="end" className="news-figure__label">{name}</text>;
    })}
    {figure.z.categories.map((name, z) => {
      const [px, py] = point(columns + 0.25, z + 0.5);
      return <text key={name} x={px} y={py + 0.2} textAnchor="start" className="news-figure__label">{name}</text>;
    })}
    {(() => { const [x, y] = point(0, 0, top); return <text x={x} y={y - 0.35} textAnchor="middle" className="news-figure__axis">{figure.value.label}{unit ? ` (${unit})` : ''}</text>; })()}
  </svg>;
}

/** Every value, readable without the chart: one row per X category, one column per Z series, units in the header. */
export function FigureTable({ figure }) {
  const unit = figure.value.unit;
  return <div className="news-figure__table overflow-x-auto" tabIndex={0} role="region" aria-label={`${figure.title}: data table`}>
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">{figure.title}. {figure.value.label}{unit ? ` in ${unit}` : ''} by {figure.x.label} and {figure.z.label}.</caption>
      <thead><tr>
        <th scope="col" className="text-left">{figure.x.label}</th>
        {figure.z.categories.map((name, z) => <th key={name} scope="col" className="text-right">
          <span className="inline-flex items-center gap-1.5"><span className="news-figure__key" style={{ background: seriesColor(z) }} aria-hidden="true" />{name}</span>
        </th>)}
      </tr></thead>
      <tbody>{figure.x.categories.map((name, x) => <tr key={name}>
        <th scope="row" className="text-left font-medium">{name}</th>
        {figure.values.map((row, z) => <td key={figure.z.categories[z]} className="text-right tabular-nums">{formatValue(row[x], unit)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

/**
 * An article's verified data figure: title, an interactive 3D bar view (WebGL, loaded on demand) or its static SVG
 * equivalent, a legend, the full data table with units, and the source the numbers were taken from. Reduced-motion
 * readers start on the static view and may open the 3D view themselves; without WebGL only the static view exists.
 */
export default function DataFigure({ figure }) {
  const ref = useRef(null);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [webgl] = useState(() => hasWebGL2());
  const [choice, setChoice] = useState(null); // the reader's own choice: '3d' | 'static'
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState(null);
  const near = useInView(ref, '300px');
  if (!validFigure(figure)) return null;
  const automatic = webgl && !reduced && !prefersSaveData() ? '3d' : 'static';
  const view = failed || !webgl ? 'static' : choice || automatic;
  const show3d = view === '3d' && near;
  const unit = figure.value.unit;
  const readout = hover ? `${figure.x.categories[hover.x]}, ${figure.z.categories[hover.z]}: ${formatValue(figure.values[hover.z][hover.x], unit)}` : '';
  return <figure ref={ref} className="news-figure m-0 grid gap-4" aria-label={figure.title}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="grid gap-1">
        <h2 className="m-0 text-lg">{figure.title}</h2>
        {figure.description && <p className="m-0 text-sm text-muted">{figure.description}</p>}
      </div>
      {webgl && !failed && <div className="flex gap-2" role="group" aria-label="Figure view">
        <Button size="sm" icon={Box} aria-pressed={view === '3d'} onClick={() => setChoice('3d')}>3D view</Button>
        <Button size="sm" icon={ImageIcon} aria-pressed={view === 'static'} onClick={() => setChoice('static')}>Static view</Button>
      </div>}
    </div>
    <div className="news-figure__stage" data-view={view}>
      {show3d
        ? <ErrorBoundary fallback={<StaticFigure figure={figure} />} onError={() => setFailed(true)}>
          <Suspense fallback={<StaticFigure figure={figure} />}>
            <DataFigure3D figure={figure} reduced={reduced} onHover={setHover} />
          </Suspense>
        </ErrorBoundary>
        : <StaticFigure figure={figure} />}
    </div>
    <p className="m-0 min-h-5 text-sm text-muted" aria-hidden="true">
      {view === '3d' ? readout || 'Drag to turn the figure, scroll or pinch to zoom; point at a bar for its value.' : !webgl ? 'Static view: this device does not offer WebGL for the 3D view.' : readout}
    </p>
    <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-sm" aria-label={`${figure.z.label} (colour key)`}>
      {figure.z.categories.map((name, z) => <li key={name} className="inline-flex items-center gap-1.5"><span className="news-figure__key" style={{ background: seriesColor(z) }} aria-hidden="true" />{name}</li>)}
    </ul>
    <FigureTable figure={figure} />
    <figcaption className="text-xs text-subtle">
      {figure.value.label}{unit ? ` (${unit})` : ''} by {figure.x.label} and {figure.z.label}. Source:{' '}
      <OutboundLink href={figure.source.url} className="text-link">{figure.source.name}</OutboundLink>. Values are copied from the source as published.
    </figcaption>
  </figure>;
}
