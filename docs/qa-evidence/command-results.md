# QA Command Results

**Date:** 2026-11-29. Commands were run in the project workspace. No production database or credentials were used.

| Command / check | Exit / result | Notes |
| --- | --- | --- |
| `npm install` under Node 24 | 0 | Dependencies up to date; `better-sqlite3` native module rebuilt for Node 24. |
| `npm run demo:setup` | 0 | Initialized isolated portable PostgreSQL-compatible demo data. |
| `npm run demo:dev` | Running | Frontend at `http://127.0.0.1:5175`; API at `http://127.0.0.1:3003`. |
| `GET /api/health` | HTTP 200 | Local demo health response succeeded. |
| `GET /login` | HTTP 200 | Local frontend route succeeded. |
| `npm test` under Node 24 | 0; 82 passed, 0 failed | Runs against a disposable in-memory PostgreSQL-compatible database; 31.0 seconds. |
| `npm run build` | 0 | Vite 8.3.3; 1,980 modules; JS bundle 555.76 kB minified / 158.14 kB gzip; emits >500 kB chunk warning. |
| `npm run lint` | 0 | Existing unused-variable/import and React hook/render warnings remain. |
| `npm run qa:browser` | 0 | 164/164 checks passed; 72 viewport captures; zero overflow and browser errors. Image files were later deleted at the user's request. |
| `node --check` on retired and current browser QA scripts | 0 | Both scripts parse. |

The first test attempt under host-default Node 26 hit a sandbox loopback-listener restriction and Node 26 is outside the declared supported range. The final maintained test run was restarted under supported Node 24 with the required local-listener permission and passed. It emitted one `Unexpected idle client error` during the synthetic SQLite-to-PostgreSQL migration test; that test completed successfully and reported 100% record/constraint fidelity.
