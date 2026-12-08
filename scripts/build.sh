#!/usr/bin/env bash
# Build a release: frontend production bundle + locked backend environment check,
# packaged as a tarball from a clean git tree. Usage: scripts/build.sh [--ref REF] [--no-package]
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
ref="HEAD"; package=1
while (($#)); do case "$1" in --ref) ref="$2"; shift ;; --no-package) package=0 ;; --dry-run) DRY_RUN=1 ;; esac; shift; done
require_cmd git npm uv tar
cd "${REPO_ROOT}" || exit 1
sha="$(git rev-parse --short=12 "${ref}")"
if ((package)); then
  work="$(mktemp -d "${TMPDIR:-/tmp}/aiclub-build.XXXXXX")"
  # mktemp creates 0700; the archive root keeps this mode, and Nginx must be able to traverse the release.
  chmod 755 "${work}"
  trap 'rm -rf "${work}"' EXIT
  log "Exporting ${ref} (${sha}) from git (uncommitted changes are NOT included)"
  run git archive --format=tar "${ref}" | run tar -x -C "${work}"
  # The exact commit, checked by scripts/deploy.sh before the release is unpacked.
  [[ "${DRY_RUN}" == "1" ]] || git rev-parse --verify "${ref}^{commit}" >"${work}/RELEASE_COMMIT"
  src="${work}"
else
  src="${REPO_ROOT}"
fi
log "Installing frontend dependencies (npm ci)"
run npm --prefix "${src}/frontend" ci --no-audit --no-fund
log "Building frontend"
run npm --prefix "${src}/frontend" run build
log "Verifying backend lock file (uv lock --check)"
run uv --directory "${src}/backend" lock --check
if ((package)); then
  mkdir -p "${RUNTIME_DIR}/artifacts"
  artifact="${RUNTIME_DIR}/artifacts/aiclub-${sha}.tar.gz"
  run rm -rf "${src}/frontend/node_modules"
  run tar -C "${src}" -czf "${artifact}" .
  [[ "${DRY_RUN}" == "1" ]] || { sha256sum "${artifact}" >"${artifact}.sha256"; ok "Release artifact: ${artifact}"; }
  echo "${artifact}"
else
  ok "Frontend built at ${src}/frontend/dist"
fi
