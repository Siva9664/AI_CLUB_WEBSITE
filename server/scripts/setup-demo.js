// Deprecated alias: use the PostgreSQL portable demo, never the old SQLite seed.
if (!process.argv.includes('--setup-only')) process.argv.push('--setup-only');
await import('./portable-demo.js');