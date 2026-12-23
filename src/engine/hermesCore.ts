import { setTimeout as sleep } from 'node:timers/promises';
import type {
  AlertRecord,
  DevGraph,
  EngineConfig,
  EngineState,
  IngestResult,
  KeysPatch,
  LogEntry,
  LogLevel,
  Narrative,
  Position,
  PublicConfig,
  RiskGate,
  SourceKind,
  StrategyId,
  TokenCandidate,
  Trade,
  TrackerEntry,
  TrackerStats,
  TweetIngestResult,
} from '../../shared/types.js';
import { STRATEGY_LABELS } from '../../shared/types.js';
import { clamp, createRng, randomAddress, round, type Rng } from './rng.js';
import {
  LIVE_BLOCKED_REASON,
  applyConfigPatch,
  defaultConfig,
  envString,
  loadEnvSecrets,
  maskSecret,
  paperBalanceFromEnv,
  sanitizeUrlHost,
  secretSource,
  socialFeedsFromEnv,
  type RuntimeSecrets,
} from './config.js';
import { deterministicAnalyze, type NarrativeAnalysis } from './aiBrain.js';
import { generateWalletIntel, buildDevGraph, type WalletIntel } from './walletGraph.js';
import {
  analyzeNarrative,
  fetchRssFeed,
  loadAIProviderFromEnv,
  normalizeTweet,
  normalizeWebhookPayload,
  scoreNarrativeMatch,
  searchDexScreener,
  type AIProviderConfig,
  type DexTokenMatch,
  type NormalizedTweet,
} from './socialExtractor.js';
import {
  formatExitAlert,
  formatPrice,
  formatSnipeAlert,
  formatUsd,
  insiderBadge,
  alertKeyboard,
  sendTelegramMessage,
  type TelegramSendResult,
} from './telegramAlerts.js';
import { TelegramCommandPoller } from './telegramBot.js';
import { RpcPool } from './rpcPool.js';

// ── Tunables ────────────────────────────────────────────────────────
const MAX_ACTIVE_TOKENS = 22;
const MAX_TOKENS = 28;
const MAX_NARRATIVES = 24;
const MAX_GRAPHS = 18;
const MAX_TRADES = 60;
const MAX_LOGS = 160;
const MAX_ALERTS = 30;
const TOKEN_TTL_SECONDS = 900;
const EXIT_FEE_RATE = 0.01; // 1% round-trip (DEX fee + priority)
const SEED_COUNT = 7;
const FEED_POLL_INTERVAL_MS = 30_000;
const TICK_MS = 1500;
const ALERT_DEDUPE_MS = 15 * 60_000; // 15-minute per-CA dedupe cache
const RPC_PROBE_INTERVAL_MS = 60_000;
const TG_POLL_INTERVAL_MS = 4_000;
const TRACKER_CHECK_15M_MS = 15 * 60_000;
const TRACKER_CHECK_1H_MS = 60 * 60_000;
const MAX_TRACKER_ENTRIES = 200;

interface StorySeed {
  ticker: string;
  name: string;
  narrative: string;
  sector: string;
}

const STORY_SEEDS: StorySeed[] = [
  { ticker: 'FROGAI', name: 'Frog Agent', narrative: 'AI Agents', sector: 'AI' },
  { ticker: 'TRUMPE', name: 'Trump Energy', narrative: 'Political Memes', sector: 'PolitiFi' },
  { ticker: 'DOGWIF', name: 'Dogwif Shades', narrative: 'Dog Meta', sector: 'Meme' },
  { ticker: 'BONKAI', name: 'Bonk Agent', narrative: 'AI Agents', sector: 'AI' },
  { ticker: 'PEPECTO', name: 'Pepe CTO', narrative: 'CTO Revival', sector: 'Meme' },
  { ticker: 'MOGX', name: 'Mog Exchange', narrative: 'Exchange Listing', sector: 'Meme' },
  { ticker: 'SOLCAT', name: 'Solana Cat', narrative: 'Cat Season', sector: 'Meme' },
  { ticker: 'NEURO', name: 'Neuro Solana', narrative: 'DePIN + AI', sector: 'DePIN' },
  { ticker: 'ELONM', name: 'Elon Mars', narrative: 'Elon Meta', sector: 'Meme' },
  { ticker: 'GNOMIE', name: 'Gnome Insider', narrative: 'Streamer Drama', sector: 'Meme' },
  { ticker: 'ANONX', name: 'Anon X', narrative: 'Privacy Meta', sector: 'DeFi' },
  { ticker: 'CHADCTO', name: 'Chad CTO', narrative: 'CTO Revival', sector: 'Meme' },
  { ticker: 'WIFHAT', name: 'Wif Hat', narrative: 'Dog Meta', sector: 'Meme' },
  { ticker: 'HERMES', name: 'Hermes Speed', narrative: 'Solana Speed', sector: 'Infra' },
  { ticker: 'GIGACHAD', name: 'Giga Chad', narrative: 'CTO Revival', sector: 'Meme' },
  { ticker: 'KEKSOL', name: 'Kek Solana', narrative: 'Frog Season', sector: 'Meme' },
  { ticker: 'PENGUAI', name: 'Pengu Agent', narrative: 'AI Agents', sector: 'AI' },
  { ticker: 'BANX', name: 'Banana Index', narrative: 'Cat Season', sector: 'Meme' },
];

const HANDLES = ['0xSniperette', 'SolanaPulse', 'DegenArchivist', 'CieloOnChain', 'MertOasis', 'ApeScientist', 'RektRadar', 'WifHatGuy', 'ChainScout'];
const CHANNELS = ['SolAlphaCalls', 'PumpFunIntel', 'CabalWatch', 'HermesFeed', 'SolSniperAlerts', 'DegenTavern'];
const WHALES = ['Wintermute-linked', 'Jump-linked', 'Celsius-echo', 'DWF-linked', 'Unknown Whale #4412', 'KOL Cluster'];

interface StoryCtx {
  sym: string;
  name: string;
  narrative: string;
  sector: string;
  pct: number;
  n: number;
  handle: string;
  channel: string;
  whale: string;
}

interface RawStory {
  headline: string;
  source: SourceKind;
  sourceName: string;
  url?: string;
}

const SPAWN_TEMPLATES: Array<(c: StoryCtx) => RawStory> = [
  (c) => ({
    headline: `@${c.handle}: "$${c.sym} is the cleanest ${c.narrative} launch today. Dev wallet is 2 hops from a CEX, no bundle. Ape small, size up after 100k."`,
    source: 'x',
    sourceName: `X / @${c.handle}`,
    url: `https://x.com/${c.handle}`,
  }),
  (c) => ({
    headline: `BREAKING: ${c.sector} tokens surge as ${c.narrative} narrative returns — $${c.sym} leads early movers, +${c.pct}% in 15 minutes`,
    source: 'news',
    sourceName: 'CoinDesk RSS',
    url: 'https://www.coindesk.com/',
  }),
  (c) => ({
    headline: `ALPHA CALL | $${c.sym} (${c.name}) — fresh launch on pump.fun, narrative: ${c.narrative}. Insider wallets already buying in block 2. Degen size only.`,
    source: 'telegram',
    sourceName: `TG / @${c.channel}`,
    url: `https://t.me/${c.channel}`,
  }),
  (c) => ({
    headline: `Whale alert: ${c.whale} wallet accumulates $${c.sym} (${c.name}) minutes after launch as ${c.narrative} picks up`,
    source: 'news',
    sourceName: 'Whale Alert RSS',
    url: 'https://whale-alert.io/',
  }),
  (c) => ({
    headline: `@${c.handle} just posted about ${c.narrative}. CT is already bidding $${c.sym} with ${c.n} copycats in the first minutes.`,
    source: 'x',
    sourceName: `X / @${c.handle}`,
    url: `https://x.com/${c.handle}`,
  }),
  (c) => ({
    headline: `The Block: ${c.narrative} mania lifts ${c.sector} sector volume ${c.pct}% — $${c.sym} among first movers`,
    source: 'news',
    sourceName: 'The Block RSS',
    url: 'https://www.theblock.co/',
  }),
  (c) => ({
    headline: `CALL | $${c.sym} (${c.name}) — ${c.narrative} rotation confirmed. Dev wallet is CTO-friendly, community taking over. Bullish if LP is burned.`,
    source: 'telegram',
    sourceName: `TG / @${c.channel}`,
    url: `https://t.me/${c.channel}`,
  }),
  (c) => ({
    headline: `CT alpha: "$${c.sym} is the ${c.narrative} play of the hour. Social velocity +${c.pct}%, dev trust green." ${c.n} quote tweets in 5 minutes.`,
    source: 'x',
    sourceName: `X / @${c.handle}`,
    url: `https://x.com/${c.handle}`,
  }),
];

