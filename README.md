# HERMES SNIPER OS

Solana / multi-chain memecoin research dashboard with narrative extraction, wallet-graph intelligence and a paper-trading sniper engine.

- **Frontend:** React + Tailwind + Vite (dark terminal theme, mobile friendly)
- **Backend:** Node.js + Express + WebSocket (`/ws`), TypeScript
- **AI:** any OpenAI-compatible chat API (OpenRouter by default); deterministic local fallback when no key is set
- **Alerts:** Telegram bot (simulated locally when not configured)

> Live trading is locked in this build: there is no server-side signer adapter, so entries are blocked in Live mode. Paper mode is the working path. Wallet-graph data is simulated. This is a research tool, not financial advice.

## Quick start

```bash
npm install
cp .env.example .env   # fill in only the keys you have
npm run dev            # Vite on :3000 + API/WS on :8787
```

Open http://localhost:3000. Everything works with blank keys: the engine uses simulated market data and the local heuristic extractor.

Production build:

```bash
npm run build
npm start              # serves dist/ + API on PORT (default 3000)
```

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `AI_BASE_URL` | `https://openrouter.ai/api/v1` | OpenAI-compatible API base URL |
| `AI_API_KEY` | _(empty)_ | API key for the AI provider; blank = local fallback |
| `AI_MODEL` | `openrouter/auto` | Chat model name. OpenRouter picks a current model; set any current `:free` model from https://openrouter.ai/models?max_price=0 to pin one |
| `SOLANA_RPC_URL` | `https://solana-rpc.publicnode.com` | Preferred RPC endpoint (shown in route logs as hostname only) |
| `RPC_ENDPOINTS` | `https://solana-rpc.publicnode.com,https://api.mainnet-beta.solana.com,wss://solana-rpc.publicnode.com` | Comma-separated rotation pool (HTTP or WS). The free keyless defaults are always kept as fallbacks |
| `TELEGRAM_BOT_TOKEN` | _(empty)_ | Telegram bot token |
| `TELEGRAM_CHAT_ID` | _(empty)_ | Telegram chat id |
| `PORT` | `3000` (production); `8787` in local dev | Server port for the dashboard + API + WebSocket |
| `AUTO_START` | `true` | Arm the engine in paper mode on boot |
| `PAPER_BALANCE_USD` | `10000` | Starting paper balance |
| `LIVE_DATA_ENABLED` | `false` | Use the free DexScreener API for narrative tickers |
| `SOCIAL_FEEDS` | _(empty)_ | Comma-separated RSS / Atom feeds |
| `X_AUTH_TOKEN` | _(empty)_ | `auth_token` cookie of a burner X account (sidecar only) |
| `X_KEYWORDS` | `$SOL,pump.fun,CTO,#Solana,memecoin` | X search queries for the sidecar |
| `X_TWEETS_PER_KEYWORD` | `10` | Tweets pulled per query per poll (1-50) |
| `X_POLL_SECONDS` | `30` | Sidecar poll interval in seconds (minimum 5) |
| `X_INGEST_URL` | `http://localhost:3000/api/x/ingest` | Where the sidecar POSTs tweets |

Keys can also be entered in the Sniper Console. Session keys stay in server memory only and are never written to disk or sent back to the browser. Never put wallet private keys or seed phrases in this app.

## AI provider

The narrative extractor calls any OpenAI-compatible `/chat/completions` endpoint. Set the three `AI_*` variables to switch provider:

| Provider | `AI_BASE_URL` | Example `AI_MODEL` |
| --- | --- | --- |
| OpenRouter (default) | `https://openrouter.ai/api/v1` | `openrouter/auto` (or any current `:free` model) |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
| Cerebras | `https://api.cerebras.ai/v1` | `llama-3.3-70b` |
| Gemini (OpenAI-compatible) | `https://generativelanguage.googleapis.com/v1beta/openai/` | `gemini-2.0-flash` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |

When `AI_API_KEY` is empty, or the API call fails, the extractor falls back to the deterministic local parser (tickers, keywords, category, sentiment). The response `model` field shows `heuristic-fallback` for local analysis.

