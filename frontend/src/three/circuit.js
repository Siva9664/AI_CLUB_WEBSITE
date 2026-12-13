// Deterministic layout for the hero "AI chip" scene: pin positions and the circuit traces that run out of them
// (kept apart from the component for fast refresh and tests). Everything lies in the XZ plane around a chip
// centred on the origin.
function rng(seed) {
  let state = seed >>> 0;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
}

const SIDES = [
  (u, v) => [u, v], // +x
  (u, v) => [-u, -v], // -x
  (u, v) => [-v, u], // +z
  (u, v) => [v, -u], // -z
];

/**
 * @param {{ half?: number, pinsPerSide?: number, reach?: number, seed?: number }} [options]
 *   half: half the chip width; reach: how far beyond the chip edge traces may run.
 * @returns {{ pins: number[][], traces: { points: number[][], length: number }[] }}
 *   pins: [x, z, angle] of each pin; traces: polylines ([x, z] points) starting at a pin tip, with their length.
 */
export function buildCircuit({ half = 1.1, pinsPerSide = 7, reach = 2.6, seed = 7 } = {}) {
  const random = rng(seed);
  const pins = [];
  const traces = [];
  const tip = half + 0.16;
  SIDES.forEach((orient, side) => {
    for (let i = 0; i < pinsPerSide; i += 1) {
      const v = ((i + 0.5) / pinsPerSide - 0.5) * 2 * half * 0.86;
      const [px, pz] = orient(half + 0.08, v);
      pins.push([px, pz, side < 2 ? 0 : Math.PI / 2]);
      // Out from the pin, a 45° jog that fans away from the centre line, then out again to a pad.
      const first = 0.15 + random() * 0.45;
      const jog = (0.2 + random() * 0.55) * (Math.abs(v) < 0.05 ? (random() < 0.5 ? -1 : 1) : Math.sign(v));
      const last = 0.4 + random() * (reach - first - Math.abs(jog) - 0.4);
      const local = [[tip, v], [tip + first, v], [tip + first + Math.abs(jog), v + jog], [tip + first + Math.abs(jog) + last, v + jog]];
      const points = local.map(([u, w]) => orient(u, w));
      let length = 0;
      for (let k = 1; k < points.length; k += 1) length += Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
      traces.push({ points, length });
    }
  });
  return { pins, traces };
}

/** The [x, z] point at fraction `f` (0..1) of a trace's length. */
export function pointOnTrace(trace, f) {
  let remaining = Math.min(1, Math.max(0, f)) * trace.length;
  const { points } = trace;
  for (let k = 1; k < points.length; k += 1) {
    const [ax, az] = points[k - 1];
    const [bx, bz] = points[k];
    const segment = Math.hypot(bx - ax, bz - az);
    if (remaining <= segment || k === points.length - 1) {
      const t = segment ? Math.min(1, remaining / segment) : 0;
      return [ax + (bx - ax) * t, az + (bz - az) * t];
    }
    remaining -= segment;
  }
  return points[points.length - 1];
}
