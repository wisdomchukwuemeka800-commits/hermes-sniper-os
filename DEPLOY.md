# Deploying HERMES SNIPER OS

This app is one Node service. It serves the built dashboard (`dist/`) and the API + WebSocket (`/api`, `/ws`) on the same port. The host sets `PORT`; the app reads it.

## 1. Set up `.env`

Do this first for local runs. The host needs the same values in its dashboard.

1. Copy the template: `cp .env.example .env`
2. Keep the file private: `chmod 600 .env` (never commit `.env`; it is in `.gitignore`).
3. Fill in only what you need:

| Step | Variable | What to do |
| --- | --- | --- |
| 1 | `SOLANA_RPC_URL`, `RPC_ENDPOINTS` | Leave the defaults. They use free keyless RPCs (PublicNode HTTP/WS + `api.mainnet-beta.solana.com`) with automatic failover on HTTP 429 or timeout. No Helius key is needed. |
| 2 | `AI_API_KEY` | OpenRouter key from https://openrouter.ai/keys. Leave `AI_BASE_URL` and `AI_MODEL=openrouter/auto` as they are, or pick a current `:free` model from https://openrouter.ai/models?max_price=0. |
| 3 | `TELEGRAM_BOT_TOKEN` | Create a bot with @BotFather and copy the token. |
| 4 | `TELEGRAM_CHAT_ID` | Send a message to your bot, open `https://api.telegram.org/bot<TOKEN>/getUpdates`, and copy `chat.id`. |
| 5 | `PAPER_BALANCE_USD` | Optional. Starting paper balance (default `10000`). |
| 6 | `LIVE_DATA_ENABLED` | Optional. `true` turns on the free DexScreener lookup for narrative tickers. |
| 7 | `X_AUTH_TOKEN` | Optional. `auth_token` cookie of a burner X account for the Python sidecar. Keep it in `.env` only. |

Secrets (`AI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `X_AUTH_TOKEN`) belong in the host's environment settings, never in the repo.

## 2. Deploy on Render

### Blueprint (uses `render.yaml`)

1. Push the repo to GitHub.
2. In Render: **New → Blueprint**, pick the repo.
3. Render reads `render.yaml`: build `npm ci && npm run build`, start `npm start`, health check `/api/health`.
4. Add the secret values (`AI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, and optionally `X_AUTH_TOKEN`) in the service's **Environment** tab.
5. Deploy. The dashboard is at `https://<service-name>.onrender.com`.

### Manual web service

1. **New → Web Service**, pick the repo.
2. Runtime: Node 20. Build command: `npm ci && npm run build`. Start command: `npm start`.
3. Health check path: `/api/health`.
4. Add the environment variables from step 1. Render sets `PORT` for you.

## 3. Deploy on Railway

1. Push the repo to GitHub.
2. In Railway: **New Project → Deploy from GitHub repo**, pick the repo.
3. Railway reads `railway.json`: build `npm ci && npm run build`, start `npm start`, health check `/api/health`.
4. Open **Variables** and add the values from step 1 (Railway sets `PORT`).
5. In **Settings → Networking**, click **Generate Domain**.
6. If you run the X sidecar, set `X_INGEST_URL=https://<your-railway-domain>/api/x/ingest` locally.

## 4. X sidecar (optional)

The sidecar is a separate Python process. Do not run it inside the web service.

```bash
cd sidecar
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt     # Scweet>=5.9.0, requests
# set X_AUTH_TOKEN in the repo-root .env, and X_INGEST_URL to your deployed server URL
python x_scraper.py
```

## Notes

- Live trading stays locked. Paper mode is the working path.
- Render/Railway support WebSocket upgrades; keep the default HTTP proxy settings so `/ws` stays open.
- The free Render plan sleeps after inactivity; data in memory (state, tracker, alerts) resets when the service restarts (the X sidecar keeps its own seen-tweet file).
- Check the deployment: open `/api/health`, then load the dashboard and confirm it shows `Live socket`.