const GENERAL_TEMPLATES: Array<(c: StoryCtx) => RawStory> = [
  (c) => ({
    headline: `The Block: ${c.sector} sector volume climbs ${c.pct}% as traders rotate into ${c.narrative} plays`,
    source: 'news',
    sourceName: 'The Block RSS',
    url: 'https://www.theblock.co/',
  }),
  (c) => ({
    headline: `@${c.handle}: "CT is rotating into ${c.narrative} again. Watch the fresh launches, do not chase the top." ${c.n} likes and climbing.`,
    source: 'x',
    sourceName: `X / @${c.handle}`,
    url: `https://x.com/${c.handle}`,
  }),
  (c) => ({
    headline: `MARKET NOTE | ${c.narrative} bids are back. ${c.sector} names up ${c.pct}%. Waiting for a clean dev wallet to ape.`,
    source: 'telegram',
    sourceName: `TG / @${c.channel}`,
    url: `https://t.me/${c.channel}`,
  }),
  (c) => ({
    headline: `CoinDesk: ${c.sector} tokens heating up as the ${c.narrative} narrative returns; traders watch for clean launches with burned liquidity`,
    source: 'news',
    sourceName: 'CoinDesk RSS',
    url: 'https://www.coindesk.com/',
  }),
];

interface SimState {
  momentum: number;
  volatility: number;
}

interface NarrativeStoreInput {
  headline: string;
  body?: string;
  source: SourceKind;
  sourceName: string;
  url?: string;
}

interface AnalyzeStoreOptions {
  velocity?: number;
  createdAt?: number;
  allowSpawn?: boolean;
  seed?: StorySeed | null;
}

export class HermesEngine {
  private cfg: EngineConfig;
  private rng: Rng;
  private timer: NodeJS.Timeout | null = null;

  private envSecrets: RuntimeSecrets;
  private session: RuntimeSecrets = {};
  private aiEnv: AIProviderConfig;

  private running = false;
  private tickCount = 0;

  private tokens: TokenCandidate[] = [];
  private narratives: Narrative[] = [];
  private devGraphs: DevGraph[] = [];
  private positions: Position[] = [];
  private trades: Trade[] = [];
  private logs: LogEntry[] = [];
  private alerts: AlertRecord[] = [];
  private simState = new Map<string, SimState>();

  private logSeq = 0;
  private idSeq = 0;
  private storyInFlight = false;
  private feedInFlight = false;

  private rpcPool: RpcPool;
  private rpcProbing = false;
  private lastRpcProbe = 0;
  private alertDedupe = new Map<string, number>();
  private tracker: TrackerEntry[] = [];
  private tgPoller = new TelegramCommandPoller();
  private lastTgPoll = 0;

  private realizedPnl = 0;
  private wins = 0;
  private losses = 0;
  private tokensScanned = 0;
  private sniped = 0;
  private skipped = 0;
  private liveBlocked = 0;
  private alertsSent = 0;
  private narrativesSeen = 0;
  private rugPulls = 0;

  private readonly paperBalance: number;
  private readonly feeds: string[];
  private seenFeedKeys = new Set<string>();
  private seenTweetIds = new Set<string>();
  private lastFeedPoll = 0;
  private feedErrorAt = new Map<string, number>();
  private dexCooldownUntil = 0;
  private seenMints = new Set<string>();

  private onUpdate?: (state: EngineState) => void;

