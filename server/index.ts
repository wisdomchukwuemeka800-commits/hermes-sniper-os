import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { HermesEngine } from '../src/engine/hermesCore.js';
import { getScenarioInfos, runBacktest, sweepBacktest, type BacktestInput } from '../src/engine/backtester.js';
import { fetchPreTrendingCandidates } from '../engines/engineB_dexscreener.js';
import { runBundleAndHolderCheck } from '../engines/engineC_bundleCheck.js';
import type { EngineState } from '../shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// The API is keyless (no cookies), so a permissive CORS policy is safe.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

// Throttle state broadcasts so a fast burst of events becomes one WS frame.
let pendingState: EngineState | null = null;
let broadcastTimer: NodeJS.Timeout | null = null;
let lastBroadcastAt = 0;

function broadcastState(state: EngineState): void {
  pendingState = state;
  if (broadcastTimer) return;
  const wait = Math.max(0, 300 - (Date.now() - lastBroadcastAt));
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    if (!pendingState) return;
    const payload = JSON.stringify({ type: 'state', data: pendingState });
    pendingState = null;
    lastBroadcastAt = Date.now();
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) client.send(payload);
    }
  }, wait);
}

const engine = new HermesEngine({ onUpdate: broadcastState });

wss.on('connection', (ws) => {
  (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
  ws.on('pong', () => {
    (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
  });
  ws.on('error', () => {
    /* client disconnected abruptly — ignore */
  });
  ws.send(JSON.stringify({ type: 'state', data: engine.getSnapshot() }));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    const client = ws as WebSocket & { isAlive?: boolean };
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    try {
      client.ping();
    } catch {
      /* ignore */
    }
  }
}, 25_000);
heartbeat.unref?.();

// ── REST API ────────────────────────────────────────────────────────
// Lightweight liveness probe for container hosts (Northflank, Render, ...).
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.get('/api/health', (_req, res) => {
  const state = engine.getSnapshot();
  res.json({
    ok: true,
    service: 'hermes-sniper-os',
    time: Date.now(),
    engine: { running: state.engine.running, paperMode: state.engine.paperMode, aiProvider: state.engine.aiProvider },
    openPositions: state.positions.length,
  });
});

app.get('/api/state', (_req, res) => {
  res.json(engine.getSnapshot());
});

app.post('/api/engine/start', (_req, res) => {
  res.json({ ok: true, state: engine.start() });
});

app.post('/api/engine/stop', (_req, res) => {
  res.json({ ok: true, state: engine.stop() });
});

const handleConfig = (req: express.Request, res: express.Response): void => {
  try {
    const state = engine.updateConfig(req.body);
    res.json({ ok: true, state });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid config' });
  }
};
app.patch('/api/config', handleConfig);

app.post('/api/keys', (req, res) => {
  try {
    const state = engine.setSecrets(req.body);
    res.json({ ok: true, state });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid keys payload' });
  }
});

app.post('/api/alerts/test', async (_req, res) => {
  try {
    const result = await engine.sendTestAlert();
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Test alert failed' });
  }
});

const handleIngest = async (req: express.Request, res: express.Response): Promise<void> => {
  try {
    const result = await engine.ingestExternal(req.body);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Ingest failed' });
  }
};
app.post('/api/narratives/ingest', handleIngest);
app.post('/api/webhook/telegram', handleIngest);
app.post('/api/webhook/social', handleIngest);

// X (Twitter) ingestion bridge for the Python sidecar: JSON array of scraped tweets.
app.post('/api/x/ingest', async (req, res) => {
  try {
    const result = await engine.ingestTweets(req.body);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'X ingest failed' });
  }
});

app.post('/api/positions/:id/close', (req, res) => {
  const result = engine.closePositionById(req.params.id);
  if (!result.ok) {
    res.status(404).json(result);
    return;
  }
  res.json(result);
});

// ── Backtest Lab ────────────────────────────────────────────────────
app.get('/api/backtest/scenarios', (_req, res) => {
  res.json({ ok: true, scenarios: getScenarioInfos() });
});

app.post('/api/backtest/run', (req, res) => {
  try {
    const report = runBacktest((req.body ?? {}) as BacktestInput);
    res.json({ ok: true, report });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Backtest failed' });
  }
});

app.post('/api/backtest/sweep', (req, res) => {
  try {
    const sweep = sweepBacktest((req.body ?? {}) as BacktestInput);
    res.json({ ok: true, sweep });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Parameter sweep failed' });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ ok: false, error: 'Unknown API route' });
});

// ── Static frontend (production build) ──────────────────────────────
const distCandidates = [
  path.resolve(process.cwd(), 'dist'),
  path.resolve(__dirname, '../../dist'),
  path.resolve(__dirname, '../dist'),
];
const distDir = distCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

if (distDir) {
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
      next();
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .type('text/plain')
      .send('HERMES SNIPER OS API is running. Start the Vite dev server on port 3000 for the dashboard, or run `npm run build` first.');
  });
}

// JSON error handler (e.g. malformed JSON bodies).
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : 'Server error';
  res.status(400).json({ ok: false, error: message });
});

// ── Engines B & C: Live Pre-Trending + Bundle Audit Loop ──────────
let isScanning = false;

async function scanLiveMarket(): Promise<void> {
  if (isScanning) return;
  isScanning = true;

  try {
    const candidates = await fetchPreTrendingCandidates();
    for (const token of candidates) {
      if (token.liquidityUsd < 5000 || token.buysM5 < 5) continue;

      const audit = await runBundleAndHolderCheck(token.ca);
      if (audit.riskLevel === 'HIGH') {
        console.log(`[Engine C SKIP] ${token.symbol} (${token.ca}) — ${audit.flags?.join(', ') || 'HIGH risk'}`);
        continue;
      }

      console.log(
        `[Engine B/C HIT] $${token.symbol} | MC: $${Number(token.marketCap || 0).toLocaleString()} | Liq: $${Number(token.liquidityUsd || 0).toLocaleString()} | BuyRatio: ${token.buyRatio}x | Risk: ${audit.riskLevel}`
      );

      // Feed into HermesEngine if it's currently running; ignore if payload shape differs.
      const state = engine.getSnapshot();
      if (state.engine.running) {
        try {
          await engine.ingestExternal({
            source: `engineB_${token.source}`,
            symbol: token.symbol,
            name: token.name,
            address: token.ca,
            marketCap: token.marketCap,
            liquidityUsd: token.liquidityUsd,
            volumeM5: token.volumeM5,
            buyRatio: token.buyRatio,
            audit,
            url: token.pairUrl,
          });
        } catch {
          /* keep scanner alive even if ingest schema expects another shape */
        }
      }
    }
  } catch (err) {
    console.error('[LiveScanner] cycle failed:', err instanceof Error ? err.message : err);
  } finally {
    isScanning = false;
  }
}

const liveScanTimer =
  process.env.DISABLE_LIVE_SCANNER === 'true'
    ? null
    : setInterval(() => {
        void scanLiveMarket();
      }, 20_000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[hermes] API + WS listening on http://0.0.0.0:${PORT} (ws path: /ws)`);
  console.log(`[hermes] Static dashboard: ${distDir ?? 'not built yet (use Vite dev server on :3000)'}`);
  if (liveScanTimer) {
    void scanLiveMarket();
  }
});

function shutdown(): void {
  if (liveScanTimer) clearInterval(liveScanTimer);
  engine.shutdown();
  clearInterval(heartbeat);
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
