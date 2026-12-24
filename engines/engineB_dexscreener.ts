// engines/engineB_dexscreener.ts
export interface PreTrendingCandidate {
  ca: string;
  symbol: string;
  name: string;
  source: 'paid_profile' | 'boosted' | 'dexscreener';
  priceUsd: number;
  marketCap: number;
  liquidityUsd: number;
  volumeM5: number;
  buysM5: number;
  sellsM5: number;
  buyRatio: number;
  pairUrl: string;
  timestamp: number;
}

interface DexFeedItem {
  chainId?: string;
  tokenAddress?: string;
}

interface DexPair {
  chainId?: string;
  url?: string;
  priceUsd?: string | number;
  marketCap?: number;
  fdv?: number;
  baseToken?: {
    address?: string;
    symbol?: string;
    name?: string;
  };
  liquidity?: {
    usd?: number;
  };
  volume?: {
    m5?: number;
  };
  txns?: {
    m5?: {
      buys?: number;
      sells?: number;
    };
  };
}

const DEX_PROFILES_URL = 'https://api.dexscreener.com/token-profiles/latest/v1';
const DEX_BOOSTS_URL = 'https://api.dexscreener.com/token-boosts/latest/v1';
const DEX_TOKENS_URL = 'https://api.dexscreener.com/tokens/v1/solana';

const SEEN_TTL_MS = 30 * 60 * 1000; // Re-allow re-evaluation after 30 minutes
const MAX_SEEN_SIZE = 2_000;
const seenTimestamps = new Map<string, number>();

function pruneSeenTokens(now: number): void {
  for (const [ca, ts] of seenTimestamps) {
    if (now - ts > SEEN_TTL_MS) {
      seenTimestamps.delete(ca);
    }
  }
  if (seenTimestamps.size <= MAX_SEEN_SIZE) return;
  const overflow = seenTimestamps.size - MAX_SEEN_SIZE;
  let removed = 0;
  for (const ca of seenTimestamps.keys()) {
    seenTimestamps.delete(ca);
    removed += 1;
    if (removed >= overflow) break;
  }
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 8_000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    return JSON.parse(text) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchPreTrendingCandidates(): Promise<PreTrendingCandidate[]> {
  const now = Date.now();
  pruneSeenTokens(now);

  const candidates = new Map<string, 'paid_profile' | 'boosted'>();

  const feeds: Array<['paid_profile' | 'boosted', string]> = [
    ['paid_profile', DEX_PROFILES_URL],
    ['boosted', DEX_BOOSTS_URL],
  ];

  const feedResults = await Promise.all(
    feeds.map(async ([source, url]) => ({
      source,
      rows: await fetchJsonSafe<DexFeedItem[]>(url),
    }))
  );

  for (const { source, rows } of feedResults) {
    if (!Array.isArray(rows)) continue;
    for (const item of rows) {
      const ca = item?.tokenAddress?.trim();
      if (item?.chainId !== 'solana' || !ca) continue;
      if (seenTimestamps.has(ca)) continue;
      if (!candidates.has(ca)) {
        candidates.set(ca, source);
      }
    }
  }

  const addresses = [...candidates.keys()].slice(0, 30);
  if (addresses.length === 0) return [];

  const rawPairs = await fetchJsonSafe<DexPair[] | { pairs?: DexPair[] }>(
    `${DEX_TOKENS_URL}/${addresses.join(',')}`
  );

  const pairs = Array.isArray(rawPairs)
    ? rawPairs
    : Array.isArray(rawPairs?.pairs)
      ? rawPairs.pairs
      : [];

  if (pairs.length === 0) return [];

  // Keep the highest-liquidity Solana pair per token address
  const bestPairByCa = new Map<string, DexPair>();
  for (const pair of pairs) {
    if (pair?.chainId && pair.chainId !== 'solana') continue;
    const ca = pair?.baseToken?.address?.trim();
    if (!ca) continue;

    const existing = bestPairByCa.get(ca);
    const currentLiq = Number(pair?.liquidity?.usd ?? 0);
    const existingLiq = Number(existing?.liquidity?.usd ?? 0);
    if (!existing || currentLiq > existingLiq) {
      bestPairByCa.set(ca, pair);
    }
  }

  const enriched: PreTrendingCandidate[] = [];
  for (const [ca, pair] of bestPairByCa) {
    const liqUsd = Number(pair?.liquidity?.usd ?? 0);
    const mcUsd = Number(pair?.marketCap ?? pair?.fdv ?? 0);
    const volM5 = Number(pair?.volume?.m5 ?? 0);
    const buysM5 = Number(pair?.txns?.m5?.buys ?? 0);
    const sellsM5 = Number(pair?.txns?.m5?.sells ?? 0);
    const buyRatio = sellsM5 > 0 ? buysM5 / sellsM5 : buysM5;
    const priceNum = Number(pair?.priceUsd ?? 0);

    seenTimestamps.set(ca, now);

    enriched.push({
      ca,
      symbol: pair.baseToken?.symbol?.trim() || 'UNKNOWN',
      name: pair.baseToken?.name?.trim() || 'Unknown Token',
      source: candidates.get(ca) ?? 'dexscreener',
      priceUsd: Number.isFinite(priceNum) ? priceNum : 0,
      marketCap: Number.isFinite(mcUsd) ? mcUsd : 0,
      liquidityUsd: Number.isFinite(liqUsd) ? liqUsd : 0,
      volumeM5: Number.isFinite(volM5) ? volM5 : 0,
      buysM5: Number.isFinite(buysM5) ? buysM5 : 0,
      sellsM5: Number.isFinite(sellsM5) ? sellsM5 : 0,
      buyRatio: Number.isFinite(buyRatio) ? Number(buyRatio.toFixed(2)) : 0,
      pairUrl: pair.url || `https://dexscreener.com/solana/${ca}`,
      timestamp: now,
    });
  }

  return enriched;
}
