// engines/engineC_bundleCheck.ts
export interface BundleAuditResult {
  ok: boolean;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN';
  top10Pct?: number;
  nonPoolTop9Pct?: number;
  flags?: string[];
  reason?: string;
  rpcUsed?: string;
}

interface RpcResponse<T> {
  result?: T;
  error?: { code?: number; message?: string };
}

interface TokenSupplyResult {
  value?: { uiAmount?: number | null; uiAmountString?: string };
}

interface LargestAccount {
  address?: string;
  uiAmount?: number | null;
  uiAmountString?: string;
}

interface LargestAccountsResult {
  value?: LargestAccount[];
}

const FALLBACK_RPCS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
];

const AUDIT_CACHE_TTL_MS = 2 * 60 * 1000;
const auditCache = new Map<string, { expiresAt: number; result: BundleAuditResult }>();
let rpcCursor = 0;

function getRpcList(): string[] {
  const fromEnv = (process.env.SOLANA_RPC_URLS || process.env.SOLANA_RPC_URL || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
  return fromEnv.length > 0 ? fromEnv : FALLBACK_RPCS;
}

function getOrderedRpcs(): string[] {
  const list = getRpcList();
  if (list.length <= 1) return list;
  const start = rpcCursor % list.length;
  rpcCursor = (rpcCursor + 1) % list.length;
  return [...list.slice(start), ...list.slice(0, start)];
}

async function rpcCall<T>(method: string, params: unknown[], timeoutMs = 7_000): Promise<{ result: T; rpcUrl: string }> {
  const urls = getOrderedRpcs();
  let lastError: Error = new Error('No RPC endpoints configured');

  for (const rpcUrl of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method,
          params,
        }),
      });

      const text = await res.text();
      if (res.status === 429) {
        lastError = new Error(`429 rate limited on ${rpcUrl}`);
        continue;
      }
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status} from ${rpcUrl}`);
        continue;
      }

      const json = JSON.parse(text) as RpcResponse<T>;
      if (json.error) {
        lastError = new Error(json.error.message || `RPC error from ${rpcUrl}`);
        continue;
      }
      if (json.result === undefined) {
        lastError = new Error(`Empty RPC result from ${rpcUrl}`);
        continue;
      }

      return { result: json.result, rpcUrl };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}

function toUiAmount(acct: { uiAmount?: number | null; uiAmountString?: string }): number {
  if (typeof acct.uiAmount === 'number' && Number.isFinite(acct.uiAmount)) {
    return acct.uiAmount;
  }
  const parsed = Number(acct.uiAmountString ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function runBundleAndHolderCheck(mintAddress: string): Promise<BundleAuditResult> {
  const mint = mintAddress?.trim();
  if (!mint) {
    return { ok: false, riskLevel: 'UNKNOWN', reason: 'Missing mint address' };
  }

  const now = Date.now();
  const cached = auditCache.get(mint);
  if (cached && cached.expiresAt > now) {
    return cached.result;
  }

  try {
    const [supplyCall, largestCall] = await Promise.all([
      rpcCall<TokenSupplyResult>('getTokenSupply', [mint]),
      rpcCall<LargestAccountsResult>('getTokenLargestAccounts', [mint]),
    ]);

    const totalSupply = toUiAmount(supplyCall.result?.value ?? {});
    const largest = largestCall.result?.value ?? [];

    if (totalSupply <= 0 || largest.length === 0) {
      return {
        ok: false,
        riskLevel: 'UNKNOWN',
        reason: 'No supply or holder data',
        rpcUsed: supplyCall.rpcUrl,
      };
    }

    const amounts = largest.slice(0, 10).map(toUiAmount);
    const top10Amount = amounts.reduce((sum, n) => sum + n, 0);
    // Approximation: excludes the single largest account (often LP/bonding curve, though not guaranteed)
    const nonPoolTop9Amount = amounts.slice(1).reduce((sum, n) => sum + n, 0);

    const top10Pct = Number(((top10Amount / totalSupply) * 100).toFixed(1));
    const nonPoolTop9Pct = Number(((nonPoolTop9Amount / totalSupply) * 100).toFixed(1));

    let riskLevel: BundleAuditResult['riskLevel'] = 'LOW';
    const flags: string[] = [];

    if (nonPoolTop9Pct >= 35) {
      riskLevel = 'HIGH';
      flags.push(`Top 9 excl. largest hold ${nonPoolTop9Pct}%`);
    } else if (nonPoolTop9Pct >= 20) {
      riskLevel = 'MEDIUM';
      flags.push(`Elevated concentration (${nonPoolTop9Pct}% excl. largest)`);
    }

    const result: BundleAuditResult = {
      ok: true,
      riskLevel,
      top10Pct,
      nonPoolTop9Pct,
      flags,
      rpcUsed: largestCall.rpcUrl,
    };

    auditCache.set(mint, { expiresAt: now + AUDIT_CACHE_TTL_MS, result });
    return result;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, riskLevel: 'UNKNOWN', reason };
  }
}
