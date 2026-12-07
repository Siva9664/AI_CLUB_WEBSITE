// Runs before the Vercel build (vercel.json buildCommand). Vercel reads rewrites before any build step, so
// the backend address cannot come from an environment variable: it is written once in vercel.json. This
// stops a deployment whose /api rewrite still points at the placeholder, and checks it is an HTTPS origin.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'vercel.json');
const config = JSON.parse(readFileSync(file, 'utf8'));
const api = (config.rewrites || []).find((rule) => rule.source === '/api/:path*');
const target = api?.destination || '';
const problem = !api ? 'vercel.json has no /api/:path* rewrite'
  : target.includes('YOUR-BACKEND-PROJECT') ? 'the /api rewrite still points at the placeholder YOUR-BACKEND-PROJECT.vercel.app'
    : !/^https:\/\/[^/]+\/api\/:path\*$/.test(target) ? `the /api rewrite must be https://<backend host>/api/:path* (found ${target})`
      : '';
if (problem) {
  console.error(`vercel-check: ${problem}. Set it to the backend deployment's address (docs/deployment/VERCEL.md).`);
  process.exit(1);
}
console.log(`vercel-check: /api is forwarded to ${new URL(target.replace(':path*', '')).origin}`);
