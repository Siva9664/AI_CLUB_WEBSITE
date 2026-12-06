// Generates optimized logo derivatives for the navbar and favicons.
// The original logo is never modified. Run from the frontend directory:
//   node scripts/brand-derivatives.mjs
// `sharp` is resolved from the repository root (already a root dependency).
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '..', 'public');
const source = path.join(publicDir, 'ai-club-new-logo.png');
const out = path.join(publicDir, 'brand');
await mkdir(out, { recursive: true });

const meta = await sharp(source).metadata();
console.log(`source ${meta.width}x${meta.height}`);

// Aspect-preserving derivatives sized by height (navbar/hero use).
for (const size of [64, 128, 256, 512]) {
  const base = sharp(source).resize({ height: size, fit: 'inside', withoutEnlargement: true });
  await base.clone().webp({ quality: 86, effort: 6 }).toFile(path.join(out, `logo-${size}.webp`));
  // PNG fallbacks only up to 256px; larger sizes are served as WebP.
  if (size <= 256) await base.clone().png({ compressionLevel: 9, palette: true, quality: 92, effort: 10 }).toFile(path.join(out, `logo-${size}.png`));
}

// Square favicons: the logo is contained (never stretched) on a transparent canvas.
for (const size of [32, 48, 180, 192]) {
  await sharp(source)
    .resize({ width: size, height: size, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9, palette: size > 48, quality: 92, effort: 10 })
    .toFile(path.join(out, `favicon-${size}.png`));
}
console.log('brand derivatives written to', out);
