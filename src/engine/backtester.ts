/**
 * HERMES SNIPER OS — Backtest Lab engine.
 *
 * Replays historical OHLCV candles (or built-in scenarios) through the same
 * risk gates, narrative threshold, tiered take-profit and trailing stop rules
 * used by the paper sniper engine, with realistic trading friction:
 *   - configurable slippage (%)
 *   - priority fee per trade (USD)
 *   - entry latency (seconds)
 *
 * Pure TypeScript, no network access. Safe to run from the API server.
 */
import type {
  BacktestCandle,
  BacktestEvent,
  BacktestParams,
  BacktestReport,
  BacktestScenarioId,
  BacktestScenarioInfo,
  BacktestSweepCandidate,
  BacktestSweepResult,
} from '../../shared/types.js';
import { clamp, createRng, randomAddress, round } from './rng.js';

// ── Dataset model ───────────────────────────────────────────────────

export interface DatasetToken {
  mint: string;
  symbol: string;
  name: string;
  narrative: string;
  narrativeMatch: number;
  devTrust: number;
  insiderRisk: number;
  top10HoldersPct: number;
  lpStatus: 'burned' | 'locked' | 'unburned';
  mintAuthorityRevoked: boolean;
  freezeAuthorityRevoked: boolean;
  liquidityUsd: number;
  candles: BacktestCandle[];
}

export const DEFAULT_BACKTEST_PARAMS: BacktestParams = {
  autoFilterThreshold: 72,
  minLiquidityUsd: 15000,
  maxTop10Holders: 35,
  maxInsiderRisk: 45,
  takeProfitX: 2,
  trailingStopPct: 18,
  stopLossPct: 25,
  positionSizeUsd: 250,
  maxOpenPositions: 3,
  slippagePct: 1,
  priorityFeeUsd: 0.05,
  latencySeconds: 2,
  startingBalanceUsd: 10000,
};

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return clamp(n, min, max);
}

export function sanitizeBacktestParams(raw: unknown, base: BacktestParams = DEFAULT_BACKTEST_PARAMS): BacktestParams {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    autoFilterThreshold: Math.round(num(p.autoFilterThreshold, base.autoFilterThreshold, 0, 100)),
    minLiquidityUsd: Math.round(num(p.minLiquidityUsd, base.minLiquidityUsd, 0, 10_000_000)),
    maxTop10Holders: Math.round(num(p.maxTop10Holders, base.maxTop10Holders, 5, 100)),
    maxInsiderRisk: Math.round(num(p.maxInsiderRisk, base.maxInsiderRisk, 0, 100)),
    takeProfitX: round(num(p.takeProfitX, base.takeProfitX, 1.2, 20), 2),
    trailingStopPct: round(num(p.trailingStopPct, base.trailingStopPct, 2, 80), 2),
    stopLossPct: round(num(p.stopLossPct, base.stopLossPct, 2, 90), 2),
    positionSizeUsd: Math.round(num(p.positionSizeUsd, base.positionSizeUsd, 10, 100_000)),
    maxOpenPositions: Math.round(num(p.maxOpenPositions, base.maxOpenPositions, 1, 10)),
    slippagePct: round(num(p.slippagePct, base.slippagePct, 0, 25), 2),
    priorityFeeUsd: round(num(p.priorityFeeUsd, base.priorityFeeUsd, 0, 100), 3),
    latencySeconds: Math.round(num(p.latencySeconds, base.latencySeconds, 0, 600)),
    startingBalanceUsd: Math.round(num(p.startingBalanceUsd, base.startingBalanceUsd, 100, 10_000_000)),
  };
}

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function lowerKeys(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[k.toLowerCase()] = v;
  return out;
}

function pickField(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const v = row[key];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

function parseTs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const asNumber = Number(trimmed);
    if (Number.isFinite(asNumber)) return asNumber < 1e12 ? Math.round(asNumber * 1000) : Math.round(asNumber);
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const OHLCV_TS_KEYS = ['timestamp', 'time', 'ts', 'date', 'opentime', 'open_time', 'starttime'];
const OHLCV_OPEN_KEYS = ['open', 'o', 'openprice', 'open_price'];
const OHLCV_HIGH_KEYS = ['high', 'h', 'highprice', 'high_price'];
const OHLCV_LOW_KEYS = ['low', 'l', 'lowprice', 'low_price'];
const OHLCV_CLOSE_KEYS = ['close', 'c', 'closeprice', 'close_price'];
const OHLCV_VOLUME_KEYS = ['volume', 'vol', 'v', 'basevolume'];
const ADDRESS_KEYS = ['address', 'mint', 'tokenaddress', 'token_address', 'token', 'ca', 'mintaddress', 'mint_address'];

function expandRows(input: unknown): Record<string, unknown>[] {
  let rows: unknown[] = [];
  if (Array.isArray(input)) rows = input;
  else if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of ['candles', 'rows', 'data', 'ohlcv', 'tokens', 'datasets']) {
      if (Array.isArray(obj[key])) {
        rows = obj[key] as unknown[];
        break;
      }
    }
  }
  const flat: Record<string, unknown>[] = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const lower = lowerKeys(row);
    const nestedKey = ['candles', 'ohlcv', 'data'].find((k) => Array.isArray(lower[k]));
    if (nestedKey) {
      const meta = { ...row };
      delete meta[nestedKey];
      delete meta[nestedKey.charAt(0).toUpperCase() + nestedKey.slice(1)];
      for (const c of lower[nestedKey] as unknown[]) {
        if (c && typeof c === 'object') flat.push({ ...meta, ...(c as Record<string, unknown>) });
      }
    } else {
      flat.push(row);
    }
  }
  return flat;
}

