import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Environment, Lightformer, MeshTransmissionMaterial, RoundedBox } from '@react-three/drei';
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, NormalBlending, Object3D } from 'three';
import { dprFor } from './capabilities';
import { buildCircuit, pointOnTrace } from './circuit';
import '../site/hero/three-setup';

const HeroEffects = lazy(() => import('./HeroEffects'));

// Hero "AI chip": a floating processor whose glass die covers a grid of neural cells that light up in waves, with
// circuit traces fanning out of its pins and pulses of light running along them into the chip. Everything is
// procedural (no models, textures or HDR files). Tier 'high' adds the transmission glass and bloom (dark theme);
// tier 'low' uses fewer pulses, cheaper glass and no post-processing. `still` freezes the animation at a fixed moment
// (used to render the poster image).
const PALETTES = {
  dark: { a: '#22d3ee', b: '#a78bfa', body: '#0d1324', pin: '#94a3b8', glass: '#cffafe', page: '#05060a', trace: 0.55, blending: AdditiveBlending },
  light: { a: '#0891b2', b: '#7c3aed', body: '#1e2538', pin: '#64748b', glass: '#e0f2fe', page: '#f3f4f8', trace: 0.7, blending: NormalBlending },
};
const HALF = 1.1;
const CELLS = 6;
const STILL_TIME = 2.4;

function usePointer(still) {
  const pointer = useRef({ x: 0, y: 0, scroll: 0 });
  useEffect(() => {
    if (still) return undefined;
    const move = (event) => { pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1; pointer.current.y = (event.clientY / window.innerHeight) * 2 - 1; };
    const scroll = () => { pointer.current.scroll = Math.min(1, window.scrollY / Math.max(1, window.innerHeight)); };
    scroll();
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('scroll', scroll, { passive: true });
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('scroll', scroll); };
  }, [still]);
  return pointer;
}

/** Scene time: real time, or a fixed moment for the still render. */
function useSceneTime(still) {
  const time = useRef(still ? STILL_TIME : 0);
  return (delta) => { if (!still) time.current += delta; return time.current; };
}

function Traces({ circuit, palette, tier, still }) {
  const geometry = useMemo(() => {
    const segments = circuit.traces.flatMap(({ points }) => points.slice(1).flatMap((p, k) => [points[k][0], 0, points[k][1], p[0], 0, p[1]]));
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(segments), 3));
    return g;
  }, [circuit]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const ends = circuit.traces.map(({ points }) => points[points.length - 1]);
  const pulses = useMemo(() => {
    const count = tier === 'high' ? circuit.traces.length : Math.ceil(circuit.traces.length / 2);
    return Array.from({ length: count }, (_, index) => ({ trace: circuit.traces[(index * 2) % circuit.traces.length], offset: (index * 0.37) % 1, speed: 0.28 + ((index * 13) % 7) * 0.04, hue: (index % 5) / 4 }));
  }, [circuit, tier]);
  const dots = useRef(null);
  const dummy = useMemo(() => new Object3D(), []);
  const clock = useSceneTime(still);
  useEffect(() => {
    if (!dots.current) return;
    const a = new Color(palette.a);
    const b = new Color(palette.b);
    pulses.forEach((pulse, index) => dots.current.setColorAt(index, a.clone().lerp(b, pulse.hue)));
    dots.current.instanceColor.needsUpdate = true;
  }, [pulses, palette]);
  useFrame((_, delta) => {
    const t = clock(delta);
    pulses.forEach((pulse, index) => {
      // Pulses run inward, from the pad to the pin: data flowing into the chip.
      const f = 1 - ((pulse.offset + t * pulse.speed) % 1);
      const [x, z] = pointOnTrace(pulse.trace, f);
      dummy.position.set(x, 0.015, z);
      dummy.scale.setScalar(0.032 * Math.min(1, f * 6));
      dummy.updateMatrix();
      dots.current?.setMatrixAt(index, dummy.matrix);
    });
    if (dots.current) dots.current.instanceMatrix.needsUpdate = true;
  });

  return <group position={[0, -0.16, 0]}>
    <lineSegments geometry={geometry} frustumCulled={false}>
      <lineBasicMaterial color={palette.a} transparent opacity={palette.trace} depthWrite={false} blending={palette.blending} />
    </lineSegments>
    {ends.map(([x, z], index) => <mesh key={index} position={[x, 0, z]} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[0.035, 0.06, 16]} />
      <meshBasicMaterial color={index % 3 ? palette.a : palette.b} transparent opacity={0.85} toneMapped={false} depthWrite={false} />
    </mesh>)}
    <instancedMesh ref={dots} args={[undefined, undefined, pulses.length]} frustumCulled={false}>
      <sphereGeometry args={[1, 10, 8]} />
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  </group>;
}

