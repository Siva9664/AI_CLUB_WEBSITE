// Retired unsafe acceptance runner. It used fixed credentials and a shared
// PostgreSQL fallback. Keep this entry point fail-closed for old references.
console.error(
  'This legacy acceptance runner has been retired because it could mutate a shared database. ' +
    'Use `npm run demo:setup`, `npm run demo:dev`, and `npm run qa:browser` for isolated QA.',
);
process.exitCode = 1;