function boolField(row: Record<string, unknown>, keys: string[], fallback: boolean): boolean {
  const v = pickField(row, keys);
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true' || s === 'yes' || s === '1') return true;
    if (s === 'false' || s === 'no' || s === '0') return false;
  }
  return fallback;
}

function metaFromRow(lower: Record<string, unknown>, mint: string, ash: number): Omit<DatasetToken, 'candles'> {
  const rng = createRng(ash);
  const symbol = typeof lower.symbol === 'string' && lower.symbol.trim() ? lower.symbol.trim().replace(/^\$/, '').toUpperCase().slice(0, 12) : mint.slice(0, 4).toUpperCase();
  const lpRawValue = pickField(lower, ['lpstatus', 'lp_status', 'lp']);
  const lpRaw = typeof lpRawValue === 'string' ? lpRawValue.toLowerCase() : '';
  return {
    mint,
    symbol,
    name: typeof lower.name === 'string' && lower.name.trim() ? lower.name.trim().slice(0, 36) : `${symbol} Token`,
    narrative: typeof lower.narrative === 'string' && lower.narrative.trim() ? lower.narrative.trim().slice(0, 40) : 'Imported Meme',
    narrativeMatch: Math.round(num(pickField(lower, ['narrativematch', 'narrativescore', 'narrative_score', 'narrative_match']), rng.int(56, 94), 0, 100)),
    devTrust: Math.round(num(pickField(lower, ['devtrust', 'dev_trust', 'devscore']), rng.int(32, 92), 0, 100)),
    insiderRisk: Math.round(num(pickField(lower, ['insiderrisk', 'insider_risk', 'bundlepct']), rng.int(8, 80), 0, 100)),
    top10HoldersPct: Math.round(num(pickField(lower, ['top10holderspct', 'top10', 'topholderspct', 'top_10', 'holders']), rng.int(16, 64), 1, 100)),
    lpStatus: lpRaw === 'burned' || lpRaw === 'locked' || lpRaw === 'unburned' ? lpRaw : rng.pick(['burned', 'burned', 'locked', 'unburned'] as const),
    mintAuthorityRevoked: boolField(lower, ['mintrevoked', 'mintauthorityrevoked', 'mint_authority_revoked', 'mintauthority'], rng.chance(0.78)),
    freezeAuthorityRevoked: boolField(lower, ['freezerevoked', 'freezeauthorityrevoked', 'freeze_authority_revoked', 'freezeauthority'], rng.chance(0.82)),
    liquidityUsd: Math.round(num(pickField(lower, ['liquidityusd', 'liquidity', 'liq']), rng.int(9_000, 95_000), 0, 100_000_000)),
  };
}

/**
 * Parse an OHLCV JSON dataset. Rows need token address (optional if single token),
 * timestamp, open, high, low, close and volume. Accepts seconds or milliseconds.
 * Rows may be a flat array or grouped as { address, candles: [...] } items.
 * When risk metadata (narrativeMatch, insiderRisk, lpStatus, ...) is missing,
 * it is generated deterministically from the token address.
 */
