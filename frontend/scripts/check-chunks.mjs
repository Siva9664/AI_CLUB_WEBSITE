// Post-build guard: every JavaScript chunk except the documented three.js
// vendor chunks must stay within 300 kB (minified), and the 3D libraries must
// never be part of the initial page load (index.html). Exits non-zero otherwise.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT = 300 * 1000;
const dist = process.env.BUILD_OUT_DIR ? path.resolve(process.env.BUILD_OUT_DIR) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const assets = path.join(dist, 'assets');
const offenders = readdirSync(assets)
  .filter((file) => file.endsWith('.js') && !file.startsWith('vendor-three-'))
  .map((file) => ({ file, size: statSync(path.join(assets, file)).size }))
  .filter((entry) => entry.size > LIMIT);
if (offenders.length) {
  console.error('Chunks over 300 kB:', offenders.map((entry) => `${entry.file} (${Math.round(entry.size / 1000)} kB)`).join(', '));
  process.exit(1);
}
const indexHtml = readFileSync(path.join(assets, '..', 'index.html'), 'utf8');
const eager3d = indexHtml.match(/assets\/vendor-(three|r3f)-[^"]+\.js/g);
if (eager3d) {
  console.error('3D libraries are loaded on every page (index.html):', eager3d.join(', '));
  process.exit(1);
}
// Vendor chunks may import only the runtime and other vendor chunks. A vendor chunk that imports an application
// or page chunk forms a cycle with the lazy chunk that loads it, and can call a module before it is initialised
// (this blanked the home page once: vendor-r3f imported use-sync-external-store from the NeuralScene chunk).
const backEdges = readdirSync(assets)
  .filter((file) => file.startsWith('vendor-') && file.endsWith('.js'))
  .flatMap((file) => [...readFileSync(path.join(assets, file), 'utf8').matchAll(/from\s*["']\.\/([^"']+\.js)["']|import\(\s*["']\.\/([^"']+\.js)["']\s*\)/g)]
    .map((match) => match[1] || match[2])
    .filter((target) => !target.startsWith('vendor-') && !target.startsWith('rolldown-runtime-'))
    .map((target) => `${file} -> ${target}`));
if (backEdges.length) {
  console.error('Vendor chunks import application chunks (add the shared dependency to a vendor group):', backEdges.join(', '));
  process.exit(1);
}
console.log('vendor chunks import only vendor chunks and the runtime');
console.log('3D libraries load only on demand (not referenced by index.html)');
console.log('chunk sizes ok: all application chunks <= 300 kB (vendor-three excepted)');