  constructor(opts: { onUpdate?: (state: EngineState) => void } = {}) {
    this.onUpdate = opts.onUpdate;
    this.cfg = defaultConfig();
    this.envSecrets = loadEnvSecrets();
    this.aiEnv = loadAIProviderFromEnv();
    this.paperBalance = paperBalanceFromEnv();
    this.feeds = socialFeedsFromEnv();
    this.rng = createRng(Date.now() >>> 0);
    this.rpcPool = new RpcPool(this.cfg.rpcEndpoints);

    this.bootstrap();
    this.lastRpcProbe = Date.now();
    void this.probeRpc();

    if (envString('AUTO_START') !== 'false') this.start();
    else this.emitState();

    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  // ── Secrets resolution ────────────────────────────────────────────
  private aiKey(): string | undefined {
    return this.session.aiApiKey ?? this.envSecrets.aiApiKey;
  }

  private telegramToken(): string | undefined {
    return this.session.telegramBotToken ?? this.envSecrets.telegramBotToken;
  }

  private telegramChatId(): string | undefined {
    return this.session.telegramChatId ?? this.envSecrets.telegramChatId;
  }

  private nextId(prefix: string): string {
    this.idSeq += 1;
    return `${prefix}-${this.idSeq.toString(36)}`;
  }

  private log(level: LogLevel, moduleName: string, message: string): void {
    this.logs.push({ id: ++this.logSeq, ts: Date.now(), level, module: moduleName, message: message.slice(0, 420) });
    if (this.logs.length > MAX_LOGS) this.logs.splice(0, this.logs.length - MAX_LOGS);
  }

  // ── Public control API ────────────────────────────────────────────
  start(): EngineState {
    if (!this.running) {
      this.running = true;
      const cfg = this.cfg;
      if (!cfg.paperMode) this.log('WARN', 'CORE', `LIVE mode requested — ${LIVE_BLOCKED_REASON}`);
      this.log(
        'SNIPE',
        'CORE',
        `SNIPER ARMED · ${cfg.paperMode ? 'PAPER' : 'LIVE (LOCKED)'} · filter ≥${cfg.autoFilterThreshold}% · insider ≤${cfg.maxInsiderRisk} · TP ${cfg.takeProfitX}x · trail ${cfg.trailingStopPct}% · size ${formatUsd(cfg.positionSizeUsd)} · max ${cfg.maxOpenPositions} open · RPC ${cfg.rpcRotation ? `${cfg.rpcEndpoints.length} rotating` : sanitizeUrlHost(cfg.rpcEndpoints[0] ?? '')} · jitter ${cfg.jitterMinMs}-${cfg.jitterMaxMs}ms`,
      );
      const fresh = this.tokens
        .filter((t) => (t.status === 'new' || t.status === 'watching') && t.ageSeconds <= 240)
        .sort((a, b) => b.detectedAt - a.detectedAt)
        .slice(0, 6);
      for (const token of fresh) this.evaluateToken(token);
    }
    this.emitState();
    return this.getSnapshot();
  }

  stop(): EngineState {
    if (this.running) {
      this.running = false;
      this.log('INFO', 'CORE', 'SNIPER DISARMED — scanner keeps scanning and open positions keep trailing');
    }
    this.emitState();
    return this.getSnapshot();
  }

  updateConfig(patch: unknown): EngineState {
    const prev = this.cfg;
    const next = applyConfigPatch(patch, prev);
    const diffs: string[] = [];
    const nextRec = next as unknown as Record<string, unknown>;
    const prevRec = prev as unknown as Record<string, unknown>;
    for (const key of Object.keys(nextRec)) {
      if (JSON.stringify(nextRec[key]) !== JSON.stringify(prevRec[key])) diffs.push(key);
    }
    this.cfg = next;
    if (JSON.stringify(prev.rpcEndpoints) !== JSON.stringify(next.rpcEndpoints)) {
      this.rpcPool.setEndpoints(next.rpcEndpoints);
      this.lastRpcProbe = Date.now();
      void this.probeRpc();
    }
    if (diffs.length) {
      for (const token of this.tokens) {
        if (this.isActive(token)) this.refreshToken(token);
      }
      this.log('INFO', 'CONFIG', `Settings updated: ${diffs.join(', ')}`);
      if (prev.paperMode !== next.paperMode) {
        if (next.paperMode) this.log('INFO', 'CORE', 'Mode → PAPER (dry-run). Entries fill on the simulated book.');
        else this.log('WARN', 'CORE', `Mode → LIVE requested. ${LIVE_BLOCKED_REASON}`);
      }
      if (prev.liveData !== next.liveData) {
        this.log('INFO', 'DEX', next.liveData ? 'DexScreener live enrichment enabled for new narratives' : 'DexScreener live enrichment disabled — simulated feed only');
      }
    }
    this.emitState();
    return this.getSnapshot();
  }

  /** Store API keys in server memory for this process only. Never persisted, never echoed back. */
  setSecrets(patch: KeysPatch | unknown): EngineState {
    if (!patch || typeof patch !== 'object') return this.getSnapshot();
    const p = patch as Record<string, unknown>;
    const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
    let changed = false;

    const aiKey = clean(p.aiApiKey);
    if (aiKey) {
      this.session.aiApiKey = aiKey;
      changed = true;
      this.log(
        'AI',
        'KEYS',
        `AI API key stored in session memory (${maskSecret(aiKey)}) · ${this.aiEnv.model} @ ${sanitizeUrlHost(this.aiEnv.baseUrl)}`,
      );
    }
    const tgToken = clean(p.telegramBotToken);
    if (tgToken) {
      this.session.telegramBotToken = tgToken;
      changed = true;
      this.log('ALERT', 'KEYS', `Telegram bot token stored in session memory (${maskSecret(tgToken)})`);
    }
    const chat = clean(p.telegramChatId);
    if (chat) {
      this.session.telegramChatId = chat;
      changed = true;
      this.log('ALERT', 'KEYS', 'Telegram chat id stored in session memory');
    }
    if (changed) this.emitState();
    return this.getSnapshot();
  }

  async ingestExternal(payload: unknown): Promise<IngestResult> {
    const normalized = normalizeWebhookPayload(payload);
    if (!normalized) {
      return {
        ok: false,
        error: 'No text found in payload. Send { "text": "...", "source": "x | news | telegram | webhook", "sourceName": "..." }.',
      };
    }
    const text = normalized.text.slice(0, 900);
    const result = await this.analyzeAndStore({
      headline: text,
      source: normalized.source,
      sourceName: normalized.sourceName || 'Webhook',
      url: normalized.url,
      velocity: this.rng.int(4, 24),
      allowSpawn: true,
    });
    return {
      ok: true,
      narrative: result.narrative,
      matchedSymbols: result.narrative.matchedSymbols,
      spawnedSymbol: result.spawned?.symbol ?? null,
    };
  }

  /** Ingest scraped X (Twitter) tweets from the sidecar: [{ id, author, text, timestamp, url }]. */
  async ingestTweets(payload: unknown): Promise<TweetIngestResult> {
    if (!Array.isArray(payload)) {
      return {
        ok: false,
        received: 0,
        ingested: 0,
        duplicates: 0,
        invalid: 0,
        results: [],
        error: 'Body must be a JSON array of tweets: [{ id, author, text, timestamp, url }].',
      };
    }
    const batch = payload.slice(0, 100);
    const fresh: NormalizedTweet[] = [];
    let duplicates = 0;
    let invalid = 0;
    for (const raw of batch) {
      const tweet = normalizeTweet(raw);
      if (!tweet) {
        invalid += 1;
        continue;
      }
      if (this.seenTweetIds.has(tweet.id)) {
        duplicates += 1;
        continue;
      }
      this.seenTweetIds.add(tweet.id);
      fresh.push(tweet);
    }
    if (this.seenTweetIds.size > 2000) this.seenTweetIds = new Set([...this.seenTweetIds].slice(-1000));

    const results: TweetIngestResult['results'] = [];
    const queue = [...fresh];
    const worker = async (): Promise<void> => {
      for (let tweet = queue.shift(); tweet; tweet = queue.shift()) {
        const res = await this.analyzeAndStore({
          headline: tweet.text,
          source: 'x',
          sourceName: `X / @${tweet.author}`,
          url: tweet.url,
          createdAt: tweet.createdAt,
          velocity: this.rng.int(4, 24),
          allowSpawn: true,
        });
        results.push({
          id: tweet.id,
          matchedSymbols: res.narrative.matchedSymbols,
          spawnedSymbol: res.spawned?.symbol ?? null,
        });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    return { ok: true, received: batch.length, ingested: results.length, duplicates, invalid, results };
  }

  async sendTestAlert(): Promise<{ ok: boolean } & TelegramSendResult> {
    const token = this.telegramToken();
    const chatId = this.telegramChatId();
    const text = [
      '🛰 HERMES SNIPER OS — TEST ALERT',
      '',
      `Scanner: online`,
      `Sniper engine: ${this.running ? 'ARMED' : 'IDLE'}`,
      `Mode: ${this.cfg.paperMode ? 'PAPER' : 'LIVE (LOCKED)'}`,
      `AI brain: ${this.aiKey() ? `${this.aiEnv.model} @ ${sanitizeUrlHost(this.aiEnv.baseUrl)}` : 'heuristic fallback'}`,
      `AI auto-filter: ≥${this.cfg.autoFilterThreshold}%`,
      `RPC rotation: ${this.cfg.rpcEndpoints.length} endpoint(s)`,
      '',
      'If you can read this, Telegram alerts are wired correctly.',
    ].join('\n');
    const res = await sendTelegramMessage(token, chatId, text);
    const record: AlertRecord = {
      id: this.nextId('al'),
      ts: Date.now(),
      kind: 'test',
      symbol: 'TEST',
      text,
      delivery: res.delivery,
      error: res.error,
    };
    this.alerts.unshift(record);
    if (this.alerts.length > MAX_ALERTS) this.alerts.length = MAX_ALERTS;
    this.alertsSent += 1;
    if (res.delivery === 'sent') this.log('ALERT', 'TELEGRAM', 'Test alert delivered to Telegram');
    else if (res.delivery === 'failed') this.log('WARN', 'TELEGRAM', `Test alert failed: ${res.error ?? 'unknown error'}`);
    else this.log('ALERT', 'TELEGRAM', 'Test alert simulated (Telegram not configured) — card rendered locally');
    this.emitState();
    return { ok: res.delivery !== 'failed', delivery: res.delivery, error: res.error };
  }

  closePositionById(id: string): { ok: boolean; error?: string; state?: EngineState } {
    const pos = this.positions.find((p) => p.id === id);
    if (!pos) return { ok: false, error: 'Open position not found' };
    this.closePosition(pos, 'Manual close', pos.currentPrice);
    this.emitState();
    return { ok: true, state: this.getSnapshot() };
  }

  shutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.running = false;
  }

  getSnapshot(): EngineState {
    const openNotional = this.positions.reduce((s, p) => s + p.amountUsd, 0);
    const unrealized = round(this.positions.reduce((s, p) => s + p.pnlUsd, 0), 2);
    const cash = round(this.paperBalance + this.realizedPnl - openNotional, 2);
    const equity = round(cash + openNotional + unrealized, 2);
    const closed = this.wins + this.losses;
    const aiKey = this.aiKey();

    return {
      serverTime: Date.now(),
      engine: {
        running: this.running,
        paperMode: this.cfg.paperMode,
        tick: this.tickCount,
        tickMs: TICK_MS,
        aiProvider: aiKey ? 'ai' : 'heuristic-fallback',
        aiModel: aiKey ? this.aiEnv.model : 'heuristic-fallback',
        feedMode: this.cfg.liveData ? 'dexscreener' : 'simulated',
      },
      config: this.publicConfig(),
      stats: {
        paperBalanceUsd: this.paperBalance,
        cashUsd: cash,
        equityUsd: equity,
        realizedPnlUsd: round(this.realizedPnl, 2),
        unrealizedPnlUsd: unrealized,
        wins: this.wins,
        losses: this.losses,
        winRate: closed > 0 ? round((this.wins / closed) * 100, 1) : 0,
        openPositions: this.positions.length,
        closedTrades: closed,
        tokensScanned: this.tokensScanned,
        sniped: this.sniped,
        skipped: this.skipped,
        liveBlocked: this.liveBlocked,
        alertsSent: this.alertsSent,
        narrativesSeen: this.narrativesSeen,
        rugPulls: this.rugPulls,
      },
      tokens: [...this.tokens].sort((a, b) => b.detectedAt - a.detectedAt).slice(0, MAX_TOKENS),
      narratives: [...this.narratives].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_NARRATIVES),
      walletGraph: [...this.devGraphs].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_GRAPHS),
      positions: [...this.positions],
      trades: [...this.trades],
      logs: this.logs.slice(-MAX_LOGS),
      alerts: this.alerts.slice(0, MAX_ALERTS),
      tracker: {
        entries: [...this.tracker].sort((a, b) => b.alertedAt - a.alertedAt).slice(0, MAX_TRACKER_ENTRIES),
        summary: this.trackerStats(),
      },
    };
  }

  private publicConfig(): PublicConfig {
    const aiKey = this.aiKey();
    const tgToken = this.telegramToken();
    return {
      ...this.cfg,
      strategies: { ...this.cfg.strategies },
      rpcEndpoints: [...this.cfg.rpcEndpoints],
      aiConfigured: !!aiKey,
      aiSource: secretSource(this.envSecrets.aiApiKey, !!this.session.aiApiKey),
      aiKeyMask: aiKey ? maskSecret(aiKey) : '',
      aiModel: this.aiEnv.model,
      aiProviderHost: sanitizeUrlHost(this.aiEnv.baseUrl),
      telegramConfigured: !!(tgToken && this.telegramChatId()),
      telegramSource: secretSource(this.envSecrets.telegramBotToken, !!this.session.telegramBotToken),
      telegramTokenMask: tgToken ? maskSecret(tgToken) : '',
      telegramChatIdSet: !!this.telegramChatId(),
      paperBalanceUsd: this.paperBalance,
      liveBlockedReason: LIVE_BLOCKED_REASON,
    };
  }

  private emitState(): void {
    if (!this.onUpdate) return;
    try {
      this.onUpdate(this.getSnapshot());
    } catch {
      // listener errors must never break the engine loop
    }
  }

  // ── Bootstrap ─────────────────────────────────────────────────────
  private bootstrap(): void {
    const now = Date.now();
    this.log(
      'INFO',
      'CORE',
      `HERMES CORE online · tick ${TICK_MS}ms · market feed: ${this.cfg.liveData ? 'DexScreener live enrichment' : 'simulated multi-chain feed'} · paper balance ${formatUsd(this.paperBalance)}`,
    );
    this.log(
      'INFO',
      'RPC',
      `RPC pool: ${this.cfg.rpcEndpoints.length} endpoint(s) · rotation ${this.cfg.rpcRotation ? 'on' : 'off'} · failover on HTTP 429 / timeout (keyless PublicNode + Solana mainnet)`,
    );
    this.log(
      'SCAN',
      'SOCIAL',
      this.feeds.length
        ? `Social extractor listening · ${this.feeds.length} RSS feed(s) + webhook endpoints`
        : 'Social extractor listening · simulated X / news / Telegram webhook sources (add SOCIAL_FEEDS for real RSS)',
    );
    this.log(
      'AI',
      'AI',
      this.aiKey()
        ? `AI brain ready · ${this.aiEnv.model} @ ${sanitizeUrlHost(this.aiEnv.baseUrl)}`
        : `AI brain: deterministic heuristic fallback (add AI_API_KEY for ${this.aiEnv.model})`,
    );
    this.log('SCAN', 'SOCIAL', 'X ingest webhook ready · POST /api/x/ingest (scraped tweet arrays)');
    this.log(
      'ALERT',
      'TELEGRAM',
      this.telegramToken() && this.telegramChatId()
        ? 'Telegram alerts ready (bot token + chat id detected)'
        : 'Telegram alerts simulated (add TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID to deliver)',
    );
    this.log(
      'INFO',
      'CORE',
      'Trading mode: PAPER / dry-run. Live execution is locked until a server-side signer adapter is configured.',
    );

    const deck = [...STORY_SEEDS];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng.next() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    for (const seed of deck.slice(0, SEED_COUNT)) this.seedStory(seed, now);
  }

