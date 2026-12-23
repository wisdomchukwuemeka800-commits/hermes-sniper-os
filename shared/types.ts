/**
 * Shared contracts between the HERMES backend engine and the React dashboard.
 * No Node-only types are allowed here.
 */

export type SourceKind = 'x' | 'news' | 'telegram' | 'webhook';
export type StrategyId = 'first-block' | 'smart-copytrade' | 'cto-dip';
export type FundingKind = 'cex' | 'mixer' | 'insider-cluster' | 'smart-money' | 'fresh' | 'unknown';
export type TokenStatus = 'new' | 'watching' | 'sniped' | 'skipped' | 'expired' | 'rugged';
export type LogLevel = 'INFO' | 'SCAN' | 'AI' | 'SNIPE' | 'RISK' | 'ALERT' | 'WARN' | 'EXIT';

export interface Narrative {
  id: string;
  headline: string;
  summary: string;
  source: SourceKind;
  sourceName: string;
  url?: string;
  keywords: string[];
  tickers: string[];
  narrativeName: string;
  /** 0 (bearish) … 100 (euphoric) */
  sentiment: number;
  /** words / minute across tracked feeds */
  velocity: number;
  matchedSymbols: string[];
  createdAt: number;
  model: string;
  simulated: boolean;
}

export interface FundingOrigin {
  address: string;
  kind: FundingKind;
  label: string;
  amountSol: number;
  fundedAt: number;
}

export interface SniperWallet {
  address: string;
  label: string;
  fundingOrigin: string;
  blocksAfterLaunch?: number;
  buyUsd: number;
  pnlPct: number;
  tags: string[];
}

export interface DevProfile {
  address: string;
  launches: number;
  /** 0-100 */
  rugRate: number;
  dexPaid: boolean;
  /** 0-100 */
  ctoLikelihood: number;
  /** 0-100 */
  trustScore: number;
}

export interface DevGraph {
  id: string;
  tokenId: string;
  tokenSymbol: string;
  tokenName: string;
  mint: string;
  createdAt: number;
  dev: DevProfile;
  funding: FundingOrigin;
  snipers: SniperWallet[];
  clusterFlag: boolean;
  clusterScore: number;
  first5BlockBuys: number;
  relationshipTags: string[];
  simulated: boolean;
}

export interface RiskGate {
  key: 'mint' | 'freeze' | 'top10' | 'lp' | 'social' | 'insiders';
  label: string;
  passed: boolean;
  detail: string;
}

export interface TokenCandidate {
  id: string;
  name: string;
  symbol: string;
  mint: string;
  chain: string;
  dex: string;
  pairUrl?: string;
  launchedAt: number;
  detectedAt: number;
  ageSeconds: number;
  blockAge: number;
  priceUsd: number;
  launchPriceUsd: number;
  priceChangePct: number;
  marketCapUsd: number;
  liquidityUsd: number;
  volumeUsd: number;
  narrativeId?: string;
  narrativeName: string;
  /** 0-100 */
  narrativeMatch: number;
  dev: DevProfile;
  funding: FundingOrigin;
  fundingTag: string;
  /** 0-100 */
  insiderRisk: number;
  clusterFlag: boolean;
  clusterScore: number;
  clusterWallets: number;
  top10HoldersPct: number;
  lpStatus: 'burned' | 'locked' | 'unburned';
  mintAuthorityRevoked: boolean;
  freezeAuthorityRevoked: boolean;
  gates: RiskGate[];
  /** 0-100 overall safety score */
  riskScore: number;
  status: TokenStatus;
  skipReason?: string;
  strategy?: StrategyId;
  source: string;
  simulated: boolean;
}

