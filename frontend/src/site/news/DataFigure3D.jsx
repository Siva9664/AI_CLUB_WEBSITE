import { useMemo, useRef, useState } from 'react';
import { Vector3 } from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { describe, formatValue, maxValue, seriesColor, theme, ticks } from './figure-data';

const HEIGHT = 3.2; // the tallest tick, in cell units (the same scale as the static view)
const FOOT = 0.64; // a bar's width inside its 1 x 1 cell

function Bar({ position, height, color, active, onOver, onOut }) {
  return <mesh position={[position[0], height / 2, position[1]]} onPointerOver={(event) => { event.stopPropagation(); onOver(); }} onPointerOut={onOut}>
    <boxGeometry args={[FOOT, Math.max(height, 0.002), FOOT]} />
    <meshStandardMaterial color={color} emissive={color} emissiveIntensity={active ? 0.45 : 0} roughness={0.55} metalness={0.05} />
  </mesh>;
}

/**
 * Keeps the DOM labels (rendered beside the canvas, so they use the site's fonts and stay crisp) over their points in
 * the scene: each frame that renders, every label's 3D point is projected to the canvas and the label moved there.
 */
function LabelProjector({ labels, nodes }) {
  const point = useMemo(() => new Vector3(), []);
  useFrame(({ camera, size }) => {
    labels.forEach((label, index) => {
      const node = nodes.current[index];
      if (!node) return;
      point.set(...label.position).project(camera);
      const x = (point.x * 0.5 + 0.5) * size.width;
      const y = (-point.y * 0.5 + 0.5) * size.height;
      node.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      node.style.visibility = point.z > 1 ? 'hidden' : 'visible';
    });
  });
  return null;
}

/**
 * The interactive 3D view of a verified data figure (loaded lazily by DataFigure): one bar per X category and Z
 * series, value axis ticks, and every category named in place. The camera turns and zooms but does not pan, so the
 * figure cannot be lost; rendering happens only on change (frameloop "demand"), and reduced-motion readers who open
 * this view get no easing.
 */
export default function DataFigure3D({ figure, reduced = false, onHover }) {
  const [active, setActive] = useState(null);
  const mode = theme();
  const { columns, rows, top, scale } = useMemo(() => {
    const highest = ticks(maxValue(figure)).at(-1) || 1;
    return { columns: figure.x.categories.length, rows: figure.z.categories.length, top: highest, scale: HEIGHT / highest };
  }, [figure]);
  const x0 = -columns / 2;
  const z0 = -rows / 2;
  const span = Math.max(columns, rows);
  const unit = figure.value.unit;
  const set = (next) => { setActive(next); onHover?.(next); };
  const nodes = useRef([]);
  const labels = useMemo(() => [
    ...ticks(top).map((value) => ({ key: `tick-${value}`, text: formatValue(value), position: [x0 - 0.45, value * scale, -z0 + 0.45], className: 'news-figure3d__tick' })),
    { key: 'axis', text: `${figure.value.label}${unit ? ` (${unit})` : ''}`, position: [x0 - 0.45, HEIGHT + 0.6, -z0 + 0.45], className: 'news-figure3d__axis' },
    ...figure.x.categories.map((name, x) => ({ key: `x-${name}`, text: name, position: [x0 + x + 0.5, -0.05, -z0 + 0.75], className: 'news-figure3d__label' })),
    ...figure.z.categories.map((name, z) => ({ key: `z-${name}`, text: name, position: [-x0 + 0.7, 0, z0 + z + 0.5], className: 'news-figure3d__label' })),
  ], [figure, top, scale, x0, z0, unit]);

  return <div className="news-figure3d" role="img" aria-label={describe(figure)}>
    <Canvas frameloop="demand" dpr={[1, 1.5]} camera={{ position: [span * 1.35, span + 2.2, span * 1.75], fov: 38, near: 0.1, far: 200 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }} onPointerMissed={() => set(null)}>
      <ambientLight intensity={mode === 'light' ? 1.1 : 0.8} />
      <directionalLight position={[6, 10, 8]} intensity={1.4} />
      <directionalLight position={[-6, 4, -4]} intensity={0.35} />
      <gridHelper args={[span + 1, span + 1, mode === 'light' ? '#94a3b8' : '#475569', mode === 'light' ? '#cbd5e1' : '#1e293b']} position={[0, 0, 0]} />
      {figure.values.map((row, z) => row.map((value, x) => <Bar key={`${x}-${z}`} position={[x0 + x + 0.5, z0 + z + 0.5]} height={value * scale}
        color={seriesColor(z, mode)} active={active?.x === x && active?.z === z} onOver={() => set({ x, z })} onOut={() => set(null)} />))}
      <mesh position={[x0 - 0.2, HEIGHT / 2, -z0 + 0.2]}><boxGeometry args={[0.02, HEIGHT, 0.02]} /><meshBasicMaterial color={mode === 'light' ? '#64748b' : '#94a3b8'} /></mesh>
      <LabelProjector labels={labels} nodes={nodes} />
      <OrbitControls makeDefault enablePan={false} enableDamping={!reduced} minDistance={span * 0.9} maxDistance={span * 3.2}
        minPolarAngle={0.2} maxPolarAngle={Math.PI / 2 - 0.08} target={[0, HEIGHT * 0.42, 0]} />
    </Canvas>
    <div className="news-figure3d__labels" aria-hidden="true">
      {labels.map((label, index) => <span key={label.key} ref={(node) => { nodes.current[index] = node; }} className={label.className} style={{ visibility: 'hidden' }}>{label.text}</span>)}
    </div>
  </div>;
}