  private seedStory(seed: StorySeed, now: number): void {
    const ageSec = this.rng.int(25, 230);
    const ctx = this.makeCtx(seed);
    const raw = this.rng.pick(SPAWN_TEMPLATES)(ctx);
    const analysis = deterministicAnalyze({ headline: raw.headline, source: raw.source, sourceName: raw.sourceName });
    analysis.narrativeName = seed.narrative;
    const narrative = this.createNarrative(
      { headline: raw.headline, source: raw.source, sourceName: raw.sourceName, url: raw.url },
      analysis,
      { createdAt: now - ageSec * 1000, velocity: this.rng.int(5, 21), simulated: true },
    );
    this.narratives.push(narrative);
    this.narrativesSeen += 1;

    const token = this.createSimToken(seed, narrative, { launchedAt: now - ageSec * 1000 });

    // Give seeded tokens a little pre-aged price history so the radar looks alive.
    const factor = this.rng.float(0.62, 1.92);
    token.priceUsd = token.launchPriceUsd * factor;
    token.priceChangePct = (factor - 1) * 100;
    token.marketCapUsd *= factor;
    token.liquidityUsd *= Math.max(0.4, 1 + (factor - 1) * 0.3);
    token.volumeUsd *= 1 + factor;
    token.launchedAt = now - ageSec * 1000;
    token.detectedAt = now - ageSec * 1000 + 4000;
    token.ageSeconds = ageSec;
    token.blockAge = Math.round(ageSec * 2.4);
    token.status = 'watching';
    narrative.matchedSymbols = [token.symbol];
    const sim = this.simState.get(token.id);
    if (sim) sim.momentum = this.qualityMomentum(token);
  }

  private makeCtx(seed: StorySeed): StoryCtx {
    return {
      sym: seed.ticker,
      name: seed.name,
      narrative: seed.narrative,
      sector: seed.sector,
      pct: this.rng.int(32, 460),
      n: this.rng.int(2, 16),
      handle: this.rng.pick(HANDLES),
      channel: this.rng.pick(CHANNELS),
      whale: this.rng.pick(WHALES),
    };
  }

  private seedForTicker(ticker: string | undefined): StorySeed | undefined {
    if (!ticker) return undefined;
    const t = ticker.toUpperCase();
    return STORY_SEEDS.find((s) => s.ticker === t);
  }

  // ── Simulation + scoring helpers ──────────────────────────────────
  private isActive(token: TokenCandidate): boolean {
    return token.status !== 'expired' && token.status !== 'rugged';
  }

  /** The status can change while an entry is waiting on its routing jitter. */
  private isRugged(token: TokenCandidate): boolean {
    return token.status === 'rugged';
  }

  private activeTokenCount(): number {
    return this.tokens.filter((t) => this.isActive(t)).length;
  }

  private cash(): number {
    return this.paperBalance + this.realizedPnl - this.positions.reduce((s, p) => s + p.amountUsd, 0);
  }

  private quality(token: TokenCandidate): number {
    return clamp(token.narrativeMatch * 0.45 + token.dev.trustScore * 0.3 + (100 - token.insiderRisk) * 0.25, 0, 100) / 100;
  }

  private qualityMomentum(token: TokenCandidate): number {
    return -0.003 + this.quality(token) * 0.03;
  }

  private computeGates(token: TokenCandidate, cfg: EngineConfig): RiskGate[] {
    return [
      {
        key: 'mint',
        label: 'Mint revoked',
        passed: token.mintAuthorityRevoked,
        detail: token.mintAuthorityRevoked ? 'authority null' : 'mint authority ACTIVE',
      },
      {
        key: 'freeze',
        label: 'Freeze revoked',
        passed: token.freezeAuthorityRevoked,
        detail: token.freezeAuthorityRevoked ? 'authority null' : 'freeze authority ACTIVE',
      },
      {
        key: 'top10',
        label: 'Top 10 holders',
        passed: token.top10HoldersPct <= cfg.maxTop10Holders,
        detail: `${token.top10HoldersPct}% vs max ${cfg.maxTop10Holders}%`,
      },
      {
        key: 'lp',
        label: 'LP burned',
        passed: token.lpStatus !== 'unburned',
        detail: token.lpStatus === 'burned' ? '100% burned' : token.lpStatus === 'locked' ? 'locked' : 'LP UNLOCKED',
      },
      {
        key: 'social',
        label: 'Social match',
        passed: token.narrativeMatch >= cfg.autoFilterThreshold,
        detail: `${token.narrativeMatch}% vs min ${cfg.autoFilterThreshold}%`,
      },
      {
        key: 'insiders',
        label: 'Insider risk',
        passed: token.insiderRisk <= cfg.maxInsiderRisk,
        detail: `${token.insiderRisk}/100 vs max ${cfg.maxInsiderRisk}`,
      },
    ];
  }

  private refreshToken(token: TokenCandidate): void {
    token.gates = this.computeGates(token, this.cfg);
    const passed = token.gates.filter((g) => g.passed).length;
    const lpBonus = token.lpStatus === 'burned' ? 8 : token.lpStatus === 'locked' ? 5 : 0;
    token.riskScore = Math.round(
      clamp((passed / token.gates.length) * 50 + token.dev.trustScore * 0.25 + (100 - token.insiderRisk) * 0.15 + lpBonus, 0, 100),
    );
  }

  private createNarrative(
    input: NarrativeStoreInput,
    analysis: NarrativeAnalysis,
    opts: { createdAt: number; velocity: number; simulated: boolean },
  ): Narrative {
    return {
      id: this.nextId('nar'),
      headline: input.headline.slice(0, 300),
      summary: analysis.summary.slice(0, 180),
      source: input.source,
      sourceName: input.sourceName.slice(0, 60),
      url: input.url,
      keywords: analysis.keywords.slice(0, 6),
      tickers: analysis.tickers.slice(0, 5),
      narrativeName: analysis.narrativeName.slice(0, 40),
      sentiment: Math.round(clamp(analysis.sentiment, 0, 100)),
      velocity: opts.velocity,
      matchedSymbols: [],
      createdAt: opts.createdAt,
      model: analysis.model,
      simulated: opts.simulated,
    };
  }

  private registerToken(token: TokenCandidate, intel: WalletIntel): void {
    this.tokens.push(token);
    this.seenMints.add(token.mint);
    this.devGraphs.unshift(buildDevGraph(token, intel));
    this.tokensScanned += 1;
    const badge = insiderBadge(token.insiderRisk);
    const flags = token.clusterFlag ? ` · ⚠ CABAL CLUSTER (${token.clusterWallets} wallets)` : '';
    this.log(
      'SCAN',
      'RADAR',
      `NEW LAUNCH $${token.symbol} (${token.name}) · ${token.dex} · liq ${formatUsd(token.liquidityUsd)} · narrative "${token.narrativeName}" ${token.narrativeMatch}% · dev ${token.dev.trustScore} · insider ${badge.label} ${token.insiderRisk}/100 · ${token.fundingTag}${flags}`,
    );
    if (token.clusterFlag) {
      this.log(
        'RISK',
        'WALLET',
        `Insider cluster on $${token.symbol}: ${token.clusterWallets} linked wallet(s), ${token.clusterWallets} funded from ${token.funding.label} · first-5-block buys ${token.clusterWallets}`,
      );
    }
  }

  private assembleToken(
    inputs: Pick<
      TokenCandidate,
      | 'name' | 'symbol' | 'mint' | 'chain' | 'dex' | 'pairUrl' | 'launchedAt' | 'ageSeconds' | 'blockAge'
      | 'priceUsd' | 'launchPriceUsd' | 'priceChangePct' | 'marketCapUsd' | 'liquidityUsd' | 'volumeUsd'
      | 'source' | 'simulated'
    >,
    narrative: Narrative,
    intel: WalletIntel,
    match: number,
  ): TokenCandidate {
    const now = Date.now();
    const lpRoll = this.rng.next();
    const token: TokenCandidate = {
      id: this.nextId('tok'),
      ...inputs,
      detectedAt: now,
      narrativeId: narrative.id,
      narrativeName: narrative.narrativeName,
      narrativeMatch: Math.round(clamp(match, 0, 99)),
      dev: intel.dev,
      funding: intel.funding,
      fundingTag: intel.fundingTag,
      insiderRisk: intel.insiderRisk,
      clusterFlag: intel.clusterFlag,
      clusterScore: intel.clusterScore,
      clusterWallets: intel.clusterWallets,
      top10HoldersPct: this.rng.int(12, 64),
      lpStatus: lpRoll < 0.68 ? 'burned' : lpRoll < 0.85 ? 'locked' : 'unburned',
      mintAuthorityRevoked: this.rng.chance(0.84),
      freezeAuthorityRevoked: this.rng.chance(0.86),
      gates: [],
      riskScore: 0,
      status: 'new',
    };
    this.refreshToken(token);
    this.registerToken(token, intel);
    return token;
  }