export interface Position {
  id: string;
  tokenId: string;
  symbol: string;
  name: string;
  mint: string;
  strategy: StrategyId;
  mode: 'paper';
  entryPrice: number;
  currentPrice: number;
  amountUsd: number;
  tokens: number;
  highWaterMark: number;
  takeProfitPrice: number;
  stopPrice: number;
  trailingStopPct: number;
  stopLossPct: number;
  unrealizedPct: number;
  pnlUsd: number;
  openedAt: number;
  status: 'open';
  narrativeMatch: number;
  devTrust: number;
  insiderRisk: number;
  slippageBps: number;
  priorityFeeLamports: number;
  jitterMs: number;
  rpcLabel: string;
  mevProtected: boolean;
  simulated: boolean;
}

export interface Trade {
  id: string;
  tokenId: string;
  symbol: string;
  name: string;
  mint: string;
  strategy: StrategyId;
  mode: 'paper';
  entryPrice: number;
  exitPrice: number;
  amountUsd: number;
  pnlUsd: number;
  pnlPct: number;
  openedAt: number;
  closedAt: number;
  exitReason: string;
  narrativeMatch: number;
  simulated: boolean;
}

export type DeliveryStatus = 'sent' | 'simulated' | 'failed';

export interface AlertRecord {
  id: string;
  ts: number;
  kind: 'snipe' | 'exit' | 'test';
  symbol: string;
  text: string;
  delivery: DeliveryStatus;
  error?: string;
}

export interface LogEntry {
  id: number;
  ts: number;
  level: LogLevel;
  module: string;
  message: string;
}

export interface EngineConfig {
  paperMode: boolean;
  /** 0-100 minimum narrative match score required to enter */
  autoFilterThreshold: number;
  minLiquidityUsd: number;
  /** max allowed top-10 holder concentration in % */
  maxTop10Holders: number;
  /** max allowed insider risk 0-100 */
  maxInsiderRisk: number;
  takeProfitX: number;
  trailingStopPct: number;
  stopLossPct: number;
  positionSizeUsd: number;
  maxOpenPositions: number;
  slippageMode: 'dynamic' | 'fixed';
  baseSlippageBps: number;
  maxSlippageBps: number;
  priorityFeeMode: 'low' | 'medium' | 'high' | 'dynamic';
  maxPriorityFeeLamports: number;
  jitterMinMs: number;
  jitterMaxMs: number;
  rpcEndpoints: string[];
  rpcRotation: boolean;
  antiMev: boolean;
  bundleCheck: boolean;
  strategies: Record<StrategyId, boolean>;
  liveData: boolean;
}

export type SecretSource = 'env' | 'session' | null;

export interface PublicConfig extends EngineConfig {
  aiConfigured: boolean;
  aiSource: SecretSource;
  aiKeyMask: string;
  aiModel: string;
  /** Hostname of the AI base URL (never the full URL, which may contain a key). */
  aiProviderHost: string;
  telegramConfigured: boolean;
  telegramSource: SecretSource;
  telegramTokenMask: string;
  telegramChatIdSet: boolean;
  paperBalanceUsd: number;
  liveBlockedReason: string | null;
}

export interface EngineStats {
  paperBalanceUsd: number;
  cashUsd: number;
  equityUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  wins: number;
  losses: number;
  winRate: number;
  openPositions: number;
  closedTrades: number;
  tokensScanned: number;
  sniped: number;
  skipped: number;
  liveBlocked: number;
  alertsSent: number;
  narrativesSeen: number;
  rugPulls: number;
}

// ── Paper-trade performance tracker ────────────────────────────────
export interface TrackerEntry {
  id: string;
  mint: string;
  symbol: string;
  alertedAt: number;
  entryPrice: number;
  entryMcUsd: number;
  supply: number;
  lastPrice: number;
  lastMcUsd: number;
  status: 'pending' | 'tracking' | 'complete';
  price15m?: number;
  mc15m?: number;
  change15mPct?: number;
  price1h?: number;
  mc1h?: number;
  change1hPct?: number;
}

export interface TrackerStats {
  totalAlerts: number;
  evaluated: number;
  wins: number;
  winRatePct: number;
  topMover: { symbol: string; mint: string; changePct: number; window: '15m' | '1h' } | null;
}

