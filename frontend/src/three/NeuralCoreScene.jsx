import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Lightformer, MeshTransmissionMaterial } from '@react-three/drei';
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, NormalBlending, Object3D } from 'three';
import { dprFor } from './capabilities';
import { buildOrbitals } from './orbitals';
import '../site/hero/three-setup';

const HeroEffects = lazy(() => import('./HeroEffects'));

// Hero "neural core": a refractive glass core orbited by an instanced particle network that leans toward the cursor
// and opens up as the page scrolls. Everything is procedural (no models, textures or HDR files: the reflections come
// from <Lightformer> panels rendered into a small cube map). Tier 'high' adds MeshTransmissionMaterial and the
// bloom + depth-of-field pass (dark theme); tier 'low' (phones, touch) uses fewer particles, a cheaper glass and no post-processing.
const PALETTES = {
  dark: { a: '#22d3ee', b: '#a78bfa', core: '#cffafe', page: '#05060a', line: 0.32, blending: AdditiveBlending },
  light: { a: '#0e7490', b: '#6d28d9', core: '#e0f2fe', page: '#f3f4f8', line: 0.28, blending: NormalBlending },
};

function usePointer() {
  const pointer = useRef({ x: 0, y: 0, scroll: 0 });
  useEffect(() => {
    const move = (event) => { pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1; pointer.current.y = (event.clientY / window.innerHeight) * 2 - 1; };
    const scroll = () => { pointer.current.scroll = Math.min(1, window.scrollY / Math.max(1, window.innerHeight)); };
    scroll();
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('scroll', scroll, { passive: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('scroll', scroll); };
  }, []);
  return pointer;
}

function Orbitals({ tier, theme, pointer, dotScale = 1 }) {
  const palette = PALETTES[theme] || PALETTES.dark;
  const count = tier === 'high' ? 160 : 70;
  const { particles, links, place } = useMemo(() => buildOrbitals(count), [count]);
  const group = useRef(null);
  const instances = useRef(null);
  const lines = useRef(null);
  const dummy = useMemo(() => new Object3D(), []);
  const lineGeometry = useMemo(() => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(links.length * 6), 3));
    return geometry;
  }, [links]);
  useEffect(() => () => lineGeometry.dispose(), [lineGeometry]);
  useEffect(() => {
    if (!instances.current) return;
    const a = new Color(palette.a);
    const b = new Color(palette.b);
    particles.forEach((p, index) => instances.current.setColorAt(index, a.clone().lerp(b, p.hue)));
    instances.current.instanceColor.needsUpdate = true;
  }, [particles, palette]);

  const time = useRef(0);
  const positions = useMemo(() => particles.map(() => [0, 0, 0]), [particles]);
  useFrame((_, delta) => {
    time.current += delta;
    const t = time.current;
    const { x, y, scroll } = pointer.current;
    const spread = 1 + scroll * 0.35;
    particles.forEach((p, index) => {
      const [px, py, pz] = place(p, t);
      positions[index][0] = px * spread; positions[index][1] = py * spread; positions[index][2] = pz * spread;
      dummy.position.set(positions[index][0], positions[index][1], positions[index][2]);
      dummy.scale.setScalar(p.size * dotScale * (1 + 0.25 * Math.sin(t * 1.4 + p.angle)));
      dummy.updateMatrix();
      instances.current?.setMatrixAt(index, dummy.matrix);
    });
    if (instances.current) instances.current.instanceMatrix.needsUpdate = true;
    const attribute = lines.current?.geometry.attributes.position;
    if (attribute) {
      links.forEach(([i, j], k) => { attribute.array.set(positions[i], k * 6); attribute.array.set(positions[j], k * 6 + 3); });
      attribute.needsUpdate = true;
    }
    if (group.current) {
      const g = group.current;
      const ease = Math.min(1, delta * 2.5);
      g.rotation.y += (x * 0.45 + t * 0.02 - g.rotation.y) * ease;
      g.rotation.x += (-y * 0.25 + scroll * 0.4 - g.rotation.x) * ease;
    }
  });

  return <group ref={group}>
    <instancedMesh ref={instances} args={[undefined, undefined, count]} frustumCulled={false}>
      <sphereGeometry args={[1, tier === 'high' ? 12 : 8, tier === 'high' ? 10 : 6]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
    <lineSegments ref={lines} geometry={lineGeometry} frustumCulled={false}>
      <lineBasicMaterial color={palette.a} transparent opacity={palette.line} depthWrite={false} blending={palette.blending} />
    </lineSegments>
  </group>;
}

