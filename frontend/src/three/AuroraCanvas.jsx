import { useEffect, useRef } from 'react';
import { MAX_DPR } from './capabilities';

// Portal aurora: one full-screen triangle and a small fragment shader in plain WebGL2 (no three.js, a few kB).
// At most 30 frames a second (20 on phones), rendered at half resolution (the aurora is soft, so the upscale is invisible);
// stops after 8 s without pointer, key or scroll input and while the tab is hidden, and resumes on input.
const FPS = 30;
const IDLE_MS = 8000;

const VERTEX = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAGMENT = `#version 300 es
precision mediump float;
uniform vec2 uSize;
uniform float uTime;
uniform vec3 uA;
uniform vec3 uB;
uniform float uStrength;
out vec4 color;
float wave(vec2 uv, float speed, float freq, float shift) {
  return sin(uv.x * freq + uTime * speed + shift + sin(uv.x * 1.7 - uTime * 0.13) * 1.3);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float band1 = smoothstep(0.32, 0.0, abs(uv.y - 0.78 - 0.07 * wave(uv, 0.21, 3.1, 0.0)));
  float band2 = smoothstep(0.28, 0.0, abs(uv.y - 0.62 - 0.06 * wave(uv, -0.17, 2.3, 1.7)));
  vec3 tint = mix(uA, uB, clamp(uv.x + 0.2 * wave(uv, 0.09, 1.2, 3.0), 0.0, 1.0));
  float alpha = (band1 * 0.75 + band2 * 0.5) * uStrength * smoothstep(0.0, 0.45, uv.y);
  color = vec4(tint * alpha, alpha);
}`;

const THEMES = {
  dark: { a: [0.13, 0.83, 0.93], b: [0.55, 0.36, 0.96], strength: 0.22 },
  light: { a: [0.05, 0.45, 0.56], b: [0.43, 0.16, 0.85], strength: 0.1 },
};

// A lost context (GPU reset, too many contexts) is not a defect: the static poster simply stays. Only a real
// compile or link error in a live context is thrown to the error boundary.
function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  if (gl.isContextLost()) return null;
  throw new Error(gl.getShaderInfoLog(shader) || 'shader compile failed');
}

export default function AuroraCanvas({ theme = 'dark', active = true, tier = 'high', onReady }) {
  const ref = useRef(null);
  const themeRef = useRef(theme);
  const activeRef = useRef(active);
  const wakeRef = useRef(null);
  const readyRef = useRef(onReady);
  useEffect(() => { themeRef.current = theme; wakeRef.current?.(); }, [theme]);
  useEffect(() => { activeRef.current = active; if (active) wakeRef.current?.(); }, [active]);
  useEffect(() => { readyRef.current = onReady; }, [onReady]);

  useEffect(() => {
    const canvas = ref.current;
    const gl = canvas?.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('WebGL2 is not available');
    if (gl.isContextLost()) return undefined;
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
    const fragment = vertex && compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vertex || !fragment) return undefined;
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (gl.isContextLost()) return undefined;
      throw new Error(gl.getProgramInfoLog(program) || 'link failed');
    }
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const location = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name) => gl.getUniformLocation(program, name);
    const [uSize, uTime, uA, uB, uStrength] = ['uSize', 'uTime', 'uA', 'uB', 'uStrength'].map(uniform);

    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, MAX_DPR) * 0.5;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(canvas);

    const fps = tier === 'high' ? FPS : 20;
    let ready = false;
    let frame = 0;
    let last = 0;
    let clock = 0;
    let lastInput = performance.now();
    const draw = (now) => {
      frame = 0;
      if (gl.isContextLost() || !activeRef.current || document.visibilityState === 'hidden' || now - lastInput > IDLE_MS) return; // paused until input
      frame = requestAnimationFrame(draw);
      if (now - last < 1000 / fps - 1) return;
      clock += Math.min(now - last, 100) / 1000;
      last = now;
      const palette = THEMES[themeRef.current] || THEMES.dark;
      gl.uniform2f(uSize, canvas.width, canvas.height);
      gl.uniform1f(uTime, clock);
      gl.uniform3fv(uA, palette.a);
      gl.uniform3fv(uB, palette.b);
      gl.uniform1f(uStrength, palette.strength);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!ready) { ready = true; readyRef.current?.(); }
    };
    const wake = () => {
      lastInput = performance.now();
      if (!frame && !gl.isContextLost() && activeRef.current && document.visibilityState !== 'hidden') { last = performance.now() - 1000; frame = requestAnimationFrame(draw); }
    };
    wakeRef.current = wake;
    const events = ['pointermove', 'pointerdown', 'keydown', 'scroll', 'wheel', 'touchstart'];
    events.forEach((name) => window.addEventListener(name, wake, { passive: true }));
    document.addEventListener('visibilitychange', wake);
    wake();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      wakeRef.current = null;
      events.forEach((name) => window.removeEventListener(name, wake));
      document.removeEventListener('visibilitychange', wake);
      observer?.disconnect();
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [tier]);

  // A new canvas per tier: the cleanup releases the old context (loseContext), and a lost context cannot be reused.
  return <canvas key={tier} ref={ref} className="aurora-canvas" aria-hidden="true" data-testid="aurora-canvas" />;
}