  private createSimToken(seed: StorySeed, narrative: Narrative, opts: { launchedAt?: number }): TokenCandidate {
    const now = Date.now();
    const symbol = seed.ticker.toUpperCase().slice(0, 12);
    const name = seed.name;
    const price = Number(this.rng.float(0.000035, 0.0038).toPrecision(3));
    const bias = narrative.sentiment >= 68 ? 0.25 : narrative.sentiment <= 40 ? -0.2 : 0;
    const intel = generateWalletIntel(this.rng, now, { bias });
    const match = scoreNarrativeMatch(narrative, { symbol, name, narrativeName: narrative.narrativeName }) + this.rng.int(0, 6);
    const token = this.assembleToken(
      {
        name,
        symbol,
        mint: randomAddress(this.rng),
        chain: 'solana',
        dex: 'pump.fun',
        launchedAt: opts.launchedAt ?? now,
        ageSeconds: 0,
        blockAge: this.rng.int(0, 2),
        priceUsd: price,
        launchPriceUsd: price,
        priceChangePct: 0,
        marketCapUsd: Math.round(price * 1_000_000_000),
        liquidityUsd: this.rng.int(9_500, 135_000),
        volumeUsd: this.rng.int(12_000, 260_000),
        source: 'pump.fun (simulated)',
        simulated: true,
      },
      narrative,
      intel,
      match,
    );
    this.simState.set(token.id, {
      momentum: this.qualityMomentum(token),
      volatility: 0.045 + (1 - this.quality(token)) * 0.065,
    });
    return token;
  }

  private createDexToken(match: DexTokenMatch, narrative: Narrative): TokenCandidate {
    const now = Date.now();
    const symbol = match.symbol.toUpperCase().slice(0, 12);
    const name = match.name.slice(0, 36);
    const intel = generateWalletIntel(this.rng, now, { bias: narrative.sentiment >= 68 ? 0.2 : 0 });
    const finalMatch = scoreNarrativeMatch(narrative, { symbol, name, narrativeName: narrative.narrativeName }) + this.rng.int(0, 5);
    return this.assembleToken(
      {
        name,
        symbol,
        mint: match.mint,
        chain: match.chain,
        dex: match.dex,
        pairUrl: match.pairUrl,
        launchedAt: now - 45_000,
        ageSeconds: 45,
        blockAge: this.rng.int(4, 14),
        priceUsd: match.priceUsd,
        launchPriceUsd: match.launchPriceUsd || match.priceUsd,
        priceChangePct: round(match.priceChangePct, 2),
        marketCapUsd: match.marketCapUsd,
        liquidityUsd: match.liquidityUsd,
        volumeUsd: match.volumeUsd,
        source: `dexscreener · ${match.dex}`,
        simulated: false,
      },
      narrative,
      intel,
      finalMatch,
    );
  }

  // ── Social extractor → narrative matcher ──────────────────────────
  private async analyzeAndStore(
    input: NarrativeStoreInput & AnalyzeStoreOptions,
  ): Promise<{ narrative: Narrative; spawned: TokenCandidate | null }> {
    const analysis = await analyzeNarrative(
      { headline: input.headline, body: input.body, source: input.source, sourceName: input.sourceName },
      { apiKey: this.aiKey(), model: this.aiEnv.model, baseUrl: this.aiEnv.baseUrl },
    );
    // Simulated story headlines keep the narrative name from the story dictionary.
    // Custom webhook / RSS input keeps the narrative name detected from its own text.
    if (analysis.simulated && input.seed) analysis.narrativeName = input.seed.narrative;

    const narrative = this.createNarrative(
      { headline: input.headline, body: input.body, source: input.source, sourceName: input.sourceName, url: input.url },
      analysis,
      { createdAt: input.createdAt ?? Date.now(), velocity: input.velocity ?? this.rng.int(2, 18), simulated: analysis.simulated },
    );
    this.narratives.push(narrative);
    this.narrativesSeen += 1;

    if (analysis.simulated) {
      const reason = analysis.fallbackReason ? ` · AI error: ${analysis.fallbackReason}` : '';
      this.log(
        'AI',
        'AI',
        `Heuristic extract · "${narrative.narrativeName}" · tickers ${this.fmtList(narrative.tickers)} · sentiment ${narrative.sentiment}/100${reason}`,
      );
    } else {
      this.log(
        'AI',
        'AI',
        `AI ${analysis.model} · "${narrative.narrativeName}" · tickers ${this.fmtList(narrative.tickers)} · sentiment ${narrative.sentiment}/100 · ${narrative.keywords.slice(0, 3).join(', ') || 'no keywords'}`,
      );
    }
    this.log(
      narrative.source === 'telegram' ? 'ALERT' : 'SCAN',
      'SOCIAL',
      `[${narrative.sourceName}] ${truncate(narrative.headline, 120)}`,
    );

    const matched = this.matchNarrative(narrative);
    let spawned: TokenCandidate | null = null;

    const canSpawn =
      matched.length === 0 &&
      input.allowSpawn !== false &&
      narrative.tickers.length > 0 &&
      this.activeTokenCount() < MAX_ACTIVE_TOKENS;

    if (canSpawn) {
      let dexToken: TokenCandidate | null = null;
      if (this.cfg.liveData) dexToken = await this.tryDexToken(narrative);
      if (dexToken) {
        spawned = dexToken;
        narrative.matchedSymbols = [dexToken.symbol];
        this.log(
          'SCAN',
          'MATCH',
          `DexScreener match · $${dexToken.symbol} live pair on ${dexToken.dex} · liq ${formatUsd(dexToken.liquidityUsd)} · narrative match ${dexToken.narrativeMatch}%`,
        );
      } else {
        const ticker = narrative.tickers[0].toUpperCase().slice(0, 12);
        const spawnSeed: StorySeed =
          this.seedForTicker(ticker) ?? { ticker, name: `${ticker} Coin`, narrative: narrative.narrativeName, sector: 'Meme' };
        const duplicate = this.tokens.some(
          (t) => t.symbol === spawnSeed.ticker && (t.status === 'new' || t.status === 'watching' || t.status === 'sniped'),
        );
        if (!duplicate) {
          spawned = this.createSimToken(spawnSeed, narrative, {});
          narrative.matchedSymbols = [spawned.symbol];
          this.log(
            'SCAN',
            'MATCH',
            `Narrative → token match · $${spawned.symbol} (${spawned.name}) detected on pump.fun · match ${spawned.narrativeMatch}%`,
          );
        }
      }
    }

    if (spawned) this.evaluateToken(spawned);
    this.emitState();
    return { narrative, spawned };
  }

  private fmtList(items: string[]): string {
    if (!items.length) return 'none';
    return items.map((t) => `$${t}`).join(', ');
  }

  /** Match a narrative against active tokens and boost their match scores. */
  private matchNarrative(narrative: Narrative): string[] {
    const symbols: string[] = [];
    for (const token of this.tokens) {
      if (!this.isActive(token)) continue;
      const score = scoreNarrativeMatch(narrative, token);
      if (score >= 55 && score > token.narrativeMatch) {
        token.narrativeMatch = Math.min(99, score + this.rng.int(0, 3));
        token.narrativeId = narrative.id;
        token.narrativeName = narrative.narrativeName;
        this.refreshToken(token);
        if (!symbols.includes(token.symbol)) symbols.push(token.symbol);
      }
    }
    narrative.matchedSymbols = symbols.slice(0, 6);
    return narrative.matchedSymbols;
  }

  private async tryDexToken(narrative: Narrative): Promise<TokenCandidate | null> {
    if (Date.now() < this.dexCooldownUntil) return null;
    const ticker = narrative.tickers[0];
    if (!ticker) return null;
    try {
      const matches = await searchDexScreener(ticker);
      if (!matches.length) return null;
      const fresh = matches.find((m) => !this.seenMints.has(m.mint));
      return fresh ? this.createDexToken(fresh, narrative) : null;
    } catch (err) {
      this.dexCooldownUntil = Date.now() + 60_000;
      const msg = err instanceof Error ? err.message.slice(0, 70) : 'network error';
      this.log('WARN', 'DEX', `DexScreener lookup failed (${msg}) — using simulated feed for 60s`);
      return null;
    }
  }

