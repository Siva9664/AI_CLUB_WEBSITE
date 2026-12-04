# Bug Report and Fix Log

**Date:** 2026-11-29

## Fixed during QA

1. **Automated tests depended on a developer-private env file.** Updated `test/development-config.test.js` to validate the committed example configuration and local PostgreSQL fallback, so a developer's ignored `.env.development` is not required.
2. **Test discovery included unrelated root files.** Updated `server/scripts/run-isolated-suite.js` to discover the maintained `test/**/*.test.js` suite. The malformed, untracked root `ui.test.js` is not part of the maintained suite and was left untouched.
3. **SQLite native module was incompatible with the default Node 26 runtime.** Declared the supported Node 20/22/23/24 range for the installed `better-sqlite3` version, approved its install script in the package manifest, and rebuilt it with Node 24. Node 26 is outside the declared engine range.
4. **Legacy acceptance runner could target shared data.** Retired `server/scripts/run-browser-acceptance.js`; it no longer contains fixed credentials, a database fallback, or mutation logic. The isolated browser runner is `npm run qa:browser`.

## Verification findings

- Browser QA: **164 passed, 0 failed**, zero horizontal overflow, zero captured browser errors.
- Maintained Node test suite: see final result in [command results](docs/qa-evidence/command-results.md).
- Production build: passes; Vite reports a 555.76 kB minified JavaScript chunk.
- Lint: exits 0 with existing warnings, including unused imports/variables, state updates in effects, render purity, and hook dependency warnings.

## Remaining issues

- CSP is disabled in Helmet configuration and needs a tested production policy.
- Large client bundle and lint warnings should be cleaned up.
- No production database, deployment environment, or external storage integration was available for end-to-end verification.
