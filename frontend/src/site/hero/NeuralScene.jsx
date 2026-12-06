import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, NormalBlending } from 'three';
import { buildNetwork, DESKTOP_LAYERS, MOBILE_LAYERS } from './network-layout';
import './three-setup';

const PALETTES = {
  dark: { a: '#22d3ee', b: '#8b5cf6', core: '#e6eaf2', edgeOpacity: 0.34, nodeOpacity: 1, blending: AdditiveBlending },
  light: { a: '#0891b2', b: '#7c3aed', core: '#0b1220', edgeOpacity: 0.3, nodeOpacity: 0.95, blending: NormalBlending },
};

const nodeVertex = /* glsl */`
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  attribute float aPhase;
  attribute vec3 aColor;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    vec3 p = position;
    p.y += sin(uTime * 0.6 + aPhase) * 0.05;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float pulse = 0.85 + 0.15 * sin(uTime * 1.1 + aPhase);
    gl_PointSize = uSize * pulse * uPixelRatio * (9.0 / -mv.z);
    vColor = aColor;
    vDepth = clamp((p.z + 1.6) / 3.2, 0.0, 1.0);
  }
`;

const nodeFragment = /* glsl */`
  uniform float uOpacity;
  uniform vec3 uCore;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float glow = smoothstep(0.5, 0.0, d);
    float core = smoothstep(0.16, 0.0, d);
    vec3 color = mix(vColor, uCore, core * 0.65);
    gl_FragColor = vec4(color, (glow * 0.75 + core * 0.25) * uOpacity * (0.55 + 0.45 * vDepth));
  }
`;

function useNetworkGeometry(mobile, palette) {
  return useMemo(() => {
    const { nodes, edges } = buildNetwork({ layers: mobile ? MOBILE_LAYERS : DESKTOP_LAYERS, width: mobile ? 6 : 8.4, height: mobile ? 4.4 : 5 });
    const colorA = new Color(palette.a);
    const colorB = new Color(palette.b);
    const spanX = Math.max(...nodes.map((node) => Math.abs(node.x))) || 1;
    const colorAt = (x) => colorA.clone().lerp(colorB, (x / spanX + 1) / 2);

    const points = new BufferGeometry();
    points.setAttribute('position', new Float32BufferAttribute(nodes.flatMap((node) => [node.x, node.y, node.z]), 3));
    points.setAttribute('aPhase', new Float32BufferAttribute(nodes.map((node) => node.phase), 1));
    points.setAttribute('aColor', new Float32BufferAttribute(nodes.flatMap((node) => colorAt(node.x).toArray()), 3));

    const lines = new BufferGeometry();
    lines.setAttribute('position', new Float32BufferAttribute(edges.flatMap(([a, b]) => [nodes[a].x, nodes[a].y, nodes[a].z, nodes[b].x, nodes[b].y, nodes[b].z]), 3));
    lines.setAttribute('color', new Float32BufferAttribute(edges.flatMap(([a, b]) => [...colorAt(nodes[a].x).toArray(), ...colorAt(nodes[b].x).toArray()]), 3));

    // A handful of signals travelling along random edges.
    const signalEdges = edges.filter((_, index) => index % Math.max(1, Math.floor(edges.length / (mobile ? 10 : 22))) === 0);
    const signals = new BufferGeometry();
    signals.setAttribute('position', new Float32BufferAttribute(new Array(signalEdges.length * 3).fill(0), 3));
    signals.setAttribute('aPhase', new Float32BufferAttribute(signalEdges.map((_, index) => index * 0.61), 1));
    signals.setAttribute('aColor', new Float32BufferAttribute(signalEdges.flatMap(() => new Color(palette.core).lerp(colorA, 0.35).toArray()), 3));
    return { nodes, edges, points, lines, signals, signalEdges };
  }, [mobile, palette]);
}

function Network({ mobile, theme, pointer }) {
  const palette = PALETTES[theme] || PALETTES.dark;
  const group = useRef(null);
  const nodeMaterial = useRef(null);
  const signalMaterial = useRef(null);
  const signalPoints = useRef(null);
  const { gl } = useThree();
  const { nodes, points, lines, signals, signalEdges } = useNetworkGeometry(mobile, palette);
  const nodeUniforms = useMemo(() => ({
    uTime: { value: 0 }, uPixelRatio: { value: gl.getPixelRatio() }, uSize: { value: mobile ? 26 : 30 },
    uOpacity: { value: palette.nodeOpacity }, uCore: { value: new Color(palette.core) },
  }), [gl, mobile, palette]);
  const signalUniforms = useMemo(() => ({
    uTime: { value: 0 }, uPixelRatio: { value: gl.getPixelRatio() }, uSize: { value: mobile ? 16 : 18 },
    uOpacity: { value: 1 }, uCore: { value: new Color(palette.core) },
  }), [gl, mobile, palette]);

  useEffect(() => () => { points.dispose(); lines.dispose(); signals.dispose(); }, [points, lines, signals]);

  const elapsed = useRef(0);
  useFrame((_, delta) => {
    elapsed.current += delta;
    const time = elapsed.current;
    if (nodeMaterial.current) nodeMaterial.current.uniforms.uTime.value = time;
    if (signalMaterial.current) signalMaterial.current.uniforms.uTime.value = time;
    const target = pointer.current;
    if (group.current) {
      const g = group.current;
      g.rotation.y += ((target.x * 0.32 + Math.sin(time * 0.12) * 0.12) - g.rotation.y) * Math.min(1, delta * 2.2);
      g.rotation.x += ((-target.y * 0.16) - g.rotation.x) * Math.min(1, delta * 2.2);
    }
    const positions = signalPoints.current?.geometry.attributes.position;
    if (!positions) return;
    signalEdges.forEach(([a, b], index) => {
      const t = (time * 0.22 + index * 0.137) % 1;
      positions.setXYZ(index, nodes[a].x + (nodes[b].x - nodes[a].x) * t, nodes[a].y + (nodes[b].y - nodes[a].y) * t, nodes[a].z + (nodes[b].z - nodes[a].z) * t);
    });
    positions.needsUpdate = true;
  });

  return <group ref={group}>
    <lineSegments geometry={lines}>
      <lineBasicMaterial vertexColors transparent opacity={palette.edgeOpacity} depthWrite={false} blending={palette.blending} />
    </lineSegments>
    <points geometry={points}>
      <shaderMaterial ref={nodeMaterial} vertexShader={nodeVertex} fragmentShader={nodeFragment} uniforms={nodeUniforms} transparent depthWrite={false} blending={palette.blending} />
    </points>
    <points ref={signalPoints} geometry={signals}>
      <shaderMaterial ref={signalMaterial} vertexShader={nodeVertex} fragmentShader={nodeFragment} uniforms={signalUniforms} transparent depthWrite={false} blending={palette.blending} />
    </points>
  </group>;
}


