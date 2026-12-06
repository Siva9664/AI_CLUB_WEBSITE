// Runtime cross-check of the static inventory: counts every method+path route registered in the
// live Express router tree (no network, no database queries).
process.env.NODE_ENV ||= 'test';
process.env.DATABASE_URL ||= 'postgresql://inventory@127.0.0.1:1/inventory';
process.env.SESSION_SECRET ||= 'inventory-only-secret-not-used-0123456789abcdef';
process.env.ALLOWED_ORIGINS ||= 'http://127.0.0.1:5174';
const { createApp } = await import('../../server/app.js');
const app = createApp();
let count = 0;
const walk = stack => {
  for (const layer of stack) {
    if (layer.route) count += Object.keys(layer.route.methods).filter(m => m !== '_all').length * (Array.isArray(layer.route.path) ? layer.route.path.length : 1);
    else if (layer.handle?.stack) walk(layer.handle.stack);
  }
};
walk(app.router.stack);
console.log(count);
process.exit(0);