  // ── Entry evaluation ──────────────────────────────────────────────
  private evaluateToken(token: TokenCandidate): void {
    if (token.status !== 'new' && token.status !== 'watching') return;
    this.refreshToken(token);
    if (!this.running) return;

    const cfg = this.cfg;
    if (this.positions.length >= cfg.maxOpenPositions) {
      this.skipToken(token, `max open positions (${cfg.maxOpenPositions}) reached`);
      return;
    }
    if (!cfg.paperMode) {
      this.liveBlocked += 1;
      this.skipToken(token, 'LIVE mode locked: no server-side signer adapter');
      return;
    }
    if (token.liquidityUsd < cfg.minLiquidityUsd) {
      this.skipToken(token, `liquidity ${formatUsd(token.liquidityUsd)} below min ${formatUsd(cfg.minLiquidityUsd)}`);
      return;
    }
    const failed = token.gates.filter((g) => !g.passed);
    if (failed.length > 0) {
      this.skipToken(token, `risk gate${failed.length > 1 ? 's' : ''}: ${failed.map((g) => `${g.label} [${g.detail}]`).join(', ')}`);
      return;
    }
    const strategy = this.pickStrategy(token);
    if (!strategy) {
      this.skipToken(token, 'all matching strategies are switched off');
      return;
    }
    if (this.cash() < cfg.positionSizeUsd) {
      this.skipToken(token, `insufficient paper cash (${formatUsd(Math.max(0, this.cash()))})`);
      return;
    }

    token.strategy = strategy;
    this.log(
      'SNIPE',
      'STRATEGY',
      `Signal $${token.symbol} · ${STRATEGY_LABELS[strategy]} · narrative ${token.narrativeMatch}% · risk score ${token.riskScore}/100 · block +${token.blockAge}`,
    );
    void this.openPosition(token, strategy);
  }

  private skipToken(token: TokenCandidate, reason: string): void {
    token.status = 'skipped';
    token.skipReason = reason;
    this.skipped += 1;
    if (reason.startsWith('LIVE')) {
      this.log('WARN', 'SNIPER', `SKIP $${token.symbol} — ${reason}. ${LIVE_BLOCKED_REASON}`);
    } else {
      this.log('SCAN', 'FILTER', `SKIP $${token.symbol} — ${reason}`);
    }
  }

  private pickStrategy(token: TokenCandidate): StrategyId | undefined {
    const enabled = this.cfg.strategies;
    const candidates: StrategyId[] = [];
    const early = token.blockAge <= 5;

    if (early && token.narrativeMatch >= Math.max(this.cfg.autoFilterThreshold, 75)) candidates.push('first-block');
    if (
      token.funding.kind === 'smart-money' ||
      (token.funding.kind === 'cex' && token.dev.dexPaid && token.insiderRisk <= 30 && token.clusterWallets > 0)
    ) {
      candidates.push('smart-copytrade');
    }
    if (token.dev.ctoLikelihood >= 55 && token.priceChangePct <= 60) candidates.push('cto-dip');
    // Fallback: a clean, strongly matched token still qualifies for a strategy.
    if (candidates.length === 0 && token.narrativeMatch >= this.cfg.autoFilterThreshold) {
      candidates.push(early ? 'first-block' : 'cto-dip');
    }

    for (const c of candidates) {
      if (enabled[c]) return c;
    }
    return undefined;
  }

  private executionPlan(token: TokenCandidate): {
    rpcLabel: string;
    jitterMs: number;
    slippageBps: number;
    priorityFeeLamports: number;
  } {
    const cfg = this.cfg;
    const rng = this.rng;
    const endpoint = this.rpcPool.next(cfg.rpcRotation);
    const rpcLabel = endpoint
      ? `${endpoint.host}${endpoint.transport === 'ws' ? ' (ws)' : ''}${endpoint.healthy ? '' : ' (failover)'}`
      : sanitizeUrlHost(cfg.rpcEndpoints[0] ?? '');
    const jitterMs = rng.int(cfg.jitterMinMs, Math.max(cfg.jitterMinMs, cfg.jitterMaxMs));

    let slippageBps = cfg.baseSlippageBps;
    if (cfg.slippageMode === 'dynamic') {
      if (token.priceChangePct > 80) slippageBps += 150;
      if (token.priceChangePct > 200) slippageBps += 100;
      if (token.liquidityUsd < 25_000) slippageBps += 120;
      if (token.insiderRisk > 30) slippageBps += 40;
      slippageBps += rng.int(-20, 30);
    }
    slippageBps = Math.round(clamp(slippageBps, 10, cfg.maxSlippageBps));

    let priorityFeeLamports: number;
    switch (cfg.priorityFeeMode) {
      case 'low':
        priorityFeeLamports = rng.int(1000, 5000);
        break;
      case 'medium':
        priorityFeeLamports = rng.int(15_000, 45_000);
        break;
      case 'high':
        priorityFeeLamports = rng.int(80_000, 180_000);
        break;
      default:
        priorityFeeLamports = Math.round(
          25_000 + token.narrativeMatch * 600 + (token.insiderRisk > 35 ? 40_000 : 0) + rng.int(-5000, 15_000),
        );
    }
    priorityFeeLamports = Math.round(clamp(priorityFeeLamports, 1000, cfg.maxPriorityFeeLamports));

    return { rpcLabel, jitterMs, slippageBps, priorityFeeLamports };
  }

  private async openPosition(token: TokenCandidate, strategy: StrategyId): Promise<void> {
    const cfg = this.cfg;
    token.status = 'sniped';
    const plan = this.executionPlan(token);

    this.log(
      'SNIPE',
      'ROUTER',
      `Routing $${token.symbol} via RPC ${plan.rpcLabel} · jitter +${plan.jitterMs}ms · slippage ${(plan.slippageBps / 100).toFixed(2)}% · priority ${plan.priorityFeeLamports.toLocaleString('en-US')} lamports${cfg.antiMev ? ' · anti-MEV' : ''}${cfg.bundleCheck ? ' · bundle check clean' : ''}`,
    );

    await sleep(plan.jitterMs);

    if (!this.running) {
      token.status = 'watching';
      this.log('WARN', 'SNIPER', `Entry $${token.symbol} aborted — engine disarmed during routing`);
      this.emitState();
      return;
    }
    if (this.isRugged(token)) {
      this.log('RISK', 'SNIPER', `Entry $${token.symbol} aborted — liquidity pulled during routing`);
      this.emitState();
      return;
    }
    if (!this.cfg.paperMode) {
      token.status = 'skipped';
      token.skipReason = 'LIVE mode locked: no server-side signer adapter';
      this.liveBlocked += 1;
      this.skipped += 1;
      this.log('WARN', 'SNIPER', `Entry $${token.symbol} blocked — live execution adapter is not configured`);
      this.emitState();
      return;
    }
    if (this.positions.length >= this.cfg.maxOpenPositions) {
      token.status = 'skipped';
      token.skipReason = 'max open positions reached while routing';
      this.skipped += 1;
      this.emitState();
      return;
    }
    const amountUsd = this.cfg.positionSizeUsd;
    if (this.cash() < amountUsd) {
      token.status = 'skipped';
      token.skipReason = 'insufficient paper cash while routing';
      this.skipped += 1;
      this.emitState();
      return;
    }

    const entryPrice = token.priceUsd * (1 + plan.slippageBps / 10_000);
    const takeProfitPrice = entryPrice * cfg.takeProfitX;
    const stopPrice = entryPrice * (1 - cfg.stopLossPct / 100);
    const now = Date.now();

    const pos: Position = {
      id: this.nextId('pos'),
      tokenId: token.id,
      symbol: token.symbol,
      name: token.name,
      mint: token.mint,
      strategy,
      mode: 'paper',
      entryPrice,
      currentPrice: entryPrice,
      amountUsd,
      tokens: amountUsd / entryPrice,
      highWaterMark: entryPrice,
      takeProfitPrice,
      stopPrice,
      trailingStopPct: cfg.trailingStopPct,
      stopLossPct: cfg.stopLossPct,
      unrealizedPct: -round((EXIT_FEE_RATE * 100), 2),
      pnlUsd: -round(amountUsd * EXIT_FEE_RATE, 2),
      openedAt: now,
      status: 'open',
      narrativeMatch: token.narrativeMatch,
      devTrust: token.dev.trustScore,
      insiderRisk: token.insiderRisk,
      slippageBps: plan.slippageBps,
      priorityFeeLamports: plan.priorityFeeLamports,
      jitterMs: plan.jitterMs,
      rpcLabel: plan.rpcLabel,
      mevProtected: cfg.antiMev,
      simulated: token.simulated,
    };

    this.positions.push(pos);
    this.sniped += 1;
    this.log(
      'SNIPE',
      'SNIPER',
      `PAPER FILL $${token.symbol} · ${formatUsd(amountUsd)} @ ${formatPrice(entryPrice)} · TP ${cfg.takeProfitX}x (${formatPrice(takeProfitPrice)}) · stop ${cfg.stopLossPct}% / trail ${cfg.trailingStopPct}% · ${STRATEGY_LABELS[strategy]}`,
    );
    this.trackAlert(token, entryPrice);
    void this.dispatchAlert('snipe', token.symbol, formatSnipeAlert(token, pos), {
      mint: token.mint,
      chain: token.chain,
      devAddress: token.dev.address,
    });
    this.emitState();
  }

