#!/usr/bin/env bash
# The AI Club Nginx site on a server that also hosts other sites. Never removes or edits another site.
#
#   scripts/nginx-site.sh render   --server-name 192.168.76.17 --server-name 10.10.16.197 --http
#   scripts/nginx-site.sh check    [names/TLS options]       read-only: duplicate default_server, name conflicts
#   sudo scripts/nginx-site.sh stage    [names/TLS options]   snippets + sites-available/ai-club-platform.conf
#                                                             (not enabled; inert until activation)
#   sudo scripts/nginx-site.sh activate --approve [--retire-site ai-club] [--verify-api] [names/TLS options]
#   sudo scripts/nginx-site.sh rollback [--snapshot DIR]      put back the files of the last activation
#
# Names/TLS options (the defaults come from NGINX_SERVER_NAMES and ALLOW_INSECURE_HTTP in the env file):
#   --server-name NAME   repeatable; explicit LAN addresses or host names (never "_", never a default_server)
#   --http               plain HTTP, private addresses only (temporary LAN testing)
#   --tls-cert FILE --tls-key FILE   HTTPS with these certificate files (official assessments)
#   --allow-public-name  permit a non-private name (an Internet-facing domain with HTTPS)
# activate snapshots every file it changes, runs nginx -t, reloads, checks the site through Nginx with the
# right Host header and restores the snapshot (then reloads again) if any step fails.
# shellcheck source=scripts/lib/common.sh
source "$(dirname "$0")/lib/common.sh"
parse_common_flags "$@"; set -- "${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}"
action="${1:-}"; shift || true
names=(); http=""; cert=""; key=""; approve=0; retire=(); verify_api=0; allow_public=0; snapshot=""
while (($#)); do
  case "$1" in
    --server-name) names+=("$2"); shift ;; --http) http=1 ;; --tls-cert) cert="$2"; shift ;; --tls-key) key="$2"; shift ;;
    --approve) approve=1 ;; --retire-site) retire+=("$2"); shift ;; --verify-api) verify_api=1 ;;
    --allow-public-name) allow_public=1 ;; --snapshot) snapshot="$2"; shift ;;
    *) die "Unknown option $1" ;;
  esac; shift
done

AVAILABLE="${NGINX_DIR}/sites-available"; ENABLED="${NGINX_DIR}/sites-enabled"
SITE_FILE="${AVAILABLE}/${SITE_NAME}"; SITE_LINK="${ENABLED}/${SITE_NAME}"
RATELIMIT_FILE="${NGINX_DIR}/conf.d/ai-club-ratelimit.conf"
SNIPPETS=(ai-club-common.conf ai-club-proxy.conf ai-club-headers-repeat.conf)
NGINX_STATE="${STATE_DIR}/nginx"

