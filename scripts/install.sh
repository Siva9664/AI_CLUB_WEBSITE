#!/usr/bin/env bash
# First installation on a new Ubuntu 24.04 server, from nothing to a running site, in one command.
# Safe to run again: every step that is already done is skipped, and nothing existing is overwritten.
#
#   sudo scripts/install.sh --dry-run                                   # show every step, change nothing
#   sudo scripts/install.sh [--db-name aiclub_assessment_db]            # LAN-only (HTTP)
#   sudo scripts/install.sh --domain club.example.org --email admin@example.org [--db-name …]   # HTTPS
#   Optional: --admin-id ADMIN-01 --admin-email admin@example.org --admin-name "Club Administrator"
#
# Steps:
#   1. scripts/setup.sh --prod: packages, service user, directories, PostgreSQL role and a NEW database,
#      /etc/ai-club/production.env (random secrets), systemd units, Nginx site (skipped where present).
#   2. First release (only when none is installed): scripts/deploy.sh builds the site, backs up the database,
#      creates every table (alembic upgrade head), starts the services and checks their health.
#   3. First super administrator (only when there is none): asks for the sign-in ID, email and name, then the
#      password twice without echo. The password is never printed, logged or stored in plain text.
#   4. Health check and the address to open.
# Later updates: scripts/deploy.sh --ref origin/main --execute --confirm-production (runs the new migrations).
# Starting and stopping: scripts/start.sh, scripts/stop.sh, scripts/status.sh. The services also start at boot.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
setup_args=(); admin_id=""; admin_email=""; admin_name=""
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do
  case "$1" in
    --domain|--email|--db-name) setup_args+=("$1" "$2"); shift ;;
    --admin-id) admin_id="$2"; shift ;; --admin-email) admin_email="$2"; shift ;; --admin-name) admin_name="$2"; shift ;;
    *) die "Unknown option $1" ;;
  esac; shift
done
export AICLUB_MODE=prod
[[ "${EUID}" -eq 0 || "${DRY_RUN}" == "1" ]] || die "Run the installation as root: sudo scripts/install.sh"
dry=(); [[ "${DRY_RUN}" == "1" ]] && dry=(--dry-run)

# Node.js 22+ builds the frontend; Ubuntu 24.04 ships an older one. Stop before changing anything.
if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0]>=22?0:1)'; then
  if [[ "${DRY_RUN}" == "1" ]]; then warn "Node.js 22+ is not installed; the real run stops here until it is (docs/DEPLOYMENT.md)"
  else die "Install Node.js 22 or newer first (NodeSource 22.x apt repository, docs/DEPLOYMENT.md), then run this again."; fi
fi

log "Step 1/4: server setup (packages, database, settings, services, Nginx)"
"$(dirname "$0")/setup.sh" --prod "${dry[@]+"${dry[@]}"}" "${setup_args[@]+"${setup_args[@]}"}"

log "Step 2/4: first release"
if [[ -e "${CURRENT_LINK}" ]]; then
  ok "A release is already installed ($(basename "$(readlink -f "${CURRENT_LINK}")")); skipped. Update with scripts/deploy.sh."
else
  if [[ "${DRY_RUN}" == "1" ]]; then
    run "$(dirname "$0")/deploy.sh" --ref origin/main --execute --confirm-production
  else
    "$(dirname "$0")/deploy.sh" --ref origin/main --execute --confirm-production
  fi
fi

log "Step 3/4: first super administrator"
cli=(sudo -u aiclub env "ENV_FILE=${PROD_ENV_FILE}" "${CURRENT_LINK}/backend/.venv/bin/python" -m app.cli)
if [[ "${DRY_RUN}" == "1" ]]; then
  run "${cli[@]}" create-super-admin --if-missing --member-id "${admin_id:-<asked>}" --email "${admin_email:-<asked>}" --name "${admin_name:-<asked>}"
else
  status=0; (cd "${CURRENT_LINK}/backend" && "${cli[@]}" has-super-admin) || status=$?
  if ((status == 3)); then
    [[ -t 0 ]] || die "No terminal to ask for the administrator's password; run this script interactively."
    while [[ -z "${admin_id}" ]]; do read -r -p "Sign-in ID for the super administrator (for example ADMIN-01): " admin_id; done
    while [[ -z "${admin_email}" ]]; do read -r -p "Email address: " admin_email; done
    while [[ -z "${admin_name}" ]]; do read -r -p "Full name: " admin_name; done
    (cd "${CURRENT_LINK}/backend" && "${cli[@]}" create-super-admin --if-missing \
      --member-id "${admin_id}" --email "${admin_email}" --name "${admin_name}") || die "The super administrator was not created; run this script again."
  elif ((status != 0)); then
    die "Could not check for a super administrator (see the message above)."
  fi
fi

log "Step 4/4: health check"
if [[ "${DRY_RUN}" == "1" ]]; then run "$(dirname "$0")/health.sh"; exit 0; fi
"$(dirname "$0")/health.sh"
site="$(sed -nE 's#^PUBLIC_SITE_URL=(.*)$#\1#p' "${PROD_ENV_FILE}" | tail -1)"
ok "Installation complete. Open ${site:-the server address} and sign in at ${site:-}/login with the super administrator."
