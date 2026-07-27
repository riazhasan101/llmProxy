#!/usr/bin/env bash
# One-time .env for IP:port deploy (Jikir/Quorum-style multi-app host).
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/apps/rizoticllm}"
HOST_IP="${HOST_IP:-138.252.124.70}"
PORT="${RIZOTICLLM_HTTP_PORT:-8082}"
PUBLIC_URL="http://${HOST_IP}:${PORT}"

cd "$APP_DIR"

if [[ -f .env ]]; then
  echo ".env already exists — not overwriting"
  exit 0
fi

# 64-char hex encryption key for provider API key storage
ENCRYPTION_KEY="$(openssl rand -hex 32)"

cat > .env <<EOF
NODE_ENV=production
PORT=3005
HOST=0.0.0.0
HOST_BIND=0.0.0.0
RIZOTICLLM_HTTP_PORT=${PORT}
ENCRYPTION_KEY=${ENCRYPTION_KEY}
# Optional SMTP (leave empty to show keys only in admin UI)
# SMTP_HOST=
# SMTP_PORT=587
# SMTP_USER=
# SMTP_PASS=
# SMTP_FROM=RizoticLLM <noreply@rizoticllm.local>
EOF
chmod 600 .env
echo "Created $APP_DIR/.env — public URL ${PUBLIC_URL}"
echo "Save ENCRYPTION_KEY securely; losing it makes stored provider keys unreadable."