/** Procedural crystalline AI core; no external models or textures required. */
function IntelligenceCore({ theme, mobile }) {
  const core = useRef(null);
  const rings = useRef(null);
  const light = theme === 'light';
  const elapsed = useRef(0);
  useFrame((_, delta) => {
    elapsed.current += delta;
    if (core.current) {
      core.current.rotation.y += delta * 0.22;
      core.current.rotation.x = Math.sin(elapsed.current * 0.35) * 0.24;
    }
    if (rings.current) rings.current.rotation.z += delta * 0.075;
  });
  return <group position={[0.7, 0, 0]} scale={mobile ? 0.72 : 1}>
    <ambientLight intensity={0.8} />
    <pointLight position={[3, 4, 5]} color="#67e8f9" intensity={32} />
    <pointLight position={[-4, -2, 3]} color="#a78bfa" intensity={24} />
    <group ref={core}>
      {/* Glass core: refractive on desktop; phones get a cheaper translucent glass without the extra render pass. */}
      <mesh>
        <icosahedronGeometry args={[1.05, mobile ? 1 : 3]} />
        {mobile
          ? <meshPhysicalMaterial color={light ? '#a5f3fc' : '#67e8f9'} transparent opacity={0.42} roughness={0.08} metalness={0.1} clearcoat={1} clearcoatRoughness={0.1} depthWrite={false} />
          : <meshPhysicalMaterial color={light ? '#cffafe' : '#a5f3fc'} transmission={1} thickness={1.4} ior={1.45} roughness={0.06} metalness={0}
            clearcoat={1} clearcoatRoughness={0.05} iridescence={0.6} iridescenceIOR={1.3} attenuationColor={light ? '#67e8f9' : '#a5f3fc'} attenuationDistance={8} />}
      </mesh>
      <mesh scale={0.34}>
        <icosahedronGeometry args={[1.05, 0]} />
        <meshStandardMaterial color={light ? '#6d28d9' : '#a78bfa'} emissive={light ? '#4c1d95' : '#7c3aed'} emissiveIntensity={light ? 0.25 : 0.45} roughness={0.3} flatShading />
      </mesh>
      <mesh scale={1.035}>
        <icosahedronGeometry args={[1.05, 1]} />
        <meshBasicMaterial color={light ? '#0891b2' : '#67e8f9'} wireframe transparent opacity={0.28} depthWrite={false} />
      </mesh>
      <mesh scale={1.25}>
        <icosahedronGeometry args={[1.05, 0]} />
        <meshBasicMaterial color="#8b5cf6" wireframe transparent opacity={0.38} depthWrite={false} />
      </mesh>
    </group>
    <group ref={rings}>
      {[0, 1, 2].map((index) => <group key={index} rotation={[0.65 + index * 0.85, index * 1.1, 0.3]}>
        <mesh>
          <torusGeometry args={[1.65 + index * 0.22, 0.012, 6, 96]} />
          <meshBasicMaterial color={index === 1 ? '#a78bfa' : '#22d3ee'} transparent opacity={light ? 0.65 : 0.8} />
        </mesh>
        <mesh position={[1.65 + index * 0.22, 0, 0]}>
          <sphereGeometry args={[0.055, 12, 8]} />
          <meshBasicMaterial color={index === 1 ? '#c4b5fd' : '#a5f3fc'} />
        </mesh>
      </group>)}
    </group>
  </group>;
}

/**
 * Interactive WebGL neural network. Loaded lazily (separate chunk). `active`
 * false stops the render loop entirely (off-screen or hidden tab).
 */
export default function NeuralScene({ active, theme, mobile, onReady }) {
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const move = (event) => {
      pointer.current = { x: (event.clientX / window.innerWidth) * 2 - 1, y: (event.clientY / window.innerHeight) * 2 - 1 };
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);
  return <Canvas
    className="!absolute inset-0"
    frameloop={active ? 'always' : 'never'}
    dpr={mobile ? [1, 1.5] : [1, 2]}
    camera={{ position: [0, 0, mobile ? 8.2 : 8.6], fov: 45 }}
    gl={{ antialias: !mobile, alpha: true, powerPreference: 'low-power' }}
    onCreated={() => onReady?.()}
    aria-hidden="true"
  >
    <Network mobile={mobile} theme={theme} pointer={pointer} />
    <IntelligenceCore mobile={mobile} theme={theme} />
  </Canvas>;
}