export function parseOhlcvDataset(input: unknown): DatasetToken[] {
  const rows = expandRows(input);
  if (!rows.length) {
    throw new Error('Dataset is empty. Send a JSON array of candles: [{ address, timestamp, open, high, low, close, volume }].');
  }

  const grouped = new Map<string, { metaRow: Record<string, unknown>; candles: BacktestCandle[] }>();
  let valid = 0;
  for (const row of rows) {
    const lower = lowerKeys(row);
    const ts = parseTs(pickField(lower, OHLCV_TS_KEYS));
    const open = Number(pickField(lower, OHLCV_OPEN_KEYS));
    const high = Number(pickField(lower, OHLCV_HIGH_KEYS));
    const low = Number(pickField(lower, OHLCV_LOW_KEYS));
    const close = Number(pickField(lower, OHLCV_CLOSE_KEYS));
    const volume = Number(pickField(lower, OHLCV_VOLUME_KEYS) ?? 0);
    if (ts === null || ![open, high, low, close].every((n) => Number.isFinite(n) && n > 0)) continue;
    const addressRaw = pickField(lower, ADDRESS_KEYS);
    const mint = typeof addressRaw === 'string' && addressRaw.trim() ? addressRaw.trim().slice(0, 64) : 'TOKEN';
    const hi = Math.max(open, high, low, close);
    const lo = Math.min(open, high, low, close);
    let bucket = grouped.get(mint);
    if (!bucket) {
      bucket = { metaRow: lower, candles: [] };
      grouped.set(mint, bucket);
    }
    bucket.candles.push({ timestamp: ts, open, high: hi, low: lo, close, volume: Number.isFinite(volume) && volume > 0 ? volume : 0 });
    valid += 1;
  }
  if (!valid) {
    throw new Error('No valid candles found. Each row needs timestamp, open, high, low, close and volume.');
  }

  const tokens: DatasetToken[] = [];
  for (const [mint, bucket] of grouped) {
    const candles = bucket.candles.sort((a, b) => a.timestamp - b.timestamp);
    // Drop duplicate timestamps so replay stays strictly forward in time.
    const deduped: BacktestCandle[] = [];
    for (const c of candles) {
      if (deduped.length && deduped[deduped.length - 1].timestamp === c.timestamp) deduped[deduped.length - 1] = c;
      else deduped.push(c);
    }
    if (deduped.length < 2) continue;
    tokens.push({ ...metaFromRow(bucket.metaRow, mint, hashString(mint)), candles: deduped });
  }
  if (!tokens.length) throw new Error('Dataset needs at least two candles per token.');
  return tokens;
}

// ── Built-in scenarios ──────────────────────────────────────────────

const roundPrice = (v: number): number => Number(v.toPrecision(8));

interface Waypoint {
  at: number;
  mult: number;
}

function makeCandles(
  seed: number,
  startPrice: number,
  length: number,
  waypoints: Waypoint[],
  opts: { wickPct?: number; baseVolume?: number } = {},
): BacktestCandle[] {
  const rng = createRng(seed);
  const wickPct = opts.wickPct ?? 0.03;
  const baseVolume = opts.baseVolume ?? 35_000;
  const startTs = Date.UTC(2026, 0, 1, 0, 0, 0);
  const wps = [...waypoints].sort((a, b) => a.at - b.at);
  const multAt = (i: number): number => {
    if (i <= wps[0].at) return wps[0].mult;
    for (let k = 1; k < wps.length; k++) {
      if (i <= wps[k].at) {
        const a = wps[k - 1];
        const b = wps[k];
        const t = (i - a.at) / Math.max(1, b.at - a.at);
        return Math.exp(Math.log(a.mult) + (Math.log(b.mult) - Math.log(a.mult)) * t);
      }
    }
    return wps[wps.length - 1].mult;
  };
  const candles: BacktestCandle[] = [];
  let prevClose = startPrice;
  for (let i = 0; i < length; i++) {
    const target = startPrice * multAt(i) * (1 + rng.float(-0.02, 0.02));
    const open = prevClose;
    const close = Math.max(target, startPrice * 0.05);
    const high = Math.max(open, close) * (1 + wickPct * rng.float(0.4, 1.3));
    const low = Math.max(startPrice * 0.01, Math.min(open, close) * (1 - wickPct * rng.float(0.4, 1.3)));
    const move = Math.abs(close / open - 1);
    candles.push({
      timestamp: startTs + i * 60_000,
      open: roundPrice(open),
      high: roundPrice(high),
      low: roundPrice(low),
      close: roundPrice(close),
      volume: Math.round(baseVolume * (0.6 + move * 16 + rng.float(0, 0.4))),
    });
    prevClose = close;
  }
  return candles;
}

function scenarioToken(
  seed: number,
  symbol: string,
  name: string,
  meta: Pick<DatasetToken, 'narrativeMatch' | 'devTrust' | 'insiderRisk' | 'top10HoldersPct' | 'lpStatus' | 'mintAuthorityRevoked' | 'freezeAuthorityRevoked' | 'liquidityUsd'>,
  startPrice: number,
  length: number,
  waypoints: Waypoint[],
  narrative = 'Viral Narrative',
): DatasetToken {
  const rng = createRng(seed);
  return {
    mint: randomAddress(rng),
    symbol,
    name,
    narrative,
    ...meta,
    candles: makeCandles(seed * 7919, startPrice, length, waypoints),
  };
}

const CLEAN_GATES = {
  lpStatus: 'burned' as const,
  mintAuthorityRevoked: true,
  freezeAuthorityRevoked: true,
  top10HoldersPct: 24,
  insiderRisk: 18,
};

