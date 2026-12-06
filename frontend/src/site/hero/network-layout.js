// Deterministic layered neural-network layout shared by the WebGL scene and
// the static SVG fallback, so both renditions look the same.

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * @param {{ layers?: number[], seed?: number, width?: number, height?: number, depth?: number }} options
 * @returns {{ nodes: {x:number,y:number,z:number,layer:number,phase:number}[], edges: [number, number][] }}
 */
export function buildNetwork({ layers = [6, 10, 12, 10, 6], seed = 7, width = 8, height = 5, depth = 2.4 } = {}) {
  const random = rng(seed);
  const nodes = [];
  const byLayer = [];
  layers.forEach((count, layer) => {
    const x = layers.length === 1 ? 0 : -width / 2 + (width * layer) / (layers.length - 1);
    const ids = [];
    for (let index = 0; index < count; index++) {
      const y = count === 1 ? 0 : -height / 2 + (height * index) / (count - 1);
      ids.push(nodes.length);
      nodes.push({
        x: x + (random() - 0.5) * 0.35,
        y: y * (0.82 + 0.18 * Math.cos((layer / Math.max(1, layers.length - 1)) * Math.PI - Math.PI / 2)) + (random() - 0.5) * 0.25,
        z: (random() - 0.5) * depth,
        layer,
        phase: random() * Math.PI * 2,
      });
    }
    byLayer.push(ids);
  });
  const edges = [];
  for (let layer = 0; layer < byLayer.length - 1; layer++) {
    const from = byLayer[layer];
    const to = byLayer[layer + 1];
    for (const a of from) {
      for (const b of to) {
        // Keep the graph legible: connect to roughly half of the next layer,
        // favouring nearby nodes.
        const distance = Math.abs(nodes[a].y - nodes[b].y) / height;
        if (random() < 0.62 - distance * 0.55) edges.push([a, b]);
      }
    }
  }
  return { nodes, edges };
}

export const DESKTOP_LAYERS = [6, 10, 13, 13, 10, 6];
export const MOBILE_LAYERS = [4, 7, 8, 7, 4];

export function hasWebGL() {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}