  /** Log an alerted token for the paper-trade performance tracker (+15m / +1h checks). */
  private trackAlert(token: TokenCandidate, entryPrice: number): void {
    const now = Date.now();
    const supply = token.priceUsd > 0 ? token.marketCapUsd / token.priceUsd : 1_000_000_000;
    const entryMcUsd = Math.round(entryPrice * supply);
    this.tracker.push({
      id: this.nextId('trk'),
      mint: token.mint,
      symbol: token.symbol,
      alertedAt: now,
      entryPrice,
      entryMcUsd,
      supply,
      lastPrice: entryPrice,
      lastMcUsd: entryMcUsd,
      status: 'pending',
    });
    if (this.tracker.length > MAX_TRACKER_ENTRIES) this.tracker.splice(0, this.tracker.length - MAX_TRACKER_ENTRIES);
  }

  /** Check tracked alerts at +15m and +1h using the latest known price / market cap. */
  private updateTracker(): void {
    const now = Date.now();
    for (const entry of this.tracker) {
      if (entry.status === 'complete') continue;
      const token = this.tokens.find((t) => t.mint === entry.mint);
      if (token && token.priceUsd > 0) {
        entry.lastPrice = token.priceUsd;
        entry.lastMcUsd = Math.round(token.priceUsd * entry.supply);
      }
      const elapsed = now - entry.alertedAt;
      if (elapsed >= TRACKER_CHECK_15M_MS && entry.change15mPct === undefined) {
        entry.price15m = entry.lastPrice;
        entry.mc15m = entry.lastMcUsd;
        entry.change15mPct = round((entry.lastPrice / entry.entryPrice - 1) * 100, 2);
        entry.status = 'tracking';
      }
      if (elapsed >= TRACKER_CHECK_1H_MS && entry.change1hPct === undefined) {
        entry.price1h = entry.lastPrice;
        entry.mc1h = entry.lastMcUsd;
        entry.change1hPct = round((entry.lastPrice / entry.entryPrice - 1) * 100, 2);
        entry.status = 'complete';
      }
    }
  }

  private trackerStats(): TrackerStats {
    const entries = this.tracker;
    let wins = 0;
    let evaluated = 0;
    let topMover: TrackerStats['topMover'] = null;
    for (const entry of entries) {
      const change = entry.change1hPct ?? entry.change15mPct;
      if (change === undefined) continue;
      evaluated += 1;
      if (change > 0) wins += 1;
      const window: '15m' | '1h' = entry.change1hPct !== undefined ? '1h' : '15m';
      if (!topMover || change > topMover.changePct) {
        topMover = { symbol: entry.symbol, mint: entry.mint, changePct: change, window };
      }
    }
    return {
      totalAlerts: entries.length,
      evaluated,
      wins,
      winRatePct: evaluated ? round((wins / evaluated) * 100, 1) : 0,
      topMover,
    };
  }