function buildScenarios(): Record<BacktestScenarioId, { label: string; description: string; tokens: DatasetToken[] }> {
  return {
    'viral-runner': {
      label: '10x Viral Narrative Runner',
      description: 'Clean launches riding a strong narrative. One 10x runner, one 3x mover and two launches that fail the filters.',
      tokens: [
        scenarioToken(
          101,
          'VIRAL',
          'Viral Runner',
          { ...CLEAN_GATES, narrativeMatch: 88, devTrust: 84, liquidityUsd: 62_000 },
          0.0002,
          150,
          [
            { at: 0, mult: 1 },
            { at: 20, mult: 2.1 },
            { at: 32, mult: 1.65 },
            { at: 62, mult: 4.8 },
            { at: 72, mult: 3.9 },
            { at: 100, mult: 9.5 },
            { at: 149, mult: 12 },
          ],
          'AI Agents',
        ),
        scenarioToken(
          102,
          'RKT',
          'Rocket Cat',
          { ...CLEAN_GATES, narrativeMatch: 79, devTrust: 72, insiderRisk: 26, liquidityUsd: 41_000 },
          0.0009,
          150,
          [
            { at: 0, mult: 1 },
            { at: 28, mult: 2.6 },
            { at: 42, mult: 1.8 },
            { at: 70, mult: 3.1 },
            { at: 95, mult: 1.2 },
            { at: 149, mult: 1.5 },
          ],
          'Cat Season',
        ),
        scenarioToken(
          103,
          'LATE',
          'Late Entry',
          { ...CLEAN_GATES, narrativeMatch: 64, devTrust: 70, liquidityUsd: 30_000 },
          0.0005,
          120,
          [
            { at: 0, mult: 1 },
            { at: 25, mult: 1.4 },
            { at: 119, mult: 2.2 },
          ],
          'Slow Meta',
        ),
        scenarioToken(
          104,
          'RUGX',
          'Rug Example',
          { narrativeMatch: 90, devTrust: 22, insiderRisk: 74, top10HoldersPct: 58, lpStatus: 'unburned', mintAuthorityRevoked: false, freezeAuthorityRevoked: true, liquidityUsd: 8_000 },
          0.0004,
          120,
          [
            { at: 0, mult: 1 },
            { at: 8, mult: 1.5 },
            { at: 14, mult: 0.12 },
            { at: 119, mult: 0.05 },
          ],
          'AI Agents',
        ),
      ],
    },
    'slow-rug': {
      label: 'Slow Rug / Liquidity Drain',
      description: 'Liquidity bleeds out over an hour. One obvious rug is filtered, one clean-looking token bleeds into the stop loss.',
      tokens: [
        scenarioToken(
          201,
          'DRIP',
          'Slow Drip',
          { ...CLEAN_GATES, narrativeMatch: 80, devTrust: 62, insiderRisk: 30, liquidityUsd: 22_000 },
          0.0007,
          150,
          [
            { at: 0, mult: 1 },
            { at: 15, mult: 1.18 },
            { at: 45, mult: 0.85 },
            { at: 80, mult: 0.55 },
            { at: 115, mult: 0.2 },
            { at: 149, mult: 0.05 },
          ],
          'DeFi Yield',
        ),
        scenarioToken(
          202,
          'CLEAN',
          'Clean Exit',
          { ...CLEAN_GATES, narrativeMatch: 85, devTrust: 80, liquidityUsd: 45_000 },
          0.0003,
          150,
          [
            { at: 0, mult: 1 },
            { at: 28, mult: 1.52 },
            { at: 60, mult: 1.22 },
            { at: 95, mult: 1.9 },
            { at: 120, mult: 0.82 },
            { at: 149, mult: 0.9 },
          ],
          'Meme Rotation',
        ),
        scenarioToken(
          203,
          'RUGME',
          'Rug Me',
          { narrativeMatch: 86, devTrust: 18, insiderRisk: 66, top10HoldersPct: 61, lpStatus: 'locked', mintAuthorityRevoked: true, freezeAuthorityRevoked: false, liquidityUsd: 18_000 },
          0.0006,
          120,
          [
            { at: 0, mult: 1 },
            { at: 18, mult: 1.35 },
            { at: 26, mult: 0.09 },
            { at: 119, mult: 0.04 },
          ],
          'Meme Rotation',
        ),
      ],
    },
    'dev-bundle': {
      label: 'Dev Bundle Dump',
      description: 'A bundled dev wallet dumps after the first push. Clean launches TP into the dump; risky launches are filtered.',
      tokens: [
        scenarioToken(
          301,
          'BNDL',
          'Bundle Dump',
          { narrativeMatch: 91, devTrust: 15, insiderRisk: 82, top10HoldersPct: 48, lpStatus: 'locked', mintAuthorityRevoked: false, freezeAuthorityRevoked: true, liquidityUsd: 9_000 },
          0.0005,
          150,
          [
            { at: 0, mult: 1 },
            { at: 12, mult: 1.9 },
            { at: 22, mult: 0.15 },
            { at: 149, mult: 0.06 },
          ],
          'Streamer Meta',
        ),
        scenarioToken(
          302,
          'SNPR',
          'Sniper Print',
          { ...CLEAN_GATES, narrativeMatch: 86, devTrust: 78, insiderRisk: 22, liquidityUsd: 48_000 },
          0.0004,
          150,
          [
            { at: 0, mult: 1 },
            { at: 18, mult: 2.5 },
            { at: 30, mult: 0.45 },
            { at: 60, mult: 0.7 },
            { at: 149, mult: 0.35 },
          ],
          'Streamer Meta',
        ),
        scenarioToken(
          303,
          'STEADY',
          'Steady Grind',
          { ...CLEAN_GATES, narrativeMatch: 78, devTrust: 74, insiderRisk: 24, liquidityUsd: 36_000 },
          0.0008,
          150,
          [
            { at: 0, mult: 1 },
            { at: 35, mult: 1.28 },
            { at: 70, mult: 1.08 },
            { at: 110, mult: 0.95 },
            { at: 149, mult: 0.9 },
          ],
          'Slow Meta',
        ),
      ],
    },
    'cto-bounce': {
      label: 'CTO Retracement Bounce',
      description: 'Community takeover: a shallow retracement holds above the stop, then the token bounces hard with tiered take-profits.',
      tokens: [
        scenarioToken(
          401,
          'CTO',
          'CTO Bounce',
          { ...CLEAN_GATES, narrativeMatch: 83, devTrust: 76, insiderRisk: 24, liquidityUsd: 44_000 },
          0.0006,
          150,
          [
            { at: 0, mult: 1 },
            { at: 10, mult: 0.83 },
            { at: 18, mult: 0.92 },
            { at: 42, mult: 1.85 },
            { at: 56, mult: 3.1 },
            { at: 68, mult: 2.4 },
            { at: 92, mult: 5.4 },
            { at: 108, mult: 4.2 },
            { at: 130, mult: 6.5 },
            { at: 149, mult: 7.2 },
          ],
          'CTO Revival',
        ),
        scenarioToken(
          402,
          'REVIVE',
          'Revive Coin',
          { ...CLEAN_GATES, narrativeMatch: 76, devTrust: 68, insiderRisk: 28, liquidityUsd: 32_000 },
          0.0005,
          150,
          [
            { at: 0, mult: 1 },
            { at: 16, mult: 1.4 },
            { at: 34, mult: 2.2 },
            { at: 60, mult: 1.5 },
            { at: 90, mult: 0.95 },
            { at: 149, mult: 0.7 },
          ],
          'CTO Revival',
        ),
        scenarioToken(
          403,
          'LOWV',
          'Low Volume',
          { ...CLEAN_GATES, narrativeMatch: 58, devTrust: 70, liquidityUsd: 28_000 },
          0.0003,
          120,
          [
            { at: 0, mult: 1 },
            { at: 30, mult: 3.5 },
            { at: 119, mult: 2.2 },
          ],
          'CTO Revival',
        ),
      ],
    },
  };
}

