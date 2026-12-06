import { useMemo } from 'react';
import { buildNetwork, DESKTOP_LAYERS } from './network-layout';

/** Static SVG rendition of the hero network (reduced motion / no WebGL / loading). */
export default function NeuralFallback({ className }) {
  const { nodes, edges } = useMemo(() => buildNetwork({ layers: DESKTOP_LAYERS }), []);
  const project = (node) => ({ x: 500 + node.x * 100 + node.z * 14, y: 320 - node.y * 100 - node.z * 8 });
  return <svg className={className} viewBox="0 0 1000 640" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="nn-edge" x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor="var(--cyan)" stopOpacity="0.55" />
        <stop offset="1" stopColor="var(--violet)" stopOpacity="0.55" />
      </linearGradient>
      <radialGradient id="nn-node">
        <stop offset="0" stopColor="var(--ink)" stopOpacity="0.95" />
        <stop offset="0.45" stopColor="var(--cyan)" stopOpacity="0.9" />
        <stop offset="1" stopColor="var(--cyan)" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="nn-node-v">
        <stop offset="0" stopColor="var(--ink)" stopOpacity="0.95" />
        <stop offset="0.45" stopColor="var(--violet)" stopOpacity="0.9" />
        <stop offset="1" stopColor="var(--violet)" stopOpacity="0" />
      </radialGradient>
    </defs>
    <g stroke="url(#nn-edge)" strokeWidth="1" opacity="0.6">
      {edges.map(([a, b], index) => {
        const p = project(nodes[a]);
        const q = project(nodes[b]);
        return <line key={index} x1={p.x} y1={p.y} x2={q.x} y2={q.y} strokeOpacity={0.25 + 0.35 * ((nodes[a].z + 1.2) / 2.4)} />;
      })}
    </g>
    <g>
      {nodes.map((node, index) => {
        const p = project(node);
        const r = 7 + node.z * 2.2;
        return <circle key={index} cx={p.x} cy={p.y} r={Math.max(4, r)} fill={node.layer % 2 ? 'url(#nn-node-v)' : 'url(#nn-node)'} />;
      })}
    </g>
  </svg>;
}
