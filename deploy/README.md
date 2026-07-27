# GitHub Actions secrets (same names as Jikir / Quorum)

DEPLOY_HOST=138.252.124.70
DEPLOY_USER=root
DEPLOY_PORT=22
DEPLOY_PATH=/opt/apps/rizoticllm
DEPLOY_SSH_KEY=<private key that can SSH to the VPS>

# Server one-time bootstrap (as root on VPS):
# 1. Create deploy key: ssh-keygen -t ed25519 -f /root/.ssh/github_deploy_rizoticllm -N ""
# 2. Add github_deploy_rizoticllm.pub as Deploy Key on github.com/riazhasan101/llmProxy
# 3. bash /path/to/bootstrap-once.sh  OR clone + init-env + deploy
#
# Public URL after deploy: http://138.252.124.70:8082
# (Jikir :8080, Quorum :8081, RizoticLLM :8082)
