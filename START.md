# RizoticLLM - Quick Start Guide

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/)
- Git

---

## Windows Setup (CMD / PowerShell)

### Step 1: Clone the repository
```cmd
git clone https://github.com/riazhasan101/RizoticLLM.git
cd RizoticLLM
```

### Step 2: Create the `.env` file

**Option A — Using PowerShell (Recommended):**
Open **PowerShell** (right-click Start → Windows PowerShell / Terminal), navigate to the folder, then run:
```powershell
$key = [System.Guid]::NewGuid().ToString('N') + [System.Guid]::NewGuid().ToString('N')
Set-Content -Path .env -Value "ENCRYPTION_KEY=$key`nPORT=3005"
```

**Option B — Using CMD (Command Prompt):**
```cmd
echo ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef > .env
echo PORT=3005 >> .env
```

### Step 3: Start with Docker
```cmd
docker compose up -d --build
```

### Step 4: Open in browser
```
http://localhost:3005
```

---

## Linux / macOS Setup (Bash)

### Step 1: Clone the repository
```bash
git clone https://github.com/riazhasan101/RizoticLLM.git
cd RizoticLLM
```

### Step 2: Create the `.env` file
```bash
ENCRYPTION_KEY="$(openssl rand -hex 32)"
printf "ENCRYPTION_KEY=%s\nPORT=3005\n" "$ENCRYPTION_KEY" > .env
```

### Step 3: Start with Docker
```bash
docker compose up -d --build
```

### Step 4: Open in browser
```
http://localhost:3005
```

---

## Running Without Docker (for development)

### Prerequisites
- Node.js >= 20
- npm

### Setup
```bash
# Clone and install
git clone https://github.com/riazhasan101/RizoticLLM.git
cd RizoticLLM
npm install

# Create .env file (see steps above for your OS)
# Then start the development server
npm run dev
```

The dashboard will be available at `http://localhost:5173` and the API at `http://localhost:3005`.

---

## Adding Provider Keys

1. Open the dashboard at `http://localhost:3005`
2. Go to the **Keys** page
3. Add your provider API keys (Google Gemini, OpenRouter, Groq, etc.)
4. The system will generate a unified `rizoticllm-...` API key
5. Use this unified key with any OpenAI-compatible client

## Example API Call

```bash
curl http://localhost:3005/v1/chat/completions \
  -H "Authorization: Bearer rizoticllm-your-unified-key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "auto",
    "messages": [{"role": "user", "content": "Hello!"}]
  }'
```

## Docker Compose Reference

| Variable | Required | Default | Description |
|---|---|---|---|
| `ENCRYPTION_KEY` | Yes | None | 64-character hex key used to encrypt provider API keys at rest |
| `PORT` | No | `3005` | Host port for the web dashboard and API |
| `HOST_BIND` | No | `127.0.0.1` | Bind address (set to `0.0.0.0` to access from LAN) |

### Useful commands
```bash
# View logs
docker compose logs -f rizoticllm

# Stop the app
docker compose down

# Update after pulling latest changes
docker compose pull
docker compose up -d