const SCENARIOS = buildScenarios();

export function getScenarioInfos(): BacktestScenarioInfo[] {
  return (Object.keys(SCENARIOS) as BacktestScenarioId[]).map((id) => {
    const s = SCENARIOS[id];
    return {
      id,
      label: s.label,
      description: s.description,
      tokens: s.tokens.length,
      candles: s.tokens.reduce((sum, t) => sum + t.candles.length, 0),
    };
  });
}

// ── Replay ──────────────────────────────────────────────────────────

interface OpenPosition {
  entryPrice: number;
  remaining: number;
  amountUsd: number;
  costUsd: number;
  realizedUsd: number;
  highWaterMark: number;
  nextTier: number;
  openedAt: number;
  fillTs: number;
}

interface TokenState {
  index: number;
  token: DatasetToken;
  evaluated: boolean;
  pendingEntryAt: number | null;
  position: OpenPosition | null;
  lastClose: number;
}

interface GateResult {
  passed: boolean;
  failures: string[];
  rugRisk: boolean;
}

function evaluateGates(token: DatasetToken, params: BacktestParams): GateResult {
  const riskFailures: string[] = [];
  if (!token.mintAuthorityRevoked) riskFailures.push('mint authority active');
  if (!token.freezeAuthorityRevoked) riskFailures.push('freeze authority active');
  if (token.top10HoldersPct > params.maxTop10Holders) riskFailures.push(`top 10 ${token.top10HoldersPct}% > ${params.maxTop10Holders}%`);
  if (token.lpStatus === 'unburned') riskFailures.push('LP unburned');
  if (token.insiderRisk > params.maxInsiderRisk) riskFailures.push(`insider ${token.insiderRisk} > ${params.maxInsiderRisk}`);
  if (token.liquidityUsd < params.minLiquidityUsd) riskFailures.push(`liquidity below $${params.minLiquidityUsd}`);
  const failures = [...riskFailures];
  if (token.narrativeMatch < params.autoFilterThreshold) {
    failures.push(`narrative ${token.narrativeMatch}% < ${params.autoFilterThreshold}%`);
  }
  return { passed: failures.length === 0, failures, rugRisk: riskFailures.length > 0 };
}

