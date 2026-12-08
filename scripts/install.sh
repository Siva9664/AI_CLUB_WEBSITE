#!/usr/bin/env bash
# Installation on Ubuntu 24.04, for a new server or an existing shared one. Safe to run again: every step that
# is already done is skipped, and nothing existing (databases, other sites, other services) is overwritten.
#
#   Existing server (reuse the database; the site goes live only with the separate, approved cutover):
#     sudo env "PATH=$PATH" scripts/install.sh --dry-run \
#          --pg-port 5433 --db-name aiclub_assessment_db --db-user ai_club_user --reuse-existing-db \
#          --env-from /etc/ai-club/production.env --migrate-env --create-restore-role \
#          --server-name 192.168.76.17 --server-name 10.10.16.197 --http
#     (the same without --dry-run; then: sudo env "PATH=$PATH" scripts/cutover.sh --approve)
#
#   New server:
#     sudo env "PATH=$PATH" scripts/install.sh --pg-port 5432 --db-name aiclub_assessment_db --db-user aiclub_app \
#          --create-db --server-name 192.168.1.10 --tls-cert /etc/ssl/aiclub/fullchain.pem --tls-key /etc/ssl/aiclub/privkey.pem \
#          [--cutover]
#
#   Every option of scripts/setup.sh --prod is accepted (see its header), plus:
#     --expect-sha SHA     deploy only this verified commit of origin/main
#     --cutover            after installing, run scripts/cutover.sh --approve (starts the services, enables Nginx)
#     --admin-id ID --admin-email E --admin-name N   first super administrator (asked for when missing)
#
# Steps: 1. scripts/setup.sh --prod  2. scripts/deploy.sh (staged release; existing database backed up and
# restore-tested first)  3. first super administrator, only if there is none  4. optional cutover.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
setup_args=(); deploy_args=(); admin_id=""; admin_email=""; admin_name=""; do_cutover=0; create_db=0
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
while (($#)); do
  case "$1" in
    --pg-host|--pg-port|--db-name|--db-user|--env-from|--prefer|--server-name|--lan-ip|--tls-cert|--tls-key|--approve-pg-restart|--api-workers)
      setup_args+=("$1" "$2"); shift ;;
    --create-db) create_db=1; setup_args+=("$1") ;;
    --reuse-existing-db|--create-restore-role|--migrate-env|--http|--approve-pg-settings|--skip-packages) setup_args+=("$1") ;;
    --expect-sha) deploy_args+=(--expect-sha "$2"); shift ;; --no-restore-check) deploy_args+=(--no-restore-check) ;;
    --cutover) do_cutover=1 ;;
    --admin-id) admin_id="$2"; shift ;; --admin-email) admin_email="$2"; shift ;; --admin-name) admin_name="$2"; shift ;;
    *) die "Unknown option $1" ;;
  esac; shift
done
export AICLUB_MODE=prod
require_root
here="$(cd "$(dirname "$0")" && pwd)"
dry=(); [[ "${DRY_RUN}" == "1" ]] && dry=(--dry-run)

# Node.js 22+ builds the frontend; Ubuntu 24.04 ships an older one. Stop before changing anything.
if ! command -v node >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0]>=22?0:1)'; then
  if [[ "${DRY_RUN}" == "1" ]]; then warn "Node.js 22+ is not installed; the real run stops here until it is (docs/DEPLOYMENT.md)"
  else die "Install Node.js 22 or newer first (NodeSource 22.x apt repository, docs/DEPLOYMENT.md), then run this again."; fi
fi

log "Step 1/4: server setup (packages, service user, database target, settings, units, staged Nginx site)"
"${here}/setup.sh" --prod "${dry[@]+"${dry[@]}"}" "${setup_args[@]+"${setup_args[@]}"}"

log "Step 2/4: release"
if [[ -e "${CURRENT_LINK}" ]]; then
  ok "A release is already installed ($(basename "$(readlink -f "${CURRENT_LINK}")")); skipped. Update with scripts/deploy.sh."
elif [[ "${DRY_RUN}" == "1" ]]; then
  "${here}/deploy.sh" --ref origin/main "${deploy_args[@]+"${deploy_args[@]}"}"
else
  ((create_db)) && deploy_args+=(--fresh-database)
  "${here}/deploy.sh" --ref origin/main --execute --confirm-production "${deploy_args[@]+"${deploy_args[@]}"}"
fi

log "Step 3/4: first super administrator"
cli=(sudo -u "${APP_USER}" -- env "ENV_FILE=${PROD_ENV_FILE}" "${CURRENT_LINK}/backend/.venv/bin/python" -m app.cli)
if [[ "${DRY_RUN}" == "1" ]]; then
  run "${cli[@]}" has-super-admin
  log "[dry-run] an existing super administrator is kept; one is created (password asked twice, never echoed) only if none exists"
else
  status=0; (cd "${CURRENT_LINK}/backend" && "${cli[@]}" has-super-admin) || status=$?
  if ((status == 0)); then ok "A super administrator already exists; none created"
  elif ((status == 3)); then
    [[ -t 0 ]] || die "No terminal to ask for the administrator's password; run this script interactively."
    while [[ -z "${admin_id}" ]]; do read -r -p "Sign-in ID for the super administrator (for example ADMIN-01): " admin_id; done
    while [[ -z "${admin_email}" ]]; do read -r -p "Email address: " admin_email; done
    while [[ -z "${admin_name}" ]]; do read -r -p "Full name: " admin_name; done
    (cd "${CURRENT_LINK}/backend" && "${cli[@]}" create-super-admin --if-missing \
      --member-id "${admin_id}" --email "${admin_email}" --name "${admin_name}") || die "The super administrator was not created; run this script again."
  else
    die "Could not check for a super administrator (see the message above)."
  fi
fi

log "Step 4/4: go live"
if ((do_cutover)) && [[ "${DRY_RUN}" == "1" ]]; then
  log "[dry-run] would run: ${here}/cutover.sh --approve (its own --dry-run plan needs an installed release)"
elif ((do_cutover)); then
  "${here}/cutover.sh" --approve
else
  ok "Installed and staged. Nothing is serving yet. Review, then go live with:"
  log "  sudo env \"PATH=\$PATH\" ${here}/cutover.sh --dry-run"
  log "  sudo env \"PATH=\$PATH\" ${here}/cutover.sh --approve"
fi
