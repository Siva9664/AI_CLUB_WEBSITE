import { useEffect, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { View } from '@react-three/drei';
import { dprFor } from './capabilities';
import '../site/hero/three-setup';

// Section emblems: four procedural glyphs drawn by ONE shared WebGL canvas. Each glyph is a drei <View> that tracks
// its section's DOM slot (scissored viewport), so four emblems cost one context. Lazy-loaded by EmblemLayer.
const COLORS = { dark: { a: '#22d3ee', b: '#a78bfa', edge: '#e6eaf2' }, light: { a: '#0e7490', b: '#6d28d9', edge: '#0b1220' } };

function Spin({ children, speed = 0.4, tilt = 0.35 }) {
  const group = useRef(null);
  const time = useRef(0);
  useFrame((_, delta) => {
    time.current += delta;
    if (!group.current) return;
    group.current.rotation.y += delta * speed;
    group.current.rotation.x = Math.sin(time.current * 0.6) * tilt;
  });
  return <group ref={group}>{children}</group>;
}

function Lights() {
  return <>
    <ambientLight intensity={0.9} />
    <directionalLight position={[2, 3, 4]} intensity={2.2} />
    <pointLight position={[-3, -1, 2]} intensity={6} color="#a78bfa" />
  </>;
}

/** AI: a faceted core inside a wire shell. */
function AiGlyph({ c }) {
  return <Spin>
    <mesh><icosahedronGeometry args={[0.62, 0]} /><meshStandardMaterial color={c.a} metalness={0.3} roughness={0.25} flatShading /></mesh>
    <mesh scale={1.45}><icosahedronGeometry args={[0.62, 1]} /><meshBasicMaterial color={c.b} wireframe transparent opacity={0.55} /></mesh>
  </Spin>;
}

/** Events: two interlocked rings with a marker. */
function EventsGlyph({ c }) {
  return <Spin speed={0.5}>
    <mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.7, 0.07, 12, 48]} /><meshStandardMaterial color={c.a} metalness={0.4} roughness={0.3} /></mesh>
    <mesh rotation={[0, 0, Math.PI / 2.5]}><torusGeometry args={[0.55, 0.05, 12, 48]} /><meshStandardMaterial color={c.b} metalness={0.4} roughness={0.3} /></mesh>
    <mesh><sphereGeometry args={[0.16, 20, 14]} /><meshStandardMaterial color={c.edge} emissive={c.a} emissiveIntensity={0.4} /></mesh>
  </Spin>;
}

/** Projects: a stacked block with a wire frame (a build). */
function ProjectsGlyph({ c }) {
  return <Spin speed={0.35}>
    <mesh position={[0, -0.22, 0]}><boxGeometry args={[0.9, 0.36, 0.9]} /><meshStandardMaterial color={c.b} metalness={0.2} roughness={0.35} /></mesh>
    <mesh position={[0, 0.25, 0]} rotation={[0, Math.PI / 4, 0]}><boxGeometry args={[0.55, 0.4, 0.55]} /><meshStandardMaterial color={c.a} metalness={0.2} roughness={0.3} /></mesh>
    <mesh scale={1.25}><boxGeometry args={[0.9, 0.95, 0.9]} /><meshBasicMaterial color={c.edge} wireframe transparent opacity={0.25} /></mesh>
  </Spin>;
}

/** Achievements: an octahedral gem on a ring. */
function AchievementsGlyph({ c }) {
  return <Spin speed={0.6} tilt={0.2}>
    <mesh scale={[0.7, 0.95, 0.7]}><octahedronGeometry args={[0.7, 0]} /><meshStandardMaterial color={c.a} metalness={0.5} roughness={0.15} flatShading /></mesh>
    <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, -0.55, 0]}><torusGeometry args={[0.55, 0.045, 10, 48]} /><meshStandardMaterial color={c.b} metalness={0.5} roughness={0.25} /></mesh>
  </Spin>;
}

const GLYPHS = { ai: AiGlyph, events: EventsGlyph, projects: ProjectsGlyph, achievements: AchievementsGlyph };

/** `slots`: [{ id, kind, ref }] where ref points at the emblem's DOM box in a section heading. */
export default function EmblemScene({ slots, theme = 'dark', tier = 'high', active = true, onReady }) {
  const colors = COLORS[theme] || COLORS.dark;
  const ready = useRef(false);
  useEffect(() => () => { ready.current = false; }, []);
  return <Canvas
    className="emblem-canvas"
    style={{ position: 'fixed', inset: 0, pointerEvents: 'none' }}
    eventSource={typeof document === 'undefined' ? undefined : document.body}
    frameloop={active ? 'always' : 'never'}
    dpr={dprFor(tier)}
    gl={{ antialias: tier === 'high', alpha: true, powerPreference: 'low-power' }}
    camera={{ position: [0, 0, 3.2], fov: 40 }}
    onCreated={() => { if (!ready.current) { ready.current = true; onReady?.(); } }}
    aria-hidden="true"
  >
    {slots.map(({ id, kind, ref }) => {
      const Glyph = GLYPHS[kind] || AiGlyph;
      return <View key={id} track={ref}>
        <Lights />
        <Glyph c={colors} />
      </View>;
    })}
  </Canvas>;
}
