import type { ConfigPatch, EngineConfig, SecretSource } from '../../shared/types.js';
import { clamp } from './rng.js';
import { PUBLIC_SOLANA_RPCS } from './rpcPool.js';

export interface RuntimeSecrets {
  aiApiKey?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
}

export const PUBLIC_SOLANA_RPC = 'https://api.mainnet-beta.solana.com';

export const LIVE_BLOCKED_REASON =
  'Live execution is locked in this build: it needs a server-side signer adapter. Paper mode is used instead.';

export function envString(name: string): string | undefined {
  const raw = process.env[name];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length ? trimmed : undefined;
}

export function envNumber(name: string, fallback: number): number {
  const raw = envString(name);
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function loadEnvSecrets(): RuntimeSecrets {
  return {
    aiApiKey: envString('AI_API_KEY'),
    telegramBotToken: envString('TELEGRAM_BOT_TOKEN'),
    telegramChatId: envString('TELEGRAM_CHAT_ID'),
  };
}

const RPC_URL_RE = /^(https?|wss?):\/\/[^\s]+$/i;

/**
 * RPC pool for routing. User endpoints come first, then the free keyless
 * PublicNode / Solana Foundation endpoints as automatic fallbacks.
 */
export function loadRpcEndpoints(): string[] {
  const multi = envString('RPC_ENDPOINTS');
  const explicit = multi ? multi.split(',') : [envString('SOLANA_RPC_URL') ?? ''];
  const cleaned = explicit.map((s) => s.trim()).filter((s) => RPC_URL_RE.test(s));
  const unique = Array.from(new Set([...cleaned, ...PUBLIC_SOLANA_RPCS])).slice(0, 8);
  return unique.length ? unique : [PUBLIC_SOLANA_RPC];
}

export function defaultConfig(): EngineConfig {
  return {
    paperMode: true,
    autoFilterThreshold: 72,
    minLiquidityUsd: 15000,
    maxTop10Holders: 35,
    maxInsiderRisk: 45,
    takeProfitX: 2,
    trailingStopPct: 18,
    stopLossPct: 25,
    positionSizeUsd: 250,
    maxOpenPositions: 3,
    slippageMode: 'dynamic',
    baseSlippageBps: 150,
    maxSlippageBps: 900,
    priorityFeeMode: 'dynamic',
    maxPriorityFeeLamports: 250000,
    jitterMinMs: 80,
    jitterMaxMs: 450,
    rpcEndpoints: loadRpcEndpoints(),
    rpcRotation: true,
    antiMev: true,
    bundleCheck: true,
    strategies: {
      'first-block': true,
      'smart-copytrade': true,
      'cto-dip': true,
    },
    liveData: envString('LIVE_DATA_ENABLED') === 'true',
  };
}

export function paperBalanceFromEnv(): number {
  return clamp(envNumber('PAPER_BALANCE_USD', 10000), 100, 10_000_000);
}

export function socialFeedsFromEnv(): string[] {
  const raw = envString('SOCIAL_FEEDS');
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s))
    .slice(0, 8);
}

export function maskSecret(secret?: string | null): string {
  if (!secret) return '';
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 4)}••••••${secret.slice(-4)}`;
}

/** Hostname only — never write API keys or paths from URLs into logs or state. */
export function sanitizeUrlHost(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname;
  } catch {
    return 'rpc-endpoint';
  }
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return clamp(n, min, max);
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function cleanEndpoints(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const list = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => RPC_URL_RE.test(v))
    .slice(0, 8);
  const unique = Array.from(new Set(list));
  return unique.length ? unique : fallback;
}

/** Validate + clamp a partial config patch. Unknown keys are ignored. */
export function applyConfigPatch(patch: unknown, current: EngineConfig): EngineConfig {
  if (!patch || typeof patch !== 'object') return { ...current };
  const p = patch as ConfigPatch & Record<string, unknown>;
  const next: EngineConfig = {
    ...current,
    strategies: { ...current.strategies },
    rpcEndpoints: [...current.rpcEndpoints],
  };

  next.paperMode = bool(p.paperMode, current.paperMode);
  next.autoFilterThreshold = Math.round(num(p.autoFilterThreshold, current.autoFilterThreshold, 0, 100));
  next.minLiquidityUsd = Math.round(num(p.minLiquidityUsd, current.minLiquidityUsd, 0, 10_000_000));
  next.maxTop10Holders = Math.round(num(p.maxTop10Holders, current.maxTop10Holders, 5, 100));
  next.maxInsiderRisk = Math.round(num(p.maxInsiderRisk, current.maxInsiderRisk, 0, 100));
  next.takeProfitX = Math.round(num(p.takeProfitX, current.takeProfitX, 1.1, 20) * 100) / 100;
  next.trailingStopPct = Math.round(num(p.trailingStopPct, current.trailingStopPct, 2, 80));
  next.stopLossPct = Math.round(num(p.stopLossPct, current.stopLossPct, 2, 90));
  next.positionSizeUsd = Math.round(num(p.positionSizeUsd, current.positionSizeUsd, 10, 100_000));
  next.maxOpenPositions = Math.round(num(p.maxOpenPositions, current.maxOpenPositions, 1, 10));
  next.maxSlippageBps = Math.round(num(p.maxSlippageBps, current.maxSlippageBps, 10, 5000));
  next.baseSlippageBps = Math.round(
    clamp(num(p.baseSlippageBps, current.baseSlippageBps, 1, 5000), 1, next.maxSlippageBps),
  );
  next.slippageMode = p.slippageMode === 'fixed' || p.slippageMode === 'dynamic' ? p.slippageMode : current.slippageMode;
  next.priorityFeeMode =
    p.priorityFeeMode === 'low' ||
    p.priorityFeeMode === 'medium' ||
    p.priorityFeeMode === 'high' ||
    p.priorityFeeMode === 'dynamic'
      ? p.priorityFeeMode
      : current.priorityFeeMode;
  next.maxPriorityFeeLamports = Math.round(num(p.maxPriorityFeeLamports, current.maxPriorityFeeLamports, 1000, 5_000_000));
  next.jitterMinMs = Math.round(num(p.jitterMinMs, current.jitterMinMs, 0, 10_000));
  next.jitterMaxMs = Math.round(Math.max(next.jitterMinMs, num(p.jitterMaxMs, current.jitterMaxMs, 0, 10_000)));
  next.rpcEndpoints = cleanEndpoints(p.rpcEndpoints, current.rpcEndpoints);
  next.rpcRotation = bool(p.rpcRotation, current.rpcRotation);
  next.antiMev = bool(p.antiMev, current.antiMev);
  next.bundleCheck = bool(p.bundleCheck, current.bundleCheck);
  next.liveData = bool(p.liveData, current.liveData);

  if (p.strategies && typeof p.strategies === 'object') {
    const s = p.strategies as Record<string, unknown>;
    next.strategies = {
      'first-block': bool(s['first-block'], current.strategies['first-block']),
      'smart-copytrade': bool(s['smart-copytrade'], current.strategies['smart-copytrade']),
      'cto-dip': bool(s['cto-dip'], current.strategies['cto-dip']),
    };
  }

  return next;
}

export function secretSource(value: string | undefined, sessionSet: boolean): SecretSource {
  if (sessionSet) return 'session';
  if (value) return 'env';
  return null;
}