function usd(value: number): string {
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

/** Replay one dataset through the Hermes rules. Deterministic for a given input + params. */
export function simulateBacktest(
  tokens: DatasetToken[],
  rawParams: unknown,
  meta: { scenario: BacktestScenarioId | 'custom'; label: string },
): BacktestReport {
  const params = sanitizeBacktestParams(rawParams);
  const slip = params.slippagePct / 100;
  const fee = params.priorityFeeUsd;
  const startingBalance = params.startingBalanceUsd;
  let cash = startingBalance;

  const states: TokenState[] = tokens.map((token, index) => ({
    index,
    token,
    evaluated: false,
    pendingEntryAt: null,
    position: null,
    lastClose: token.candles[token.candles.length - 1]?.close ?? 0,
  }));

  // Global timeline of every candle, ordered by time (then token order).
  const timeline: Array<{ ts: number; stateIndex: number; candle: BacktestCandle; candleIndex: number }> = [];
  for (const state of states) {
    state.token.candles.forEach((candle, candleIndex) => {
      timeline.push({ ts: candle.timestamp, stateIndex: state.index, candle, candleIndex });
    });
  }
  timeline.sort((a, b) => a.ts - b.ts || a.stateIndex - b.stateIndex || a.candleIndex - b.candleIndex);

  const events: BacktestEvent[] = [];
  const trades: Array<{ pnlUsd: number }> = [];
  const tiers = [params.takeProfitX, params.takeProfitX + 1, params.takeProfitX + 3];
  const tierFractions = [0.5, 0.5, 1];

  let rugsAvoided = 0;
  let skipped = 0;

  const pushEvent = (event: BacktestEvent): void => {
    if (events.length < 500) events.push(event);
  };

  const finishPosition = (
    state: TokenState,
    exitPrice: number,
    ts: number,
    reason: string,
  ): void => {
    const pos = state.position;
    if (!pos) return;
    const proceeds = Math.max(0, pos.remaining * exitPrice * (1 - slip) - fee);
    cash += proceeds;
    pos.realizedUsd += proceeds;
    pos.remaining = 0;
    const pnlUsd = round(pos.realizedUsd - pos.costUsd, 2);
    const pnlPct = round((pnlUsd / pos.amountUsd) * 100, 2);
    trades.push({ pnlUsd });
    pushEvent({
      ts,
      mint: state.token.mint,
      symbol: state.token.symbol,
      type: 'exit',
      price: exitPrice,
      pnlUsd,
      pnlPct,
      reason,
    });
    state.position = null;
  };

  let timelineIndex = 0;
  const equityCurve: Array<{ ts: number; equity: number }> = [];
  let peakEquity = startingBalance;
  let maxDrawdownPct = 0;

  const recordEquity = (ts: number): void => {
    let equity = cash;
    for (const state of states) {
      if (state.position) equity += state.position.remaining * state.lastClose;
    }
    equity = round(equity, 2);
    peakEquity = Math.max(peakEquity, equity);
    if (peakEquity > 0) maxDrawdownPct = Math.max(maxDrawdownPct, ((peakEquity - equity) / peakEquity) * 100);
    equityCurve.push({ ts, equity });
  };

  // Group timeline by timestamp so equity is sampled once per bar.
  let cursor = 0;
  while (cursor < timeline.length) {
    const groupTs = timeline[cursor].ts;
    while (cursor < timeline.length && timeline[cursor].ts === groupTs) {
      const item = timeline[cursor];
      timelineIndex += 1;
      const state = states[item.stateIndex];
      const candle = item.candle;
      state.lastClose = candle.close;

      if (!state.evaluated) {
        state.evaluated = true;
        const gates = evaluateGates(state.token, params);
        if (!gates.passed) {
          skipped += 1;
          if (gates.rugRisk) rugsAvoided += 1;
          pushEvent({
            ts: candle.timestamp,
            mint: state.token.mint,
            symbol: state.token.symbol,
            type: 'skip',
            price: candle.open,
            reason: `${gates.rugRisk ? 'Rug filtered: ' : 'Filtered: '}${gates.failures.join(', ')}`,
          });
          cursor += 1;
          continue;
        }
        if (states.filter((s) => s.position).length >= params.maxOpenPositions) {
          skipped += 1;
          pushEvent({
            ts: candle.timestamp,
            mint: state.token.mint,
            symbol: state.token.symbol,
            type: 'skip',
            price: candle.open,
            reason: `Max open positions (${params.maxOpenPositions}) reached`,
          });
          cursor += 1;
          continue;
        }
        if (cash < params.positionSizeUsd + fee) {
          skipped += 1;
          pushEvent({
            ts: candle.timestamp,
            mint: state.token.mint,
            symbol: state.token.symbol,
            type: 'skip',
            price: candle.open,
            reason: 'Insufficient paper cash',
          });
          cursor += 1;
          continue;
        }
        state.pendingEntryAt = candle.timestamp + params.latencySeconds * 1000;
        pushEvent({
          ts: candle.timestamp,
          mint: state.token.mint,
          symbol: state.token.symbol,
          type: 'entry',
          price: candle.open,
          reason: `Bought: passed all risk gates · narrative ${state.token.narrativeMatch}% · dev trust ${state.token.devTrust} · insider ${state.token.insiderRisk}/100 · liq ${usd(state.token.liquidityUsd)} · entry after ${params.latencySeconds}s latency`,
        });
        cursor += 1;
        continue;
      }

      if (!state.position && state.pendingEntryAt !== null && candle.timestamp >= state.pendingEntryAt) {
        if (states.filter((s) => s.position).length < params.maxOpenPositions && cash >= params.positionSizeUsd + fee) {
          const fillPrice = candle.open * (1 + slip);
          const amountUsd = params.positionSizeUsd;
          const tokensBought = amountUsd / fillPrice;
          cash -= amountUsd + fee;
          state.position = {
            entryPrice: fillPrice,
            remaining: tokensBought,
            amountUsd,
            costUsd: amountUsd + fee,
            realizedUsd: 0,
            highWaterMark: fillPrice,
            nextTier: 0,
            openedAt: candle.timestamp,
            fillTs: candle.timestamp,
          };
          state.pendingEntryAt = null;
        } else {
          state.pendingEntryAt = null;
          skipped += 1;
          pushEvent({
            ts: candle.timestamp,
            mint: state.token.mint,
            symbol: state.token.symbol,
            type: 'skip',
            price: candle.open,
            reason: 'Entry skipped: max open positions or cash limit reached during latency',
          });
        }
        cursor += 1;
        continue;
      }

      const pos = state.position;
      if (pos && candle.timestamp > pos.fillTs) {
        pos.highWaterMark = Math.max(pos.highWaterMark, candle.high);
        const hardStop = pos.entryPrice * (1 - params.stopLossPct / 100);
        const trailStop = pos.highWaterMark * (1 - params.trailingStopPct / 100);
        const stopPrice = Math.max(hardStop, trailStop);

        if (candle.low <= stopPrice) {
          const trailed = pos.highWaterMark > pos.entryPrice * 1.03;
          finishPosition(state, stopPrice * (1 - slip), candle.timestamp, trailed ? `Trailing stop (${params.trailingStopPct}% off high)` : `Stop loss (-${params.stopLossPct}%)`);
        } else {
          while (pos.nextTier < tiers.length && candle.high >= pos.entryPrice * tiers[pos.nextTier]) {
            const tierPrice = pos.entryPrice * tiers[pos.nextTier];
            const fraction = tierFractions[pos.nextTier];
            const sellTokens = pos.nextTier === tiers.length - 1 ? pos.remaining : pos.remaining * fraction;
            const proceeds = Math.max(0, sellTokens * tierPrice * (1 - slip) - fee);
            cash += proceeds;
            pos.realizedUsd += proceeds;
            pos.remaining -= sellTokens;
            pos.nextTier += 1;
            pushEvent({
              ts: candle.timestamp,
              mint: state.token.mint,
              symbol: state.token.symbol,
              type: 'tp',
              price: tierPrice,
              reason: `Take profit ${tiers[pos.nextTier - 1]}x · sold ${(fraction * 100).toFixed(0)}% of remaining`,
            });
            if (pos.remaining <= 1e-12) {
              const pnlUsd = round(pos.realizedUsd - pos.costUsd, 2);
              trades.push({ pnlUsd });
              pushEvent({
                ts: candle.timestamp,
                mint: state.token.mint,
                symbol: state.token.symbol,
                type: 'exit',
                price: tierPrice,
                pnlUsd,
                pnlPct: round((pnlUsd / pos.amountUsd) * 100, 2),
                reason: 'Final take profit tier hit',
              });
              state.position = null;
              break;
            }
          }
        }
      }
      cursor += 1;
    }
    recordEquity(groupTs);
  }

  // Close anything still open at the last known close.
  const lastTs = timeline.length ? timeline[timeline.length - 1].ts : Date.now();
  for (const state of states) {
    if (state.position) finishPosition(state, state.lastClose * (1 - slip), lastTs, 'End of data');
  }
  recordEquity(lastTs);

  const wins = trades.filter((t) => t.pnlUsd > 0).length;
  const losses = trades.length - wins;
  const grossProfit = trades.filter((t) => t.pnlUsd > 0).reduce((s, t) => s + t.pnlUsd, 0);
  const grossLoss = trades.filter((t) => t.pnlUsd <= 0).reduce((s, t) => s + Math.abs(t.pnlUsd), 0);
  const finalEquity = round(cash, 2);
  const totalRoiPct = round(((finalEquity - startingBalance) / startingBalance) * 100, 2);

  // Keep the payload small: downsample the curve to ~300 points.
  const maxPoints = 300;
  const stride = Math.max(1, Math.ceil(equityCurve.length / maxPoints));
  const curve = equityCurve.filter((_, i) => i % stride === 0 || i === equityCurve.length - 1).map((p) => ({ ts: p.ts, equity: p.equity }));

  return {
    scenario: meta.scenario,
    label: meta.label,
    params,
    tokensReplayed: tokens.length,
    candlesReplayed: timelineIndex,
    totalTrades: trades.length,
    wins,
    losses,
    winRatePct: trades.length ? round((wins / trades.length) * 100, 1) : 0,
    totalRoiPct,
    maxDrawdownPct: round(maxDrawdownPct, 2),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 2) : grossProfit > 0 ? 99 : 0,
    rugsAvoided,
    skipped,
    finalEquityUsd: finalEquity,
    equityCurve: curve,
    events,
  };
}

