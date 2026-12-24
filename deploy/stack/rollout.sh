#!/usr/bin/env bash
# Runs on the server, copied there by .github/workflows/deploy.yml.
# Pulls one prebuilt image, switches to it, and goes back if it is unhealthy.
#
# Env: TAG (sha-<commit>), GHCR_USER, GHCR_TOKEN (short-lived job token).
set -euo pipefail

STACK_DIR="${STACK_DIR:-/opt/stacks/rizoticllm}"
REPO="ghcr.io/riazhasan101/rizoticllm"
SERVICE="rizoticllm"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[[ "${TAG:-}" =~ ^sha-[0-9a-f]{7}$ ]] || { echo "ERROR: TAG must look like sha-1a2b3c4"; exit 1; }
[[ -f "$STACK_DIR/.env" ]] || { echo "ERROR: $STACK_DIR/.env is missing; nothing was changed."; exit 1; }
cd "$STACK_DIR"

# The repo is public, so are its Actions logs: hide emails and long tokens.
mask() { sed -E 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/<email>/g; s/[A-Za-z0-9_-]{24,}/<redacted>/g'; }

healthy() {
  docker compose up -d --pull never --wait --wait-timeout 180 || return 1
  local addr
  addr="$(docker compose port "$SERVICE" 3005)" || return 1
  curl -fsS --max-time 10 "http://${addr/0.0.0.0/127.0.0.1}/api/ping" >/dev/null
}

echo "==> Pulling $REPO:$TAG"
# Keep the token out of /root/.docker/config.json.
AUTH_DIR="$(mktemp -d)"
trap 'rm -rf "$AUTH_DIR"' EXIT
printf '%s' "$GHCR_TOKEN" | docker --config "$AUTH_DIR" login ghcr.io -u "$GHCR_USER" --password-stdin >/dev/null 2>&1 \
  || { echo "ERROR: GHCR login failed; nothing was changed."; exit 1; }
docker --config "$AUTH_DIR" pull -q "$REPO:$TAG"

sed "s/__TAG__/$TAG/" "$SRC_DIR/compose.yml" > compose.next.yml
docker compose -f compose.next.yml config -q

# Remember what is running now, including the image from the old source deploy.
new_id="$(docker image inspect -f '{{.Id}}' "$REPO:$TAG")"
old_ctr="$(docker ps -aq --filter label=com.docker.compose.project=rizoticllm --filter "label=com.docker.compose.service=$SERVICE" | head -1)"
old_id=""
[[ -z "$old_ctr" ]] || old_id="$(docker inspect -f '{{.Image}}' "$old_ctr")"
if [[ -n "$old_id" && "$old_id" != "$new_id" ]]; then
  docker tag "$old_id" "$REPO:rollback"
fi

if [[ -f compose.yml ]]; then
  cp -p compose.yml compose.previous.yml
else
  sed "s/__TAG__/rollback/" "$SRC_DIR/compose.yml" > compose.previous.yml
fi

echo "==> Switching to $TAG"
mv compose.next.yml compose.yml
if healthy; then
  echo "==> Healthy on $TAG"
  # Keep two images of this app only: the running one and :rollback.
  docker image ls --format '{{.Repository}}:{{.Tag}}' "$REPO" \
    | grep -vxF -e "$REPO:$TAG" -e "$REPO:rollback" -e "$REPO:<none>" \
    | xargs -r docker image rm || true
  exit 0
fi

echo "ERROR: $TAG is not healthy. Last log lines:"
docker compose logs --no-color --tail=40 "$SERVICE" 2>&1 | mask || true
if [[ -z "$old_id" ]]; then
  echo "No earlier version to go back to."
  exit 1
fi
echo "==> Going back to the previous version"
mv compose.previous.yml compose.yml
if healthy; then
  echo "Previous version is running again."
else
  echo "ERROR: the previous version is not healthy either; check the server."
fi
exit 1
