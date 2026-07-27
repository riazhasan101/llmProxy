# GitHub Actions secrets (same names as Jikir / Quorum)

# Already set on repo (via CLI): DEPLOY_HOST, DEPLOY_USER, DEPLOY_PORT, DEPLOY_PATH
# Still required — paste the same private key used by Jikir:
#   DEPLOY_SSH_KEY  = contents of the VPS SSH private key (id_ed25519_vps / jikir deploy key)

DEPLOY_HOST=138.252.124.70
DEPLOY_USER=root
DEPLOY_PORT=22
DEPLOY_PATH=/opt/apps/rizoticllm

# Server one-time bootstrap (as root on VPS):
# 1. ssh-keygen -t ed25519 -f /root/.ssh/github_deploy_rizoticllm -N ""
# 2. Add github_deploy_rizoticllm.pub as Deploy Key (read-only) on
#    https://github.com/riazhasan101/llmProxy/settings/keys
# 3. git clone + init, or: bash deploy/bootstrap-once.sh
#
# Port map on this VPS:
#   Jikir       :8080
#   Quorum      :8081
#   RizoticLLM  :8082   →  http://138.252.124.70:8082
