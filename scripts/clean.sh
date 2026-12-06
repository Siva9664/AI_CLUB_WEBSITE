#!/usr/bin/env bash
# Remove rebuildable artefacts. Lists what would be removed unless --yes is given.
# Never touches backups, media storage, env files or application databases.
# Usage: scripts/clean.sh [--yes] [--deps]   (--deps also removes node_modules and .venv)
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
deps=0
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
for arg in "$@"; do [[ "${arg}" == "--deps" ]] && deps=1; done
cd "${REPO_ROOT}" || exit 1
targets=(frontend/dist frontend/e2e/artifacts frontend/test-results frontend/playwright-report "${RUNTIME_DIR}/artifacts" backend/.pytest_cache backend/.ruff_cache coverage)
while IFS= read -r dir; do targets+=("${dir}"); done < <(find backend -type d -name __pycache__ -not -path '*/.venv/*')
while IFS= read -r file; do targets+=("${file}"); done < <(find "${LOG_DIR}" -type f -name '*.log' -mtime +14 2>/dev/null)
((deps)) && targets+=(node_modules frontend/node_modules backend/.venv)
existing=(); for t in "${targets[@]}"; do [[ -e "${t}" ]] && existing+=("${t}"); done
if ((${#existing[@]} == 0)); then ok "Nothing to clean"; else
  printf '  %s\n' "${existing[@]}"
  if [[ "${ASSUME_YES}" == "1" ]]; then rm -rf -- "${existing[@]}"; ok "Removed ${#existing[@]} item(s)"; else warn "Dry run: re-run with --yes to remove these"; fi
fi
if [[ -f "${RUNTIME_DIR}/pg-test/test.env" ]] && pg_ctl -D "${RUNTIME_DIR}/pg-test/data" status >/dev/null 2>&1; then
  if [[ "${ASSUME_YES}" == "1" ]]; then "$(dirname "$0")/test-db.sh" clean-orphans; else log "Orphaned pytest databases are dropped with --yes"; fi
fi