> Free OpenRouter models change over time, so the default is `openrouter/auto`, not a fixed `:free` model. To use a free model, copy a current `:free` id from https://openrouter.ai/models?max_price=0 into `AI_MODEL`.

## X (Twitter) ingestion bridge

### Backend endpoint

`POST /api/x/ingest` accepts a JSON array of scraped tweets:

```json
[
  {
    "id": "1860000000000000000",
    "author": "some_trader",
    "text": "$SOL AI agents are heating up, pump.fun launches moving fast",
    "timestamp": "2026-12-23T10:00:00Z",
    "url": "https://x.com/some_trader/status/1860000000000000000"
  }
]
```

The backend validates each item, drops tweets it has already seen, runs the narrative extractor and matcher on new tweets, and returns:

```json
{ "ok": true, "received": 1, "ingested": 1, "duplicates": 0, "invalid": 0, "results": [{ "id": "...", "matchedSymbols": [], "spawnedSymbol": null }] }
```

Limits: 100 tweets per request. A non-array body returns HTTP 400.

### Python sidecar

`sidecar/x_scraper.py` uses [scweet](https://github.com/Altimis/Scweet) (`Scweet>=5.9.0`) to search X and POST new tweets to the backend every 30 seconds. `sidecar/requirements.txt` pins `Scweet>=5.9.0` and `requests`.

```bash
cd sidecar
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
# set X_AUTH_TOKEN (and optionally X_KEYWORDS) in the repo-root .env
python x_scraper.py
```

How to get `X_AUTH_TOKEN`:

1. Create a dedicated burner X account. Do not use your main account.
2. Log in to x.com, open browser developer tools, then Application → Cookies → `https://x.com`.
3. Copy the value of the `auth_token` cookie into `.env` as `X_AUTH_TOKEN=...`.

Notes:

- The sidecar reads the repo-root `.env` automatically (python-dotenv). `X_AUTH_TOKEN` is cleaned (quotes/spaces removed, placeholders rejected) and passed only to Scweet. It is never logged or sent to the backend. Keep `.env` private with `chmod 600 .env`; the sidecar warns if other users can read it.
- Seen tweet ids are stored in `sidecar/.seen_tweets.json` and capped at 5000, so restarts do not resend old tweets.
- If the backend is unreachable, the sidecar keeps the tweets unseen and retries next cycle.
- In dev, `http://localhost:3000/api/x/ingest` works because Vite proxies `/api` to port 8787. If you run `npm start` directly, set `X_INGEST_URL=http://localhost:8787/api/x/ingest`.
- Scraping X can violate X's terms and the burner account may be rate-limited or suspended. Use at your own risk.

## Solana RPC failover (no Helius needed)

The engine ships with free, keyless Solana RPCs and rotates them by default:

- `https://solana-rpc.publicnode.com` (PublicNode HTTP)
- `https://api.mainnet-beta.solana.com` (Solana Foundation)
- `wss://solana-rpc.publicnode.com` (PublicNode WebSocket)

Your own `RPC_ENDPOINTS` (or `SOLANA_RPC_URL`) are placed first; the free endpoints stay as automatic fallbacks. Every 60 seconds the RPC pool probes each endpoint with `getSlot` (4s timeout). An endpoint that answers HTTP 429, another HTTP error, an RPC error or a timeout is cooled down for 30 seconds and skipped. The next route uses the next healthy endpoint and logs the failover.

## Telegram alerts, dedupe and paper-trade tracker

- **Inline buttons on every token alert:** DexScreener, Solscan Dev (dev wallet page when known), BullX, Photon and Ignore (callback button).
- **15-minute dedupe cache:** each alert kind is cached per token CA (`snipe:<mint>`, `exit:<mint>`). The same token never gets the same alert twice inside 15 minutes; suppressed alerts are logged as `Duplicate ... suppressed`.
- **Paper-trade performance tracker:** each alerted token is logged with its entry price and entry market cap. The engine checks the latest price / market cap at **+15m** and **+1h**. Tracker data is exposed in `/api/state` under `tracker`.
- **`/stats` command:** send `/stats` to your bot in the configured chat. The bot polls with `getUpdates` and replies with total alerts, win rate (checked +15m/+1h samples) and the top mover.

## Backtest Lab

Open the **Backtest Lab** tab in the dashboard to replay historical Solana memecoin launches against the same rules as the paper sniper.

- **Built-in scenarios:** `10x Viral Narrative Runner`, `Slow Rug / Liquidity Drain`, `Dev Bundle Dump`, `CTO Retracement Bounce`.
- **Import OHLCV JSON:** paste or upload a `.json` file of candles:

```json
[
  { "address": "So111...", "timestamp": 1767225600, "open": 0.0002, "high": 0.00024, "low": 0.00019, "close": 0.00023, "volume": 42000 }
]
```

  `timestamp` can be seconds or milliseconds. Rows may be a flat array (single or multiple tokens, grouped by `address`) or `{ "address": "...", "candles": [...] }` items. Optional risk fields per row: `symbol`, `name`, `narrativeMatch`, `devTrust`, `insiderRisk`, `top10HoldersPct`, `lpStatus` (`burned`/`locked`/`unburned`), `mintAuthorityRevoked`, `freezeAuthorityRevoked`, `liquidityUsd`. Missing risk fields are derived deterministically from the token address.
- **Same rules as the paper engine:** mint/freeze revoked, top-10 holders, LP burned, insider risk, narrative threshold, min liquidity. Take-profit tiers are `takeProfitX` (sell half), `takeProfitX + 1` and `takeProfitX + 3` (default 2x / 3x / 5x), with the hard stop loss and trailing stop from the live config.
- **Friction:** slippage % on entry and exit, priority fee (USD) per trade, and entry latency (seconds) between signal and fill.
- **Report:** total trades, win rate, total ROI, max drawdown, profit factor, rugs avoided, equity curve, and a trade-by-trade log (bought / skipped / take profit / exit with reasons).
- **Auto-Learn (parameter sweep):** tests 81 combinations of narrative threshold, stop loss, take profit and trailing stop, then recommends the best win rate. **Apply best settings to live paper engine** sends those four values to `PATCH /api/config`.

Backtest results use historical candles and simulated fills. They do not predict future prices.

## Deployment

`render.yaml` (Render Blueprint) and `railway.json` (Railway) deploy the app as one Node web service. See [DEPLOY.md](DEPLOY.md) for step-by-step `.env` setup and both deploy paths.

### Northflank (Docker)

The repo ships a production `Dockerfile` (Node 20 Alpine, frontend + backend in one image) and a `.dockerignore` that keeps `node_modules`, `.git` and `.env` out of the image. The server listens on `process.env.PORT || 3000` and `0.0.0.0`, and `GET /health` returns `200` with `{"status":"ok"}`.

1. Push the repo to GitHub (or connect it in Northflank).
2. Create a **Combined Service** (or a Build Service + Deployment Service) from the repo.
3. Build type: **Dockerfile**, path `Dockerfile`.
4. Port: **3000**, protocol **HTTP**. Set the health check path to `/health`.
5. Add the environment variables from the table below (secrets as secret variables), then deploy.
6. Open `https://<your-domain>/health` and confirm `{"status":"ok"}`; then open the dashboard.

Environment variables for the Northflank web service:

| Variable | Required | Value / notes |
| --- | --- | --- |
| `PORT` | No | `3000`. Northflank routes to this port; the image already defaults to `3000` |
| `NODE_ENV` | No | `production` (already set in the image) |
| `AI_BASE_URL` | No | `https://openrouter.ai/api/v1` |
| `AI_API_KEY` | Recommended | OpenRouter key from https://openrouter.ai/keys. Blank = local heuristic fallback |
| `AI_MODEL` | No | `openrouter/auto` (or any current `:free` model id) |
| `SOLANA_RPC_URL` | No | `https://solana-rpc.publicnode.com` |
| `RPC_ENDPOINTS` | No | `https://solana-rpc.publicnode.com,https://api.mainnet-beta.solana.com,wss://solana-rpc.publicnode.com` |
| `TELEGRAM_BOT_TOKEN` | Optional | Telegram bot token (secret) |
| `TELEGRAM_CHAT_ID` | Optional | Telegram chat id (secret) |
| `AUTO_START` | No | `true` to arm the engine in paper mode on boot |
| `PAPER_BALANCE_USD` | No | `10000` |
| `LIVE_DATA_ENABLED` | No | `false`; `true` enables the free DexScreener ticker lookup |
| `SOCIAL_FEEDS` | No | Comma-separated RSS / Atom feed URLs |

Do not set `X_AUTH_TOKEN` on the web service. Put it on the sidecar service only.

#### Optional X scraper sidecar service

`sidecar/Dockerfile` runs the Python `Scweet` scraper as its own always-on Northflank service.

1. Create a second **Worker** (or Combined) service in the same Northflank project.
2. Build type: **Dockerfile**, path `sidecar/Dockerfile` with build context `sidecar`.
3. Command/entrypoint: default (`python -u x_scraper.py`). No port or HTTP health check is needed.
4. Set these variables:

| Variable | Required | Value / notes |
| --- | --- | --- |
| `X_AUTH_TOKEN` | Yes | `auth_token` cookie of a burner X account (secret) |
| `X_INGEST_URL` | Yes | `https://<your-web-service-domain>/api/x/ingest` |
| `X_KEYWORDS` | No | `$SOL,pump.fun,CTO,#Solana,memecoin` |
| `X_TWEETS_PER_KEYWORD` | No | `10` (1-50) |
| `X_POLL_SECONDS` | No | `30` (minimum 5) |
| `X_STATE_FILE` | No | `/app/.seen_tweets.json` (already set in the image) |

Use a persistent volume at `/app` only if you want the seen-tweet list to survive redeploys. Without it, the sidecar starts with an empty seen list.

Local Docker check:

```bash
docker build -t hermes-sniper-os .
docker run --rm -p 3000:3000 --env-file .env hermes-sniper-os
docker build -t hermes-x-sidecar sidecar/
```

## API endpoints

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | Lightweight liveness probe: `200` + `{"status":"ok"}` |
| GET | `/api/health` | Service and engine status |
| GET | `/api/state` | Full engine snapshot |
| POST | `/api/engine/start` / `/api/engine/stop` | Arm / disarm the sniper engine |
| PATCH | `/api/config` | Update settings (validated + clamped) |
| POST | `/api/keys` | Store AI / Telegram keys in server memory |
| POST | `/api/alerts/test` | Send a test Telegram alert |
| POST | `/api/narratives/ingest` | Analyse one headline or post |
| POST | `/api/webhook/telegram` / `/api/webhook/social` | Webhook intake (Telegram updates or custom JSON) |
| POST | `/api/x/ingest` | Scraped X tweet array intake |
| POST | `/api/positions/:id/close` | Close one open paper position |
| GET | `/api/backtest/scenarios` | Built-in Backtest Lab scenarios |
| POST | `/api/backtest/run` | Run a backtest (scenario or OHLCV dataset + params) |
| POST | `/api/backtest/sweep` | Auto-Learn parameter sweep |
| WS | `/ws` | Real-time state snapshots |

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | API + Vite dev server together |
| `npm run dev:server` | API + WebSocket only (`tsx watch`) |
| `npm run dev:web` | Vite only |
| `npm run build` | Build frontend (`dist/`) and server (`dist-server/`) |
| `npm start` | Run the production server |
| `npm run typecheck` | Type-check frontend and server |

## Limits

- Live trading is locked. Setting Live mode only logs blocked entries.
- Wallet-graph intelligence (dev history, funding origins, sniper clusters) is generated by the built-in simulation and labelled `SIMULATED INTEL`.
- Telegram alerts are recorded locally with delivery `simulated` until a bot token and chat id are set. The `/stats` poller and Ignore callback answer need real Telegram network access.
- The paper-trade tracker works on in-memory data. Simulated tokens stop updating after they expire, so the +1h check uses the last known price for them.
- Backtest datasets need at least two candles per token. Imported tokens without risk metadata get deterministic pseudo-metadata from their address.
- The X sidecar needs real X cookies and network access; it was not run against live X in development.