export interface BacktestInput {
  scenario?: string;
  dataset?: unknown;
  datasetName?: string;
  params?: unknown;
}

function resolveDataset(input: BacktestInput): { tokens: DatasetToken[]; scenario: BacktestScenarioId | 'custom'; label: string; baseParams: BacktestParams } {
  if (input.dataset !== undefined && input.dataset !== null) {
    // Allow a pasted JSON string as well as an already-parsed array.
    let dataset: unknown = input.dataset;
    if (typeof dataset === 'string') {
      try {
        dataset = JSON.parse(dataset);
      } catch {
        throw new Error('Dataset is not valid JSON.');
      }
    }
    const tokens = parseOhlcvDataset(dataset);
    return { tokens, scenario: 'custom', label: input.datasetName?.slice(0, 60) || 'Custom dataset', baseParams: DEFAULT_BACKTEST_PARAMS };
  }
  const id = (input.scenario ?? 'viral-runner') as BacktestScenarioId;
  const scenario = SCENARIOS[id];
  if (!scenario) {
    throw new Error(`Unknown scenario "${String(input.scenario)}". Use: ${Object.keys(SCENARIOS).join(', ')}.`);
  }
  return { tokens: scenario.tokens, scenario: id, label: scenario.label, baseParams: DEFAULT_BACKTEST_PARAMS };
}