  /** Text reply for the Telegram /stats command. */
  private statsMessage(): string {
    const s = this.trackerStats();
    const closed = this.wins + this.losses;
    const top = s.topMover
      ? `$${s.topMover.symbol} ${s.topMover.changePct >= 0 ? '+' : ''}${s.topMover.changePct.toFixed(1)}% (${s.topMover.window})`
      : 'no samples yet';
    return [
      '📊 HERMES SNIPER OS — PAPER TRADE STATS',
      '',
      `Total alerts: ${s.totalAlerts}`,
      `Checked (+15m / +1h): ${s.evaluated} · Wins: ${s.wins} · Win rate: ${s.winRatePct.toFixed(1)}%`,
      `Top mover: ${top}`,
      '',
      `Paper trades closed: ${closed} · Win rate: ${closed ? ((this.wins / closed) * 100).toFixed(1) : '0.0'}% · Equity: ${formatUsd(this.paperBalance + this.realizedPnl)}`,
      s.totalAlerts === 0 ? 'No alerts yet. Each alerted token is checked at +15m and +1h.' : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private async dispatchAlert(
    kind: AlertRecord['kind'],
    symbol: string,
    text: string,
    opts: { mint?: string; chain?: string; devAddress?: string } = {},
  ): Promise<TelegramSendResult> {
    const now = Date.now();
    const dedupeKey = opts.mint ? `${kind}:${opts.mint}` : null;
    if (dedupeKey) {
      const last = this.alertDedupe.get(dedupeKey) ?? 0;
      if (now - last < ALERT_DEDUPE_MS) {
        this.log('ALERT', 'ALERT', `Duplicate ${kind} alert for $${symbol} suppressed (15-minute per-CA cache)`);
        return { delivery: 'simulated', deduped: true };
      }
      this.alertDedupe.set(dedupeKey, now);
      if (this.alertDedupe.size > 500) {
        for (const [key, ts] of this.alertDedupe) {
          if (now - ts > ALERT_DEDUPE_MS) this.alertDedupe.delete(key);
        }
      }
    }
    const keyboard = opts.mint ? alertKeyboard(opts.mint, opts.chain, opts.devAddress) : undefined;
    const res = await sendTelegramMessage(this.telegramToken(), this.telegramChatId(), text, keyboard ? { keyboard } : {});
    if (dedupeKey && res.delivery === 'failed') this.alertDedupe.delete(dedupeKey);
    const record: AlertRecord = {
      id: this.nextId('al'),
      ts: Date.now(),
      kind,
      symbol,
      text,
      delivery: res.delivery,
      error: res.error,
    };
    this.alerts.unshift(record);
    if (this.alerts.length > MAX_ALERTS) this.alerts.length = MAX_ALERTS;
    this.alertsSent += 1;
    if (res.delivery === 'sent') this.log('ALERT', 'TELEGRAM', `Telegram ${kind} alert sent · $${symbol}`);
    else if (res.delivery === 'failed') this.log('WARN', 'TELEGRAM', `Telegram send failed for $${symbol}: ${res.error ?? 'unknown error'}`);
    else this.log('ALERT', 'TELEGRAM', `Telegram ${kind} alert simulated (not configured) · $${symbol}`);
    this.emitState();
    return res;
  }

  // ── Position management ───────────────────────────────────────────
  private managePositions(): void {
    for (const pos of [...this.positions]) {
      const token = this.tokens.find((t) => t.id === pos.tokenId);
      const price = token ? token.priceUsd : pos.currentPrice;
      if (!(price > 0)) continue;

      pos.currentPrice = price;
      pos.highWaterMark = Math.max(pos.highWaterMark, price);
      const hardStop = pos.entryPrice * (1 - pos.stopLossPct / 100);
      const trailStop = pos.highWaterMark * (1 - pos.trailingStopPct / 100);
      pos.stopPrice = Math.max(hardStop, trailStop);
      pos.unrealizedPct = round((price / pos.entryPrice - 1) * 100, 2);
      pos.pnlUsd = round(pos.amountUsd * (price / pos.entryPrice - 1) - pos.amountUsd * EXIT_FEE_RATE, 2);

      if (price >= pos.takeProfitPrice) {
        this.closePosition(pos, 'Take profit', price);
      } else if (price <= pos.stopPrice) {
        const trailed = pos.highWaterMark > pos.entryPrice * 1.03;
        let reason = trailed ? 'Trailing stop' : 'Stop loss';
        if (token?.status === 'rugged' && !trailed) reason = 'Stop loss (rug pull)';
        this.closePosition(pos, reason, price);
      }
    }
  }

  private closePosition(pos: Position, reason: string, price: number): void {
    const idx = this.positions.findIndex((p) => p.id === pos.id);
    if (idx === -1) return;
    this.positions.splice(idx, 1);

    const token = this.tokens.find((t) => t.id === pos.tokenId);
    const gross = pos.amountUsd * (price / pos.entryPrice - 1);
    const fee = pos.amountUsd * EXIT_FEE_RATE;
    const pnlUsd = round(gross - fee, 2);
    const pnlPct = round((pnlUsd / pos.amountUsd) * 100, 2);

    this.realizedPnl = round(this.realizedPnl + pnlUsd, 2);
    if (pnlUsd >= 0) this.wins += 1;
    else this.losses += 1;

    const trade: Trade = {
      id: this.nextId('trd'),
      tokenId: pos.tokenId,
      symbol: pos.symbol,
      name: pos.name,
      mint: pos.mint,
      strategy: pos.strategy,
      mode: 'paper',
      entryPrice: pos.entryPrice,
      exitPrice: price,
      amountUsd: pos.amountUsd,
      pnlUsd,
      pnlPct,
      openedAt: pos.openedAt,
      closedAt: Date.now(),
      exitReason: reason,
      narrativeMatch: pos.narrativeMatch,
      simulated: pos.simulated,
    };
    this.trades.unshift(trade);
    if (this.trades.length > MAX_TRADES) this.trades.length = MAX_TRADES;

    if (token && token.status === 'sniped') token.status = 'watching';

    const sign = pnlUsd >= 0 ? '+' : '-';
    this.log(
      'EXIT',
      'SNIPER',
      `EXIT $${pos.symbol} · ${reason} · ${sign}${Math.abs(pnlPct).toFixed(1)}% (${sign}${formatUsd(Math.abs(pnlUsd))}) · ${(price / pos.entryPrice).toFixed(2)}x · fee ${formatUsd(fee)} · cash ${formatUsd(Math.max(0, this.cash()))}`,
    );
    void this.dispatchAlert('exit', pos.symbol, formatExitAlert(pos, pnlUsd, pnlPct, price, reason), {
      mint: pos.mint,
      chain: token?.chain,
      devAddress: token?.dev.address,
    });
  }

  // ── Simulation loop ───────────────────────────────────────────────
  private updateTokens(): void {
    const now = Date.now();
    for (const token of this.tokens) {
      token.ageSeconds = Math.max(0, Math.floor((now - token.launchedAt) / 1000));
      if (token.status === 'expired' || token.status === 'rugged') continue;

      token.blockAge += this.rng.int(0, 2);
      if (!token.simulated) continue;

      const sim = this.simState.get(token.id);
      if (!sim) continue;

      // Rug mechanic for high-insider-risk launches.
      if (token.insiderRisk >= 58 && token.blockAge > 16 && this.rng.chance(0.007)) {
        this.triggerRug(token);
        continue;
      }

      const shock = this.rng.gaussian();
      const pct = clamp(sim.momentum + shock * sim.volatility, -0.45, 0.6);
      sim.momentum *= 0.995;

      const oldPrice = token.priceUsd;
      const nextPrice = Math.max(oldPrice * (1 + pct), 1e-10);
      const factor = nextPrice / oldPrice;
      token.priceUsd = Number(nextPrice.toPrecision(5));
      token.priceChangePct = round((token.priceUsd / token.launchPriceUsd - 1) * 100, 2);
      token.marketCapUsd = Math.max(1000, Math.round(token.marketCapUsd * factor));
      token.liquidityUsd = Math.round(clamp(token.liquidityUsd * (1 + pct * 0.25), 4000, 5_000_000));
      token.volumeUsd = Math.round(token.volumeUsd + token.liquidityUsd * (0.01 + Math.abs(pct) * 0.18));
    }
  }

  private triggerRug(token: TokenCandidate): void {
    const oldPrice = token.priceUsd;
    token.priceUsd = Number((oldPrice * 0.22).toPrecision(5));
    token.priceChangePct = round((token.priceUsd / token.launchPriceUsd - 1) * 100, 2);
    token.marketCapUsd = Math.max(500, Math.round(token.marketCapUsd * 0.22));
    token.liquidityUsd = Math.max(500, Math.round(token.liquidityUsd * 0.15));
    token.status = 'rugged';
    token.skipReason = 'liquidity pulled';
    this.rugPulls += 1;
    const sim = this.simState.get(token.id);
    if (sim) sim.momentum = -0.02;
    this.log(
      'RISK',
      'RISK',
      `🚨 RUG PULL · $${token.symbol} liquidity pulled · ${formatPrice(oldPrice)} → ${formatPrice(token.priceUsd)} · top10 ${token.top10HoldersPct}% · insider risk ${token.insiderRisk}/100 · funding ${token.funding.label}`,
    );
  }

  private storyTick(): void {
    if (this.storyInFlight) return;
    if (!this.rng.chance(0.36)) return;
    this.storyInFlight = true;
    void this.runStory()
      .catch((err) => {
        this.log('WARN', 'SOCIAL', `Story pipeline error: ${err instanceof Error ? err.message.slice(0, 90) : 'unknown'}`);
      })
      .finally(() => {
        this.storyInFlight = false;
      });
  }

  private async runStory(): Promise<void> {
    const active = new Set(this.tokens.filter((t) => this.isActive(t)).map((t) => t.symbol));
    const freeSeeds = STORY_SEEDS.filter((s) => !active.has(s.ticker));
    const withToken = this.rng.chance(0.62) && freeSeeds.length > 0 && this.activeTokenCount() < MAX_ACTIVE_TOKENS;
    const seed = withToken ? this.rng.pick(freeSeeds) : this.rng.pick(STORY_SEEDS);
    const ctx = this.makeCtx(seed);
    const raw = this.rng.pick(withToken ? SPAWN_TEMPLATES : GENERAL_TEMPLATES)(ctx);
    await this.analyzeAndStore({
      headline: raw.headline,
      source: raw.source,
      sourceName: raw.sourceName,
      url: raw.url,
      seed: withToken ? seed : null,
      allowSpawn: withToken,
      velocity: this.rng.int(3, 24),
    });
  }

  private pollFeeds(): void {
    if (!this.feeds.length || this.feedInFlight) return;
    if (Date.now() - this.lastFeedPoll < FEED_POLL_INTERVAL_MS) return;
    this.lastFeedPoll = Date.now();
    this.feedInFlight = true;
    void (async () => {
      let added = 0;
      for (const url of this.feeds) {
        if (added >= 4) break;
        try {
          const items = await fetchRssFeed(url);
          for (const item of items.slice(0, 6)) {
            if (added >= 4) break;
            const key = (item.link ?? item.title).toLowerCase().slice(0, 180);
            if (this.seenFeedKeys.has(key)) continue;
            this.seenFeedKeys.add(key);
            if (this.seenFeedKeys.size > 600) this.seenFeedKeys = new Set([...this.seenFeedKeys].slice(-300));
            added += 1;
            const isX = /x\.com|twitter\.com|nitter/i.test(url);
            await this.analyzeAndStore({
              headline: item.title,
              body: item.summary,
              source: isX ? 'x' : 'news',
              sourceName: `RSS / ${this.hostOf(url)}`,
              url: item.link,
              allowSpawn: true,
              velocity: this.rng.int(3, 20),
            });
          }
        } catch (err) {
          const lastErr = this.feedErrorAt.get(url) ?? 0;
          if (Date.now() - lastErr > 120_000) {
            this.feedErrorAt.set(url, Date.now());
            const msg = err instanceof Error ? err.message.slice(0, 70) : 'network error';
            this.log('WARN', 'SOCIAL', `Feed poll failed (${this.hostOf(url)}): ${msg}`);
          }
        }
      }
      if (added > 0) this.emitState();
    })().finally(() => {
      this.feedInFlight = false;
    });
  }

  private hostOf(url: string): string {
    try {
      return new URL(url).hostname;
    } catch {
      return 'feed';
    }
  }

  private prune(): void {
    const openIds = new Set(this.positions.map((p) => p.tokenId));
    for (const token of this.tokens) {
      if ((token.status === 'new' || token.status === 'watching' || token.status === 'skipped') && token.ageSeconds > TOKEN_TTL_SECONDS) {
        token.status = 'expired';
      }
    }
    while (this.tokens.length > MAX_TOKENS) {
      const idx = this.tokens.findIndex(
        (t) => !openIds.has(t.id) && (t.status === 'expired' || t.status === 'skipped' || t.status === 'rugged' || t.status === 'watching'),
      );
      if (idx === -1) break;
      const [removed] = this.tokens.splice(idx, 1);
      this.simState.delete(removed.id);
      this.seenMints.delete(removed.mint);
    }
    const tokenIds = new Set(this.tokens.map((t) => t.id));
    this.devGraphs = this.devGraphs.filter((g) => tokenIds.has(g.tokenId)).slice(0, MAX_GRAPHS);
    if (this.narratives.length > MAX_NARRATIVES) this.narratives.splice(0, this.narratives.length - MAX_NARRATIVES);
    if (this.trades.length > MAX_TRADES) this.trades.length = MAX_TRADES;
  }

  /** Probe the RPC pool and log endpoint failures / recoveries. */
  private async probeRpc(): Promise<void> {
    if (this.rpcProbing) return;
    this.rpcProbing = true;
    try {
      const before = new Map(this.rpcPool.snapshot().map((e) => [e.url, e.lastError]));
      const after = await this.rpcPool.probeAll();
      for (const entry of after) {
        const prevError = before.get(entry.url) ?? null;
        if (!entry.healthy && entry.lastError && prevError !== entry.lastError) {
          this.log('WARN', 'RPC', `RPC ${entry.host} failed (${entry.lastError}) — rotating to the next endpoint`);
        } else if (entry.healthy && prevError) {
          this.log('INFO', 'RPC', `RPC ${entry.host} recovered (${entry.lastLatencyMs ?? 0}ms · slot ${entry.slot ?? '?'})`);
        }
      }
    } catch {
      // probeAll never throws; this is a safety net
    } finally {
      this.rpcProbing = false;
    }
  }

  /** Poll Telegram for /stats commands and Ignore button taps (best-effort). */
  private pollTelegram(): void {
    const token = this.telegramToken();
    const chatId = this.telegramChatId();
    if (!token || !chatId) return;
    const now = Date.now();
    if (now - this.lastTgPoll < TG_POLL_INTERVAL_MS) return;
    this.lastTgPoll = now;
    void this.tgPoller.poll(token, chatId, {
      stats: () => this.statsMessage(),
      onIgnore: (data) => this.log('ALERT', 'TELEGRAM', `Alert button pressed: ${data.slice(0, 40)}`),
    });
  }

  private tick(): void {
    try {
      this.tickCount += 1;
      this.updateTokens();
      this.managePositions();
      this.updateTracker();
      this.storyTick();
      this.pollFeeds();
      this.pollTelegram();
      if (Date.now() - this.lastRpcProbe > RPC_PROBE_INTERVAL_MS) {
        this.lastRpcProbe = Date.now();
        void this.probeRpc();
      }
      this.prune();
      this.emitState();
    } catch (err) {
      this.log('WARN', 'CORE', `Tick error: ${err instanceof Error ? err.message.slice(0, 100) : 'unknown'}`);
    }
  }
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
