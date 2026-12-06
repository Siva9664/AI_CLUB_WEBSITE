#!/usr/bin/env bash
# Run every quality gate. Usage: scripts/test.sh [--quick] [--e2e] [--slow]
#   --quick  skip the production build and dependency audits
#   --e2e    also run Playwright browser tests (needs browsers installed)
#   --slow   include slow tests (e.g. the real 60-second access-code rotation)
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
quick=0; e2e=0; slow=0
for arg in "$@"; do case "${arg}" in --quick) quick=1 ;; --e2e) e2e=1 ;; --slow) slow=1 ;; esac; done
cd "${REPO_ROOT}" || exit 1
results=(); failed=0
gate() {
  local name="$1"; shift
  log "▶ ${name}"
  if "$@"; then results+=("PASS  ${name}"); else results+=("FAIL  ${name}"); failed=$((failed + 1)); fi
}
"$(dirname "$0")/test-db.sh" start >/dev/null
gate "Node lint (legacy server + tests)" npx --no-install oxlint --deny-warnings server shared test
gate "Frontend lint" npm --prefix frontend run lint
gate "Backend lint (ruff)" uv --directory backend run ruff check app tests alembic
pytest_args=(-q); ((slow)) || pytest_args+=(-m "not slow")
gate "Backend tests (pytest, native PostgreSQL)" uv --directory backend run pytest "${pytest_args[@]}"
gate "Frontend unit tests (vitest)" npm --prefix frontend test
gate "Legacy Node tests" npm test
if ((quick == 0)); then
  gate "Frontend production build" npm --prefix frontend run build
  gate "npm audit (frontend)" npm --prefix frontend audit --audit-level=low
  gate "npm audit (legacy server, production deps)" npm audit --omit=dev --audit-level=high
fi
if ((e2e)); then gate "Browser e2e (Playwright)" npm --prefix frontend run e2e; fi
printf '\n'; for line in "${results[@]}"; do
  if [[ "${line}" == PASS* ]]; then printf '%s%s%s\n' "${C_GREEN}" "${line}" "${C_RESET}"; else printf '%s%s%s\n' "${C_RED}" "${line}" "${C_RESET}"; fi
done
((failed == 0)) || die "${failed} gate(s) failed"
ok "All gates passed"