function Core({ tier, theme, pointer }) {
  const palette = PALETTES[theme] || PALETTES.dark;
  const core = useRef(null);
  const inner = useRef(null);
  const time = useRef(0);
  // The refraction buffer is rendered with a transparent clear, which reads as black: give it the page colour instead.
  const backdrop = useMemo(() => new Color(palette.page), [palette.page]);
  useFrame((_, delta) => {
    time.current += delta;
    const { x, y, scroll } = pointer.current;
    if (core.current) {
      core.current.rotation.y += delta * (0.18 + scroll * 0.5);
      core.current.rotation.x += ((-y * 0.3 + Math.sin(time.current * 0.35) * 0.2) - core.current.rotation.x) * Math.min(1, delta * 2);
      core.current.position.x += (x * 0.15 - core.current.position.x) * Math.min(1, delta * 2);
    }
    if (inner.current) inner.current.rotation.y -= delta * 0.6;
  });
  return <group ref={core}>
    <mesh>
      <icosahedronGeometry args={[1.15, tier === 'high' ? 4 : 2]} />
      {tier === 'high'
        ? <MeshTransmissionMaterial samples={4} resolution={384} transmission={1} thickness={1.2} roughness={0.08} ior={1.4}
          chromaticAberration={0.05} anisotropicBlur={0.15} distortion={0.25} distortionScale={0.4} temporalDistortion={0.08}
          color={palette.core} background={backdrop} backside={false} />
        : <meshPhysicalMaterial color={palette.core} transparent opacity={0.45} roughness={0.1} clearcoat={1} depthWrite={false} />}
    </mesh>
    <mesh ref={inner} scale={0.42}>
      <icosahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color={palette.b} emissive={palette.b} emissiveIntensity={theme === 'light' ? 0.3 : 0.9} roughness={0.3} flatShading />
    </mesh>
    <mesh scale={1.42}>
      <icosahedronGeometry args={[1, 1]} />
      <meshBasicMaterial color={palette.a} wireframe transparent opacity={0.22} depthWrite={false} />
    </mesh>
  </group>;
}

function Rig({ pointer, mobile }) {
  useFrame(({ camera }, delta) => {
    const { x, y, scroll } = pointer.current;
    const ease = Math.min(1, delta * 1.8);
    // Gentle parallax with the cursor, and a slow dolly back and down as the hero scrolls away.
    camera.position.x += (x * 0.35 - camera.position.x) * ease;
    camera.position.y += (-y * 0.2 - scroll * 0.9 - camera.position.y) * ease;
    camera.position.z += ((mobile ? 8.4 : 7.6) + scroll * 1.6 - camera.position.z) * ease;
    camera.lookAt(0, 0, 0);
  });
  return null;
}

/**
 * @param {{ tier: 'high'|'low', theme: 'dark'|'light', active: boolean, onReady?: () => void, variant?: 'core'|'network' }} props
 */
export default function NeuralCoreScene({ tier = 'high', theme = 'dark', active = true, onReady, variant = 'core' }) {
  const pointer = usePointer();
  const mobile = tier !== 'high';
  // 'network' (sign-in background): the particle network alone, centred and wider, without the glass core or effects.
  const network = variant === 'network';
  const rich = tier === 'high' && !network;
  return <Canvas
    className="!absolute inset-0"
    frameloop={active ? 'always' : 'never'}
    dpr={dprFor(tier)}
    camera={{ position: [0, 0, mobile ? 8.4 : 7.6], fov: 42 }}
    gl={{ antialias: !mobile, alpha: true, powerPreference: 'high-performance' }}
    onCreated={() => onReady?.()}
    aria-hidden="true"
  >
    <ambientLight intensity={0.6} />
    <pointLight position={[3, 4, 5]} color="#67e8f9" intensity={28} />
    <pointLight position={[-4, -2, 3]} color="#a78bfa" intensity={22} />
    {rich && <Environment resolution={64} frames={1}>
      <Lightformer intensity={2.2} position={[0, 3, 4]} scale={[6, 1.2, 1]} color="#a5f3fc" />
      <Lightformer intensity={1.6} position={[-4, -1, 2]} rotation-y={Math.PI / 2} scale={[4, 2, 1]} color="#c4b5fd" />
      <Lightformer intensity={0.8} position={[4, 0, -3]} rotation-y={-Math.PI / 2} scale={[4, 4, 1]} color="#ffffff" />
    </Environment>}
    <group position={network ? [-1.2, 0, 0] : mobile ? [0, 0, 0] : [1.1, 0, 0]} scale={network ? 1.25 : mobile ? 0.82 : 1}>
      <Orbitals tier={tier} theme={theme} pointer={pointer} dotScale={network ? 0.4 : 1} />
      {!network && <Core tier={tier} theme={theme} pointer={pointer} />}
    </group>
    <Rig pointer={pointer} mobile={mobile} />
    {/* The composer writes an opaque buffer, which shows as a dark halo on the light theme: effects are dark-only. */}
    {rich && theme === 'dark' && <Suspense fallback={null}><HeroEffects /></Suspense>}
  </Canvas>;
}