// ── Backtest Lab ───────────────────────────────────────────────────
export interface BacktestCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type BacktestScenarioId = 'viral-runner' | 'slow-rug' | 'dev-bundle' | 'cto-bounce';

export interface BacktestScenarioInfo {
  id: BacktestScenarioId;
  label: string;
  description: string;
  tokens: number;
  candles: number;
}

export interface BacktestParams {
  autoFilterThreshold: number;
  minLiquidityUsd: number;
  maxTop10Holders: number;
  maxInsiderRisk: number;
  takeProfitX: number;
  trailingStopPct: number;
  stopLossPct: number;
  positionSizeUsd: number;
  maxOpenPositions: number;
  slippagePct: number;
  priorityFeeUsd: number;
  latencySeconds: number;
  startingBalanceUsd: number;
}

export interface BacktestEvent {
  ts: number;
  mint: string;
  symbol: string;
  type: 'entry' | 'skip' | 'tp' | 'exit';
  price: number;
  pnlPct?: number;
  pnlUsd?: number;
  reason: string;
}

export interface BacktestReport {
  scenario: BacktestScenarioId | 'custom';
  label: string;
  params: BacktestParams;
  tokensReplayed: number;
  candlesReplayed: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  totalRoiPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  rugsAvoided: number;
  skipped: number;
  finalEquityUsd: number;
  equityCurve: Array<{ ts: number; equity: number }>;
  events: BacktestEvent[];
}

export type BacktestSweepParams = Pick<
  BacktestParams,
  'autoFilterThreshold' | 'stopLossPct' | 'takeProfitX' | 'trailingStopPct'
>;

export interface BacktestSweepCandidate {
  params: BacktestSweepParams;
  totalTrades: number;
  winRatePct: number;
  totalRoiPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
}

export interface BacktestSweepResult {
  best: BacktestSweepCandidate | null;
  candidates: BacktestSweepCandidate[];
  evaluated: number;
}

export interface BacktestRequest {
  scenario?: BacktestScenarioId;
  dataset?: unknown;
  datasetName?: string;
  params?: Partial<BacktestParams>;
}

export interface EngineState {
  serverTime: number;
  engine: {
    running: boolean;
    paperMode: boolean;
    tick: number;
    tickMs: number;
    aiProvider: 'ai' | 'heuristic-fallback';
    aiModel: string;
    feedMode: 'simulated' | 'dexscreener';
  };
  config: PublicConfig;
  stats: EngineStats;
  tokens: TokenCandidate[];
  narratives: Narrative[];
  walletGraph: DevGraph[];
  positions: Position[];
  trades: Trade[];
  logs: LogEntry[];
  alerts: AlertRecord[];
  tracker: { entries: TrackerEntry[]; summary: TrackerStats };
}

export interface NarrativeIngestRequest {
  text: string;
  source?: SourceKind;
  sourceName?: string;
  url?: string;
}

export interface IngestResult {
  ok: boolean;
  narrative?: Narrative;
  matchedSymbols?: string[];
  spawnedSymbol?: string | null;
  error?: string;
}

export interface ConfigPatch extends Partial<Omit<EngineConfig, 'strategies'>> {
  strategies?: Partial<Record<StrategyId, boolean>>;
}

export interface KeysPatch {
  aiApiKey?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
}

export interface TweetIngestResult {
  ok: boolean;
  received: number;
  ingested: number;
  duplicates: number;
  invalid: number;
  results: Array<{ id: string; matchedSymbols: string[]; spawnedSymbol: string | null }>;
  error?: string;
}

export const STRATEGY_LABELS: Record<StrategyId, string> = {
  'first-block': 'First-Block Narrative Snipe',
  'smart-copytrade': 'Smart-Wallet Copytrade',
  'cto-dip': 'Retracement / CTO Dip Entry',
};

export const STRATEGY_SHORT: Record<StrategyId, string> = {
  'first-block': 'FIRST-BLOCK',
  'smart-copytrade': 'COPYTRADE',
  'cto-dip': 'CTO DIP',
};
