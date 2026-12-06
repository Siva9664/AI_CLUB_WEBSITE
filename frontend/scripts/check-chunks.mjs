// Post-build guard: every JavaScript chunk except the documented three.js
// vendor chunks must stay within 300 kB (minified). Exits non-zero otherwise.
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT = 300 * 1000;
const assets = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets');
const offenders = readdirSync(assets)
  .filter((file) => file.endsWith('.js') && !file.startsWith('vendor-three-'))
  .map((file) => ({ file, size: statSync(path.join(assets, file)).size }))
  .filter((entry) => entry.size > LIMIT);
if (offenders.length) {
  console.error('Chunks over 300 kB:', offenders.map((entry) => `${entry.file} (${Math.round(entry.size / 1000)} kB)`).join(', '));
  process.exit(1);
}
console.log('chunk sizes ok: all application chunks <= 300 kB (vendor-three excepted)');