settings_from_env() {
  if [[ -r "${PROD_ENV_FILE}" ]]; then
    local NGINX_SERVER_NAMES="" ALLOW_INSECURE_HTTP="" NGINX_TLS_CERT="" NGINX_TLS_KEY=""
    load_env_file "${PROD_ENV_FILE}"
    if ((${#names[@]} == 0)) && [[ -n "${NGINX_SERVER_NAMES}" ]]; then IFS=' ' read -r -a names <<<"${NGINX_SERVER_NAMES}"; fi
    [[ -n "${http}" || -n "${cert}" ]] || { [[ "${ALLOW_INSECURE_HTTP}" == "true" ]] && http=1; }
    [[ -n "${cert}" ]] || cert="${NGINX_TLS_CERT}"
    [[ -n "${key}" ]] || key="${NGINX_TLS_KEY}"
  fi
}

is_private_name() {
  local n="$1"
  [[ "${n}" =~ ^10\. || "${n}" =~ ^192\.168\. || "${n}" =~ ^172\.(1[6-9]|2[0-9]|3[01])\. || "${n}" =~ ^127\. ]] && return 0
  [[ "${n}" == localhost || "${n}" == *.local || "${n}" == *.lan || "${n}" == *.internal || "${n}" == *.home.arpa ]]
}

validate_settings() {
  ((${#names[@]})) || die "No server names: give --server-name (one per LAN address or host name)"
  local n
  for n in "${names[@]}"; do
    [[ "${n}" =~ ^[A-Za-z0-9.:-]+$ ]] || die "Invalid server name '${n}' (no wildcards, no '_')"
    if ! is_private_name "${n}"; then
      [[ -n "${http}" ]] && die "${n} is not a private address: plain HTTP is only for temporary private-network testing"
      ((allow_public)) || die "${n} is not a private address; add --allow-public-name only for an intended Internet-facing HTTPS site"
    fi
  done
  if [[ -z "${http}" ]]; then
    [[ -n "${cert}" && -n "${key}" ]] || die "HTTPS needs --tls-cert and --tls-key (or --http for temporary LAN testing)"
    [[ "${cert}" =~ ^/[A-Za-z0-9._/-]+$ && "${key}" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "Certificate paths must be absolute and plain"
  fi
}

render() {
  local template joined
  joined="$(IFS=' '; echo "${names[*]}")"
  if [[ -n "${http}" ]]; then template="${REPO_ROOT}/deploy/nginx/ai-club-http.conf.template"
  else template="${REPO_ROOT}/deploy/nginx/ai-club-https.conf.template"; fi
  sed -e "s#__SERVER_NAMES__#${joined}#g" -e "s#__TLS_CERT__#${cert}#g" -e "s#__TLS_KEY__#${key}#g" "${template}"
}

# The file an enabled entry refers to. Links into /etc/nginx are read below NGINX_DIR (identical on a server).
site_path() {
  local f="$1" t
  [[ -L "${f}" ]] || { echo "${f}"; return; }
  t="$(readlink "${f}")"
  case "${t}" in /etc/nginx/*) echo "${NGINX_DIR}/${t#/etc/nginx/}" ;; /*) echo "${t}" ;; *) echo "$(dirname "${f}")/${t}" ;; esac
}

# Files of the enabled configuration other than ours (and other than the sites being retired).
other_enabled_files() {
  local f base skip r
  for f in "${ENABLED}"/* "${NGINX_DIR}"/conf.d/*.conf; do
    [[ -e "${f}" || -L "${f}" ]] || continue
    base="$(basename "${f}")"; skip=0
    [[ "${base}" == "${SITE_NAME}" || "${f}" == "${RATELIMIT_FILE}" ]] && skip=1
    for r in "${retire[@]+"${retire[@]}"}"; do [[ "${base}" == "${r}" ]] && skip=1; done
    ((skip)) || { f="$(site_path "${f}")"; [[ -f "${f}" ]] && echo "${f}"; }
  done
  return 0
}

# listen keys (addr:port) declared default_server, one per line, from config text on stdin.
default_listens() {
  sed -e 's/#.*//' | grep -oE '^[[:space:]]*listen[[:space:]]+[^;]*default_server[^;]*;' \
    | awk '{a=$2; if (a ~ /^[0-9]+$/) a="*:" a; print a}' || true
}

check() {
  local problems=() f dup n others
  mapfile -t others < <(other_enabled_files)
  # 1. duplicate default_server across the enabled configuration (including our site, which declares none).
  dup="$( { for f in "${others[@]+"${others[@]}"}"; do default_listens <"${f}"; done; render | default_listens; } | sort | uniq -d)"
  [[ -z "${dup}" ]] || problems+=("more than one default_server for: ${dup//$'\n'/, }")
  # 2. our names already claimed by another enabled site on the same ports (nginx would ignore one of them).
  for n in "${names[@]}"; do
    for f in "${others[@]+"${others[@]}"}"; do
      if sed -e 's/#.*//' "${f}" | grep -E '^[[:space:]]*server_name[[:space:]]' | grep -qwF -- "${n}"; then
        problems+=("${n} is already a server_name in $(basename "${f}") (retire that site with --retire-site $(basename "${f}") during cutover)")
      fi
    done
  done
  # 3. the rendered site never claims the default server and keeps API routes ahead of static regexes.
  render | sed -e 's/#.*//' | grep -q 'default_server' && problems+=("the rendered site declares default_server")
  grep -q 'location \^~ /api/ {' "${REPO_ROOT}/deploy/nginx/ai-club-common.conf" || problems+=("ai-club-common.conf: /api/ must be a ^~ location")
  if ((${#problems[@]})); then printf '  - %s\n' "${problems[@]}" >&2; return 1; fi
  ok "Nginx check passed: no duplicate default_server, names ${names[*]} are free, API locations take precedence"
}

install_files() {
  local manifest="$1" s tmp
  run install -d -m 755 "${NGINX_DIR}/snippets" "${AVAILABLE}" "${ENABLED}" "${NGINX_DIR}/conf.d"
  for s in "${SNIPPETS[@]}"; do
    [[ "${DRY_RUN}" == "1" ]] || save_path_state "${manifest}" "${NGINX_DIR}/snippets/${s}"
    run install -m 644 "${REPO_ROOT}/deploy/nginx/${s}" "${NGINX_DIR}/snippets/${s}"
  done
  # The campus NAT address list is the operator's file: installed once, never overwritten.
  if [[ ! -f "${NGINX_DIR}/snippets/ai-club-campus-networks.conf" ]]; then
    [[ "${DRY_RUN}" == "1" ]] || save_path_state "${manifest}" "${NGINX_DIR}/snippets/ai-club-campus-networks.conf"
    run install -m 644 "${REPO_ROOT}/deploy/nginx/ai-club-campus-networks.conf" "${NGINX_DIR}/snippets/ai-club-campus-networks.conf"
  fi
  if [[ "${DRY_RUN}" == "1" ]]; then log "[dry-run] would write ${SITE_FILE}:"; render; return 0; fi
  save_path_state "${manifest}" "${SITE_FILE}"
  tmp="$(mktemp "${AVAILABLE}/.${SITE_NAME}.XXXXXX")"; render >"${tmp}"; chmod 644 "${tmp}"; mv -f "${tmp}" "${SITE_FILE}"
}

staged_up_to_date() {
  local sn
  [[ -f "${SITE_FILE}" && -f "${NGINX_DIR}/snippets/ai-club-campus-networks.conf" ]] || return 1
  cmp -s <(render) "${SITE_FILE}" || return 1
  for sn in "${SNIPPETS[@]}"; do cmp -s "${REPO_ROOT}/deploy/nginx/${sn}" "${NGINX_DIR}/snippets/${sn}" || return 1; done
}

new_snapshot() {
  local dir; dir="${NGINX_STATE}/$(date +%Y%m%d-%H%M%S)-$1"
  mkdir -p "${dir}"; chmod 700 "${STATE_DIR}" "${NGINX_STATE}" "${dir}" 2>/dev/null || true
  : >"${dir}/manifest.tsv"; echo "${dir}"
}

nginx_test() { nginx -t -q 2>&1; }

restore_snapshot() {
  local dir="$1" out
  warn "Restoring the Nginx files saved in ${dir}"
  restore_path_states "${dir}/manifest.tsv"
  if out="$(nginx_test)"; then
    systemctl reload nginx && ok "Previous Nginx configuration restored and reloaded" && return 0
    warn "Nginx did not reload after the restore"; return 1
  fi
  warn "nginx -t still fails after the restore:"; printf '%s\n' "${out}" >&2; return 1
}

verify_site() {
  local n="${names[0]}" base curl_args=(-fsS --max-time 10)
  if [[ -n "${http}" ]]; then base="http://${n}"; curl_args+=(--resolve "${n}:80:127.0.0.1")
  else base="https://${n}"; curl_args+=(-k --resolve "${n}:443:127.0.0.1"); fi  # -k: loopback liveness only
  curl "${curl_args[@]}" "${base}/" 2>/dev/null | grep -q '<div id="root">' || { warn "The site did not serve the application at ${base}/"; return 1; }
  if ((verify_api)); then
    curl "${curl_args[@]}" -o /dev/null "${base}/api/v1/health/ready" || { warn "The API is not reachable through Nginx at ${base}/api/v1/health/ready"; return 1; }
  fi
  ok "Served through Nginx at ${base}/ $( ((verify_api)) && echo '(website and API)')"
}

case "${action}" in
  render) settings_from_env; validate_settings; render ;;
  check) settings_from_env; validate_settings; check || exit 1 ;;
  stage)
    require_root; settings_from_env; validate_settings
    if staged_up_to_date; then
      ok "Nginx site ${SITE_FILE} already staged and up to date"; exit 0
    fi
    dir=""; [[ "${DRY_RUN}" == "1" ]] || dir="$(new_snapshot stage)"
    install_files "${dir:-/dev/null}/manifest.tsv"
    [[ "${DRY_RUN}" == "1" ]] && exit 0
    # Snippets are shared with an already active site: validate, and put everything back if they break it.
    if [[ -L "${SITE_LINK}" ]] && ! out="$(nginx_test)"; then
      printf '%s\n' "${out}" >&2; restore_snapshot "${dir}" || true; die "nginx -t failed with the new files; restored"
    fi
    ok "Staged ${SITE_FILE} (not enabled). Activate with: scripts/nginx-site.sh activate --approve"
    ;;
  activate)
    require_root; settings_from_env; validate_settings
    ((approve)) || [[ "${DRY_RUN}" == "1" ]] || die "Activation changes the live web server: add --approve"
    for r in "${retire[@]+"${retire[@]}"}"; do
      [[ "${r}" =~ ^[A-Za-z0-9._-]+$ && "${r}" != "${SITE_NAME}" ]] || die "Invalid --retire-site ${r}"
      [[ -e "${ENABLED}/${r}" || -L "${ENABLED}/${r}" ]] || { warn "${r} is not enabled; nothing to retire"; continue; }
      # Only the retired AI Club site is ever disabled: the Express build (/opt/ai-club) or its port 3002.
      grep -Eq '/opt/ai-club|127\.0\.0\.1:3002|snippets/ai-club-common\.conf' "$(site_path "${ENABLED}/${r}")" \
        || die "${r} does not look like the retired AI Club site; refusing to disable it"
    done
    check || die "Fix the problems above first; nothing was changed"
    if [[ "${DRY_RUN}" == "1" ]]; then
      install_files /dev/null
      run install -m 644 "${REPO_ROOT}/deploy/nginx/ai-club-ratelimit.conf" "${RATELIMIT_FILE}"
      run ln -sfn "../sites-available/${SITE_NAME}" "${SITE_LINK}"
      for r in "${retire[@]+"${retire[@]}"}"; do run rm -f "${ENABLED}/${r}"; done
      run nginx -t; run systemctl reload nginx; exit 0
    fi
    dir="$(new_snapshot activate)"; manifest="${dir}/manifest.tsv"
    echo "${dir}" >"${NGINX_STATE}/last-activation"
    install_files "${manifest}"
    save_path_state "${manifest}" "${RATELIMIT_FILE}"
    install -m 644 "${REPO_ROOT}/deploy/nginx/ai-club-ratelimit.conf" "${RATELIMIT_FILE}"
    save_path_state "${manifest}" "${SITE_LINK}"
    ln -sfn "../sites-available/${SITE_NAME}" "${SITE_LINK}"
    for r in "${retire[@]+"${retire[@]}"}"; do
      [[ -e "${ENABLED}/${r}" || -L "${ENABLED}/${r}" ]] || continue
      save_path_state "${manifest}" "${ENABLED}/${r}"
      rm -f -- "${ENABLED}/${r}"   # only the link in sites-enabled; sites-available/${r} is kept
      log "Disabled retired site ${r} (its file in sites-available is kept)"
    done
    if ! out="$(nginx_test)"; then
      printf '%s\n' "${out}" >&2; restore_snapshot "${dir}" || true
      die "nginx -t failed; the previous configuration was restored. Nothing else changed."
    fi
    if grep -qi 'conflicting server name' <<<"${out}"; then
      printf '%s\n' "${out}" >&2; restore_snapshot "${dir}" || true; die "Nginx reports conflicting server names; restored"
    fi
    if ! systemctl reload nginx; then restore_snapshot "${dir}" || true; die "Nginx reload failed; the previous configuration was restored"; fi
    sleep 1
    if ! verify_site; then
      if restore_snapshot "${dir}"; then die "The site check failed; the previous Nginx configuration is active again"
      else die "The site check failed AND the restore did not complete; inspect ${dir} and run nginx -t"; fi
    fi
    ok "Nginx site ${SITE_NAME} active for ${names[*]} (snapshot ${dir})"
    ;;
  rollback)
    require_root
    [[ -n "${snapshot}" ]] || snapshot="$(cat "${NGINX_STATE}/last-activation" 2>/dev/null || true)"
    [[ -n "${snapshot}" && -f "${snapshot}/manifest.tsv" ]] || die "No activation snapshot found (give --snapshot DIR)"
    if [[ "${DRY_RUN}" == "1" ]]; then run restore_path_states "${snapshot}/manifest.tsv"; exit 0; fi
    restore_snapshot "${snapshot}" || die "Rollback incomplete; inspect ${snapshot}"
    ;;
  *) die "Usage: $0 render|check|stage|activate|rollback [options] (see the header of this script)" ;;
esac