export function runBacktest(input: BacktestInput = {}): BacktestReport {
  const { tokens, scenario, label, baseParams } = resolveDataset(input);
  const params = sanitizeBacktestParams(input.params, baseParams);
  return simulateBacktest(tokens, params, { scenario, label });
}

/**
 * Auto-Learn / parameter sweep.
 * Tests stop-loss x take-profit x trailing-stop x narrative-threshold combinations
 * on the dataset and recommends the settings with the highest win rate
 * (ties broken by ROI, profit factor and lower drawdown).
 */
export function sweepBacktest(input: BacktestInput = {}): BacktestSweepResult {
  const { tokens, scenario, label, baseParams } = resolveDataset(input);
  const base = sanitizeBacktestParams(input.params, baseParams);
  const thresholds = [65, 72, 80];
  const stopLosses = [15, 25, 35];
  const takeProfits = [1.8, 2.5, 3];
  const trails = [12, 18, 25];

  const candidates: BacktestSweepCandidate[] = [];
  let evaluated = 0;
  for (const autoFilterThreshold of thresholds) {
    for (const stopLossPct of stopLosses) {
      for (const takeProfitX of takeProfits) {
        for (const trailingStopPct of trails) {
          const params: BacktestParams = { ...base, autoFilterThreshold, stopLossPct, takeProfitX, trailingStopPct };
          const report = simulateBacktest(tokens, params, { scenario, label });
          evaluated += 1;
          candidates.push({
            params: { autoFilterThreshold, stopLossPct, takeProfitX, trailingStopPct },
            totalTrades: report.totalTrades,
            winRatePct: report.winRatePct,
            totalRoiPct: report.totalRoiPct,
            maxDrawdownPct: report.maxDrawdownPct,
            profitFactor: report.profitFactor,
          });
        }
      }
    }
  }

  candidates.sort(
    (a, b) =>
      b.winRatePct - a.winRatePct ||
      b.totalRoiPct - a.totalRoiPct ||
      b.profitFactor - a.profitFactor ||
      a.maxDrawdownPct - b.maxDrawdownPct,
  );
  const top: BacktestSweepCandidate[] = [];
  // Keep the list readable: one entry per distinct parameter set (all are distinct here).
  for (const c of candidates) {
    if (top.length >= 12) break;
    top.push(c);
  }
  return { best: top[0] ?? null, candidates: top, evaluated };
}
