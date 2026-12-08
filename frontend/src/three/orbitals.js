// Deterministic particle layout for the hero core scene (kept apart from the component for fast refresh and tests).
function rng(seed) {
  let state = seed >>> 0;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
}

/** Particles on tilted orbital shells; each links to its two nearest neighbours (fixed topology, moving ends). */
export function buildOrbitals(count, seed = 11) {
  const random = rng(seed);
  const particles = Array.from({ length: count }, (_, index) => ({
    radius: 1.75 + random() * 1.6,
    angle: random() * Math.PI * 2,
    height: (random() - 0.5) * 2.4,
    speed: (0.05 + random() * 0.12) * (index % 2 ? 1 : -1),
    size: 0.025 + random() * 0.035,
    hue: random(),
  }));
  const place = (p, t) => [Math.cos(p.angle + t * p.speed) * p.radius, p.height * (0.7 + 0.3 * Math.sin(t * 0.3 + p.angle)), Math.sin(p.angle + t * p.speed) * p.radius];
  const start = particles.map((p) => place(p, 0));
  const links = [];
  start.forEach((a, i) => {
    const nearest = start.map((b, j) => [j, (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2]).filter(([j]) => j !== i)
      .sort((x, y) => x[1] - y[1]).slice(0, 2);
    nearest.forEach(([j]) => { if (i < j || !links.some(([p, q]) => p === j && q === i)) links.push([i, j]); });
  });
  return { particles, links, place };
}