function NeuralCells({ palette, theme, still }) {
  const cells = useRef(null);
  const dummy = useMemo(() => new Object3D(), []);
  const colors = useMemo(() => ({ a: new Color(palette.a), b: new Color(palette.b), dim: new Color(palette.body), tmp: new Color() }), [palette]);
  const clock = useSceneTime(still);
  const pitch = 0.2;
  useFrame((_, delta) => {
    const t = clock(delta);
    if (!cells.current) return;
    for (let i = 0; i < CELLS; i += 1) {
      for (let j = 0; j < CELLS; j += 1) {
        const index = i * CELLS + j;
        const x = (i - (CELLS - 1) / 2) * pitch;
        const z = (j - (CELLS - 1) / 2) * pitch;
        // A wave travelling out from the centre, plus a slower diagonal sweep.
        const wave = 0.5 + 0.5 * Math.sin(Math.hypot(x, z) * 9 - t * 2.6);
        const sweep = 0.5 + 0.5 * Math.sin((x - z) * 5 + t * 1.1);
        const level = Math.pow(wave * 0.7 + sweep * 0.3, 2);
        dummy.position.set(x, 0.03 + level * 0.05, z);
        dummy.scale.set(0.15, 0.04 + level * 0.1, 0.15);
        dummy.updateMatrix();
        cells.current.setMatrixAt(index, dummy.matrix);
        colors.tmp.copy(colors.a).lerp(colors.b, (i + j) / (2 * CELLS - 2));
        colors.tmp.lerp(colors.dim, theme === 'light' ? 0.55 * (1 - level) : 0.8 * (1 - level));
        cells.current.setColorAt(index, colors.tmp);
      }
    }
    cells.current.instanceMatrix.needsUpdate = true;
    if (cells.current.instanceColor) cells.current.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={cells} args={[undefined, undefined, CELLS * CELLS]} frustumCulled={false}>
    <boxGeometry args={[1, 1, 1]} />
    <meshBasicMaterial toneMapped={false} />
  </instancedMesh>;
}

function Chip({ circuit, tier, theme, pointer, still }) {
  const palette = PALETTES[theme] || PALETTES.dark;
  const group = useRef(null);
  const rings = useRef(null);
  const clock = useSceneTime(still);
  const backdrop = useMemo(() => new Color(palette.page), [palette.page]);
  const pinGeometry = useRef(null);
  const dummy = useMemo(() => new Object3D(), []);
  useEffect(() => {
    if (!pinGeometry.current) return;
    circuit.pins.forEach(([x, z, angle], index) => {
      dummy.position.set(x, -0.1, z);
      dummy.rotation.set(0, angle, 0);
      dummy.updateMatrix();
      pinGeometry.current.setMatrixAt(index, dummy.matrix);
    });
    pinGeometry.current.instanceMatrix.needsUpdate = true;
  }, [circuit, dummy]);

  useFrame((_, delta) => {
    const t = clock(delta);
    const { x, y, scroll } = pointer.current;
    const ease = still ? 1 : Math.min(1, delta * 2.2);
    if (group.current) {
      const g = group.current;
      g.position.y += (Math.sin(t * 0.8) * 0.08 + scroll * 0.3 - g.position.y) * ease;
      g.rotation.y += (x * 0.35 + Math.sin(t * 0.25) * 0.18 - g.rotation.y) * ease;
      g.rotation.x += (y * 0.18 + Math.sin(t * 0.4) * 0.04 - g.rotation.x) * ease;
    }
    if (rings.current) {
      rings.current.rotation.y = t * 0.35;
      rings.current.children.forEach((ring, index) => { ring.position.y = 0.55 + index * 0.32 + Math.sin(t * 1.2 + index) * 0.04; });
    }
  });

  return <group ref={group}>
    <Traces circuit={circuit} palette={palette} tier={tier} still={still} />
    {/* Package body and the copper rim around the die. */}
    <RoundedBox args={[HALF * 2, 0.22, HALF * 2]} radius={0.06} smoothness={3} position={[0, -0.05, 0]}>
      <meshPhysicalMaterial color={palette.body} metalness={0.55} roughness={0.32} clearcoat={1} clearcoatRoughness={0.25} />
    </RoundedBox>
    <instancedMesh ref={pinGeometry} args={[undefined, undefined, circuit.pins.length]}>
      <boxGeometry args={[0.3, 0.05, 0.07]} />
      <meshStandardMaterial color={palette.pin} metalness={0.9} roughness={0.25} />
    </instancedMesh>
    <RoundedBox args={[1.48, 0.03, 1.48]} radius={0.012} smoothness={2} position={[0, 0.07, 0]}>
      <meshStandardMaterial color={palette.a} emissive={palette.a} emissiveIntensity={theme === 'light' ? 0.08 : 0.2} metalness={0.8} roughness={0.3} />
    </RoundedBox>
    <group position={[0, 0.1, 0]}>
      <NeuralCells palette={palette} theme={theme} still={still} />
    </group>
    {/* Glass cover over the neural cells. */}
    <RoundedBox args={[1.42, 0.2, 1.42]} radius={0.05} smoothness={3} position={[0, 0.21, 0]}>
      {tier === 'high'
        ? <MeshTransmissionMaterial samples={4} resolution={384} transmission={1} thickness={0.35} roughness={0.06} ior={1.35}
          chromaticAberration={0.06} anisotropicBlur={0.1} distortion={0.1} distortionScale={0.3} temporalDistortion={0}
          color={palette.glass} background={backdrop} backside={false} />
        : <meshPhysicalMaterial color={palette.glass} transparent opacity={0.22} roughness={0.05} clearcoat={1} depthWrite={false} />}
    </RoundedBox>
    {/* Holographic rings hovering over the die. */}
    <group ref={rings}>
      {[0.95, 0.7, 0.45].map((radius, index) => <mesh key={radius} rotation-x={-Math.PI / 2} position={[0, 0.55 + index * 0.32, 0]}>
        <torusGeometry args={[radius, 0.008, 8, 96, Math.PI * (1.4 + index * 0.2)]} />
        <meshBasicMaterial color={index % 2 ? palette.b : palette.a} transparent opacity={theme === 'light' ? 0.75 : 0.6} toneMapped={false} depthWrite={false} />
      </mesh>)}
    </group>
  </group>;
}

function Rig({ pointer, mobile, still }) {
  useFrame(({ camera }, delta) => {
    const { x, y, scroll } = pointer.current;
    const ease = still ? 1 : Math.min(1, delta * 1.8);
    // Looking down on the chip at an angle; gentle parallax with the cursor and a dolly back as the hero scrolls away.
    camera.position.x += (x * 0.3 - camera.position.x) * ease;
    camera.position.y += ((mobile ? 4.6 : 4.2) - y * 0.25 - scroll * 0.8 - camera.position.y) * ease;
    camera.position.z += ((mobile ? 6.6 : 5.9) + scroll * 1.4 - camera.position.z) * ease;
    camera.lookAt(0, 0.1, 0);
  });
  return null;
}

/**
 * @param {{ tier: 'high'|'low', theme: 'dark'|'light', active: boolean, onReady?: () => void, still?: boolean }} props
 */
export default function ChipScene({ tier = 'high', theme = 'dark', active = true, onReady, still = false }) {
  const pointer = usePointer(still);
  const mobile = tier !== 'high';
  const rich = tier === 'high';
  const circuit = useMemo(() => buildCircuit({ pinsPerSide: mobile ? 5 : 7 }), [mobile]);
  return <Canvas
    className="!absolute inset-0"
    frameloop={active ? 'always' : 'never'}
    dpr={still ? [2, 2] : dprFor(tier)}
    camera={{ position: [0, mobile ? 4.6 : 4.2, mobile ? 6.6 : 5.9], fov: 40 }}
    gl={{ antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: still }}
    onCreated={() => onReady?.()}
    aria-hidden="true"
  >
    <ambientLight intensity={0.5} />
    <pointLight position={[3, 4, 4]} color="#67e8f9" intensity={30} />
    <pointLight position={[-4, 3, -2]} color="#a78bfa" intensity={26} />
    <directionalLight position={[0, 6, 2]} intensity={0.8} />
    {rich && <Environment resolution={64} frames={1}>
      <Lightformer intensity={2.2} position={[0, 4, 3]} scale={[6, 1.2, 1]} color="#a5f3fc" />
      <Lightformer intensity={1.6} position={[-4, 1, 2]} rotation-y={Math.PI / 2} scale={[4, 2, 1]} color="#c4b5fd" />
      <Lightformer intensity={0.8} position={[4, 1, -3]} rotation-y={-Math.PI / 2} scale={[4, 4, 1]} color="#ffffff" />
    </Environment>}
    <group scale={mobile ? 1.35 : 1}>
      <Chip circuit={circuit} tier={tier} theme={theme} pointer={pointer} still={still} />
    </group>
    <Rig pointer={pointer} mobile={mobile} still={still} />
    {/* The composer writes an opaque buffer, which shows as a dark halo on the light theme: effects are dark-only. */}
    {rich && theme === 'dark' && !still && <Suspense fallback={null}><HeroEffects focus={false} /></Suspense>}
  </Canvas>;
}
