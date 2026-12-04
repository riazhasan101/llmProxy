#!/usr/bin/env bash
# Expose RizoticLLM at https://$PUBLIC_DOMAIN through the host's existing Caddy.
#
# Idempotent and fail-safe: it never edits Caddy unless the domain is missing,
# always backs the config up first, validates before reloading, and restores
# the backup if anything goes wrong — other sites on the shared Caddy are never
# left broken. Any failure here only prints a warning; the app deploy goes on.
#
# Supported setups (auto-detected):
#   1. Caddy installed on the host       → appends to /etc/caddy/Caddyfile
#   2. Caddy in a Docker container       → appends to the bind-mounted Caddyfile
#   3. caddy-docker-proxy (label-driven) → prints CADDY_LABEL_NETWORK for deploy.sh
#
# Usage (from the app dir): bash deploy/setup-domain.sh
# Env: PUBLIC_DOMAIN (default llm.rizotic.com), RIZOTICLLM_HTTP_PORT (8082).
set -uo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "$0")/.." && pwd)}"
envval() { grep -E "^$1=" "$APP_DIR/.env" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"' || true; }

DOMAIN="${PUBLIC_DOMAIN:-$(envval PUBLIC_DOMAIN)}"
DOMAIN="${DOMAIN:-llm.rizotic.com}"
PORT="${RIZOTICLLM_HTTP_PORT:-$(envval RIZOTICLLM_HTTP_PORT)}"
PORT="${PORT:-8082}"

if [[ "$DOMAIN" == "none" || "$DOMAIN" == "off" ]]; then
  echo "[domain] PUBLIC_DOMAIN=$DOMAIN — skipping"
  exit 0
fi

# Also emitted as GitHub Actions annotations (the SSH action relays stdout), so
# the outcome is visible on the run page / check-runs API without log access.
log() { echo "[domain] $*"; echo "::notice title=domain::$*"; }

diagnose() {
  log "diag: docker containers: $(docker ps --format '{{.Names}}={{.Image}}' 2>/dev/null | tr '\n' ' ' | cut -c1-600)"
  log "diag: host caddy binary: $(command -v caddy || echo none); /etc/caddy: $(ls /etc/caddy 2>/dev/null | tr '\n' ' ' || echo missing)"
  local c
  for c in $(docker ps --format '{{.Names}}' 2>/dev/null); do
    local m
    m="$(docker inspect -f '{{range .Mounts}}{{.Source}}:{{.Destination}} {{end}}' "$c" 2>/dev/null | tr ' ' '\n' | grep -iE 'caddy|:80$|:443$' | tr '\n' ' ')"
    [[ -n "$m" ]] && log "diag: $c mounts: $m"
    local p
    p="$(docker port "$c" 2>/dev/null | grep -E '^(80|443)/' | tr '\n' ' ')"
    [[ -n "$p" ]] && log "diag: $c publishes: $p"
  done
  log "diag: listening on :80/:443: $(ss -ltnp 2>/dev/null | grep -E ':(80|443) ' | awk '{print $4, $6}' | tr '\n' ' ' | cut -c1-400)"
}

site_block() {
  local upstream="$1"
  cat <<EOF

# --- RizoticLLM (managed by llmProxy deploy/setup-domain.sh) ---
$DOMAIN {
	encode zstd gzip
	reverse_proxy $upstream {
		flush_interval -1
		transport http {
			read_timeout 0
			write_timeout 0
		}
	}
	header Strict-Transport-Security "max-age=31536000"
}
# --- end RizoticLLM ---
EOF
}

# apply_block <caddyfile on host> <upstream> <validate cmd...> -- <reload cmd...>
apply_block() {
  local file="$1" upstream="$2"; shift 2
  local validate=() reload=()
  while [[ $# -gt 0 && "$1" != "--" ]]; do validate+=("$1"); shift; done
  shift
  reload=("$@")

  if grep -qE "^[[:space:]]*(https?://)?${DOMAIN//./\\.}([[:space:]:,{]|$)" "$file"; then
    log "$DOMAIN already configured in $file — nothing to do"
    return 0
  fi

  local backup="$file.bak.rizoticllm.$(date +%Y%m%d%H%M%S)"
  cp -p "$file" "$backup" || { log "WARN: cannot back up $file"; return 1; }
  site_block "$upstream" >> "$file"

  if ! "${validate[@]}" >/tmp/rizoticllm-caddy-validate.log 2>&1; then
    log "WARN: Caddy rejected the new config — restoring backup"
    diagnose
    log "validate: $(head -c 400 /tmp/rizoticllm-caddy-validate.log | tr '\n' ' ')"
    cp -p "$backup" "$file"
    return 1
  fi
  if ! "${reload[@]}" >/tmp/rizoticllm-caddy-reload.log 2>&1; then
    log "WARN: Caddy reload failed — restoring backup and reloading the original"
    log "reload: $(head -c 400 /tmp/rizoticllm-caddy-reload.log | tr '\n' ' ')"
    cp -p "$backup" "$file"
    "${reload[@]}" >/dev/null 2>&1 || true
    return 1
  fi
  log "Added $DOMAIN → $upstream (backup: $backup). Certificate is issued automatically."
}

# --- 1/2/3: find Caddy ------------------------------------------------------
# Pick the Caddy that actually owns the public ports: a RUNNING container that
# publishes :443/:80 (or is host-networked). Other projects may ship their own
# Caddy containers (e.g. one stuck restarting) — those must not be touched.
CADDY_CTR=""
if command -v docker >/dev/null 2>&1; then
  for c in $(docker ps --filter status=running --format '{{.Names}}' 2>/dev/null); do
    img="$(docker inspect -f '{{.Config.Image}}' "$c" 2>/dev/null)"
    [[ "${img,,}" == *caddy* ]] || continue
    mode="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$c" 2>/dev/null)"
    if [[ "$mode" == "host" ]] || docker port "$c" 2>/dev/null | grep -qE '^(443|80)/tcp'; then
      CADDY_CTR="$c"; break
    fi
  done
fi

if [[ -n "$CADDY_CTR" ]]; then
  IMAGE="$(docker inspect -f '{{.Config.Image}}' "$CADDY_CTR")"
  log "Found Caddy container: $CADDY_CTR ($IMAGE)"

  if [[ "$IMAGE" == *docker-proxy* ]]; then
    NET="$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$CADDY_CTR" | awk '{print $1}')"
    log "caddy-docker-proxy detected (labels). Network: $NET"
    echo "CADDY_LABEL_NETWORK=$NET" > "$APP_DIR/.caddy-labels.env"
    exit 0
  fi

  # Host path of the Caddyfile mounted into the container.
  SRC="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}' "$CADDY_CTR")"
  if [[ -z "$SRC" ]]; then
    DIR="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/caddy"}}{{.Source}}{{end}}{{end}}' "$CADDY_CTR")"
    [[ -n "$DIR" && -f "$DIR/Caddyfile" ]] && SRC="$DIR/Caddyfile"
  fi
  if [[ -z "$SRC" || ! -f "$SRC" ]]; then
    log "WARN: could not locate the Caddyfile mounted into $CADDY_CTR — add deploy/Caddyfile.llm.rizotic.com by hand"
    diagnose
    exit 0
  fi

  # Reach the app on the host's published port. Host-networked Caddy uses
  # loopback; a bridged one uses its network gateway (= the host).
  MODE="$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$CADDY_CTR")"
  if [[ "$MODE" == "host" ]]; then
    UPSTREAM="127.0.0.1:$PORT"
  else
    GW="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}} {{end}}' "$CADDY_CTR" | awk '{print $1}')"
    UPSTREAM="${GW:-172.17.0.1}:$PORT"
  fi

  apply_block "$SRC" "$UPSTREAM" \
    docker exec "$CADDY_CTR" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile -- \
    docker exec "$CADDY_CTR" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile || true
  exit 0
fi

if command -v caddy >/dev/null 2>&1 && [[ -f /etc/caddy/Caddyfile ]]; then
  log "Found host Caddy: /etc/caddy/Caddyfile"
  RELOAD=(caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile)
  if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet caddy; then
    RELOAD=(systemctl reload caddy)
  fi
  apply_block /etc/caddy/Caddyfile "127.0.0.1:$PORT" \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile -- \
    "${RELOAD[@]}" || true
  exit 0
fi

log "WARN: no Caddy found on this host — add deploy/Caddyfile.llm.rizotic.com to your proxy by hand"
diagnose
exit 0
