#!/usr/bin/env bash
# Production deploy on the Ubuntu host (run from the app root on the server).
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/apps/rizoticllm}"
BRANCH="${DEPLOY_BRANCH:-main}"
COMPOSE_FILES=(-f docker-compose.yml -f deploy/docker-compose.prod.yml)

cd "$APP_DIR"

echo "==> Fetching $BRANCH"
export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -i /root/.ssh/github_deploy_rizoticllm -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new}"
git fetch --prune origin
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"

if [[ ! -f .env ]]; then
  echo "ERROR: missing $APP_DIR/.env — run deploy/init-env.sh first."
  exit 1
fi

echo "==> Public domain / HTTPS (shared Caddy)"
rm -f .caddy-labels.env
bash deploy/setup-domain.sh || echo "WARN: domain setup skipped"
if [[ -f .caddy-labels.env ]]; then
  set -a; source .caddy-labels.env; set +a
  COMPOSE_FILES+=(-f deploy/docker-compose.caddy-labels.yml)
fi

echo "==> Building and starting Docker stack (prod overlay)"
docker compose "${COMPOSE_FILES[@]}" pull || true
docker compose "${COMPOSE_FILES[@]}" build --pull
docker compose "${COMPOSE_FILES[@]}" up -d --remove-orphans

PORT="$(grep -E '^RIZOTICLLM_HTTP_PORT=' .env | cut -d= -f2 || true)"
PORT="${PORT:-8082}"

echo "==> Waiting for /api/ping on :$PORT"
for i in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/ping" >/dev/null 2>&1; then
    echo "Healthy — http://$(hostname -I | awk '{print $1}'):${PORT}/"
    docker compose "${COMPOSE_FILES[@]}" ps
    exit 0
  fi
  sleep 3
done

echo "WARNING: health check timed out"
docker compose "${COMPOSE_FILES[@]}" ps
docker compose "${COMPOSE_FILES[@]}" logs --tail=80 rizoticllm || true
exit 1
