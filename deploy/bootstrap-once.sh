#!/usr/bin/env bash
# First-time bootstrap on the Ubuntu VPS (run once as root).
set -euo pipefail
APP_DIR=/opt/apps/rizoticllm
export GIT_SSH_COMMAND='ssh -i /root/.ssh/github_deploy_rizoticllm -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new'

mkdir -p /opt/apps
if [[ ! -d "$APP_DIR/.git" ]]; then
  git clone git@github.com:riazhasan101/llmProxy.git "$APP_DIR"
else
  cd "$APP_DIR"
  git fetch origin main
  git reset --hard origin/main
fi

cd "$APP_DIR"
sed -i 's/\r$//' deploy/deploy.sh deploy/init-env.sh deploy/bootstrap-once.sh || true
chmod +x deploy/deploy.sh deploy/init-env.sh deploy/bootstrap-once.sh
bash deploy/init-env.sh
bash deploy/deploy.sh
