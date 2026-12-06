// Static inventory of every legacy Express endpoint (method, full path, file, guards, permissions).
// Usage: node scripts/dev/express-routes.mjs > endpoints.tsv
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const appSource = fs.readFileSync(path.join(root, 'server/app.js'), 'utf8');

// Resolve "app.use('/api/x', someRouter)" mounts to the file that defines someRouter.
const imports = new Map();
for (const m of appSource.matchAll(/import\s+(?:(\w+)|\{([^}]+)\})\s+from\s+'(\.[^']+)'/g)) {
  const names = m[1] ? [m[1]] : m[2].split(',').map(s => s.trim().split(/\s+as\s+/).pop());
  for (const name of names) imports.set(name, path.join(root, 'server', m[3]));
}
const mounts = [...appSource.matchAll(/app\.use\(\s*'(\/api[^']*)'\s*,\s*(\w+)\s*\)/g)].map(m => ({ prefix: m[1], name: m[2] }));

const rows = [];
const seen = new Set();
function add(method, full, file, rest) {
  const key = `${method} ${full}`;
  if (seen.has(key)) return;
  seen.add(key);
  const perms = [...new Set(rest.match(/PERMISSIONS\.[A-Z_]+/g) || [])].join(' ');
  const guards = [...new Set(rest.match(/\brequire[A-Za-z]+\b/g) || [])].join(' ');
  rows.push([method.toUpperCase(), full, path.relative(root, file), guards, perms].join('\t'));
}
function scan(file, prefix, onlyRouter) {
  const src = fs.readFileSync(file, 'utf8');
  // Nested routers: router.use(otherRouter) or router.use('/sub', otherRouter)
  const localImports = new Map();
  for (const m of src.matchAll(/import\s+(\w+)\s+from\s+'(\.[^']+)'/g)) localImports.set(m[1], { file: path.resolve(path.dirname(file), m[2]), named: null });
  for (const m of src.matchAll(/import\s+\{([^}]+)\}\s+from\s+'(\.[^']+)'/g)) {
    for (const name of m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop())) {
      if (/Router$/.test(name)) localImports.set(name, { file: path.resolve(path.dirname(file), m[2]), named: name });
    }
  }
  for (const m of src.matchAll(/router\.use\(\s*(?:'([^']*)'\s*,\s*)?(\w+)\s*\)/g)) {
    const target = localImports.get(m[2]);
    if (target) scan(target.file, prefix + (m[1] || ''), target.named);
  }
  // Routes registered in a loop: for (const [x, seg] of [['a','posts'], ...]) { router.put('/' + seg + '/:id/vote', ...
  for (const m of src.matchAll(/for\s*\(const\s*\[\s*\w+\s*,\s*(\w+)\s*\]\s*of\s*\[([\s\S]*?)\]\)\s*\{\s*(\w+)\.(get|post|put|patch|delete)\(\s*'([^']*)'\s*\+\s*\1\s*\+\s*'([^']*)'([^\n]{0,400})/g)) {
    if (onlyRouter ? m[3] !== onlyRouter : m[3] !== 'router') continue;
    for (const pair of m[2].matchAll(/\[\s*'[^']*'\s*,\s*'([^']*)'\s*\]/g)) {
      add(m[4], prefix + m[5] + pair[1] + m[6], file, m[7]);
    }
  }
  const re = /(\w+)\.(get|post|put|patch|delete|all)\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|`[^`]*`)([^\n]{0,400})/g;
  for (const m of src.matchAll(re)) {
    const owner = m[1];
    // '/' + segment + '/:id/vote' inside a loop: expanded by the loop handler below, not a route itself.
    if (/^\s*\+/.test(m[4])) continue;
    if (onlyRouter ? owner !== onlyRouter : !/^(router|\w+Router)$/.test(owner)) continue;
    const paths = m[3].startsWith('[') ? m[3].slice(1, -1).split(',').map(s => s.trim().slice(1, -1)) : [m[3].slice(1, -1)];
    for (const p of paths) add(m[2], prefix + (p === '/' ? '' : p), file, m[4]);
  }
}
for (const { prefix, name } of mounts) {
  const file = imports.get(name);
  if (!file) { console.error(`unresolved router ${name} for ${prefix}`); process.exitCode = 1; continue; }
  const resolved = fs.existsSync(file) ? file : `${file}.js`;
  const exportsMany = /export\s+(const|let)\s+\w+Router/.test(fs.readFileSync(resolved, 'utf8'));
  scan(resolved, prefix, exportsMany ? name : null);
}
// Routes registered directly on the app (health, ping, ...)
for (const m of appSource.matchAll(/app\.(get|post|put|patch|delete)\(\s*'(\/api[^']*)'/g)) rows.push([m[1].toUpperCase(), m[2], 'server/app.js', '', ''].join('\t'));
console.log(['method', 'path', 'file', 'guards', 'permissions'].join('\t'));
console.log(rows.join('\n'));
