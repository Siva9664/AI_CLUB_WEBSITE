# FastAPI candidate implementation report — 2026-12-04

## Implemented in the current audit checkout

| Area | Implemented files | Evidence | Status |
|---|---|---|---|
| Runtime/configuration | `backend/pyproject.toml`, `backend/uv.lock`, `backend/app/core/config.py` | Locked offline resolution passes; Python 3.12.3 is available | Candidate implemented; dependency installation blocked |
| PostgreSQL | `backend/app/core/database.py` | Async SQLAlchemy 2 engine, `psycopg`, bounded pool, session dependency, `SELECT 1` readiness probe | Code present; native PostgreSQL is stopped, no connection tested |
| Lifecycle/health | `backend/app/main.py` | Lifespan disposes engine; live, ready, compatibility health and `/api/v1/ping`; FastAPI docs at `/docs` | Code present; HTTP app not importable until dependencies install |
| Request controls | `backend/app/middleware/` | Request ID, JSON access logs, explicit-origin checks, double-submit CSRF, explicit credentialed CORS | Code present; HTTP/security tests not run |
| Authentication | `backend/app/api/v1/routes/auth.py`, `backend/app/api/dependencies.py`, `backend/app/services/auth.py`, `backend/app/repositories/auth.py` | Existing cookie name, hashed DB session token, Node scrypt format, account status, admin requirement and permission dependency | Candidate implemented; DB session/login workflows not exercised |
| Administrator accounts | `backend/app/api/v1/routes/admin.py`, `backend/app/services/admin_accounts.py`, `backend/app/schemas/admin.py` | Account list/create/update/delete, suspend/reactivate, one-time password reset, student profile/skills, session revocation, audit entries, and serialized final-super-admin protection | Candidate implemented; dependency install, route tests, and native DB behavior not verified |
| Activity log reads | `backend/app/api/v1/routes/admin.py`, `backend/app/services/activity_logs.py` | Permission-checked recent logs and searchable/filterable/paginated audit reads; detects whether the `status` column is present | Candidate implemented; HTTP/database behavior and audit immutability acceptance not verified |
| Public reads | `backend/app/api/v1/routes/public.py` | Published non-news CMS entries, gallery, public settings, public achievements and guests; news deliberately excluded until approval policy is ported | Candidate implemented; DB response parity not tested |
| Alembic | `backend/alembic.ini`, `backend/alembic/env.py`, `backend/alembic/README.md` | Runtime configured with no fabricated revision/baseline | BLOCKED pending native schema and checksum audit |
| Deployment | `deploy/systemd/ai-club-fastapi.service`, `deploy/nginx/ai-club-fastapi-candidate.conf` | `systemd-analyze verify` accepts candidate unit | Candidate only; not installed, enabled or used for traffic |
| Endpoint tracking | `API_MIGRATION_MATRIX.md` | 161 Express endpoint declarations inventoried; 22 mapped to candidate paths | Incomplete; remaining domain endpoints marked `NOT IMPLEMENTED` |

## Password compatibility

The existing server stores `scrypt:<32-character-hex-salt>:<128-character-hex-key>`. The Python verifier and hash helper use Node `crypto.scrypt` defaults (`N=16384`, `r=8`, `p=1`, 64-byte output) and treat the hex salt as the UTF-8 text Node passes to `scrypt`. The synthetic test generated a hash in Node and verified it in Python, then generated a hash in Python and verified it in Node.

**Result:** 1 cross-language test passed. This does not verify login against actual user records.

## Important limitations

- Current native PostgreSQL cluster is PostgreSQL 16 on configured port 5433 and is stopped. Actual database name, role, tables, migration rows, and data were not verified.
- The current branch has SQL migration `014_activity_status.sql`. Cached `origin/main` has a different migration numbered `014_unify_roll_number.sql`; the latter also contains duplicated/overlapping `011` files. Do not stamp or apply an Alembic baseline until native schema/checksums and a restored test copy are reviewed.
- Current auth read/write queries expect the existing `users`, `sessions`, and login audit columns documented in this checkout. They have not run on the native schema.
- Account routes depend on the existing `users.last_login_at`, `student_profiles.academic_roll_number`, and `profile_skills` schema. Those operations have only been syntax-compiled and have not run against PostgreSQL; persistent editable role records remain absent.
- Login throttling is per-process memory. Before multi-worker deployment it must move to shared storage or the deployment must enforce an effective shared rate limit.
- Password recovery/email, frontend cutover, remaining CMS/catalog/role/file operations, all assessment and community workflows, protected file serving, full news API, domain migrations, backup/restore, and all remaining endpoints are not migrated.
- Existing Express services remain the live compatibility reference. No production traffic points at this candidate.

## Checks run

- `PYTHONPATH=backend python3 -m unittest discover -s backend/tests -v`: 1 passed.
- Python compile check across `backend/app`, `backend/alembic`, and `backend/tests`: passed.
- `uv lock --locked --offline --project backend`: passed (39 locked packages).
- `uv sync --locked --offline --project backend`: blocked; the SQLAlchemy wheel is not in the local cache and network is unavailable.
- `systemd-analyze verify deploy/systemd/ai-club-fastapi.service`: passed; host also reports an unrelated installed AnyDesk legacy path warning.
- Nginx candidate configuration parsed, then `nginx -t` failed when the restricted host denied binding its loopback listener (`Operation not permitted`). It is not installed or serving traffic.
