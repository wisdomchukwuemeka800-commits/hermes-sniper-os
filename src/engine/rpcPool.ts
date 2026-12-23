/**
 * Keyless Solana RPC pool with automatic failover.
 *
 * Default endpoints are free and need no API key:
 *   - https://solana-rpc.publicnode.com        (PublicNode HTTP)
 *   - https://api.mainnet-beta.solana.com      (Solana Foundation)
 *   - wss://solana-rpc.publicnode.com          (PublicNode WebSocket)
 *
 * Health probes use the HTTP equivalent of each endpoint (wss -> https).
 * An endpoint that answers HTTP 429/5xx, times out, or returns an RPC error
 * is cooled down for 30 seconds and skipped during routing.
 */

export const PUBLIC_SOLANA_RPCS: readonly string[] = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
  'wss://solana-rpc.publicnode.com',
];

export const RPC_FAILURE_COOLDOWN_MS = 30_000;
const PROBE_TIMEOUT_MS = 4_000;

export interface RpcEndpointHealth {
  url: string;
  host: string;
  transport: 'http' | 'ws';
  healthy: boolean;
  cooldownUntil: number;
  lastChecked: number;
  lastLatencyMs: number | null;
  lastError: string | null;
  slot: number | null;
}

export function rpcHost(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname;
  } catch {
    return 'rpc-endpoint';
  }
}

function transportOf(url: string): 'http' | 'ws' {
  return /^wss?:/i.test(url) ? 'ws' : 'http';
}

/** PublicNode exposes the same host over https for a wss URL, so we can probe it over HTTP. */
function httpEquivalent(url: string): string {
  return url.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
}

interface RpcEnvelope<T> {
  result?: T;
  error?: { message?: string };
}

export class RpcPool {
  private entries: RpcEndpointHealth[] = [];
  private cursor = 0;

  constructor(endpoints: string[]) {
    this.setEndpoints(endpoints);
  }

  setEndpoints(endpoints: string[]): void {
    const prev = new Map(this.entries.map((e) => [e.url, e]));
    this.entries = endpoints.map(
      (url) =>
        prev.get(url) ?? {
          url,
          host: rpcHost(url),
          transport: transportOf(url),
          healthy: true,
          cooldownUntil: 0,
          lastChecked: 0,
          lastLatencyMs: null,
          lastError: null,
          slot: null,
        },
    );
    if (this.cursor >= this.entries.length) this.cursor = 0;
  }

  snapshot(): RpcEndpointHealth[] {
    return this.entries.map((e) => ({ ...e }));
  }

  /**
   * Next endpoint to use for a route. Healthy endpoints are used in rotation.
   * Endpoints in cooldown are skipped; if all are cooling down, the one that
   * recovers first is returned so the bot still tries something.
   */
  next(rotate = true): RpcEndpointHealth | null {
    if (!this.entries.length) return null;
    const now = Date.now();
    const start = rotate ? this.cursor : 0;
    for (let i = 0; i < this.entries.length; i++) {
      const idx = rotate ? (start + i) % this.entries.length : i;
      const entry = this.entries[idx];
      if (entry.cooldownUntil <= now) {
        if (rotate) this.cursor = (idx + 1) % this.entries.length;
        return entry;
      }
    }
    const fallback = [...this.entries].sort((a, b) => a.cooldownUntil - b.cooldownUntil)[0] ?? null;
    if (rotate) this.cursor = (this.cursor + 1) % this.entries.length;
    return fallback;
  }

  private markSuccess(entry: RpcEndpointHealth, latencyMs: number, slot: number | null): void {
    entry.healthy = true;
    entry.cooldownUntil = 0;
    entry.lastChecked = Date.now();
    entry.lastLatencyMs = latencyMs;
    entry.lastError = null;
    if (slot !== null) entry.slot = slot;
  }

  private markFailure(entry: RpcEndpointHealth, error: string): void {
    entry.healthy = false;
    entry.cooldownUntil = Date.now() + RPC_FAILURE_COOLDOWN_MS;
    entry.lastChecked = Date.now();
    entry.lastLatencyMs = null;
    entry.lastError = error;
  }

  private async request<T>(
    url: string,
    method: string,
    params: unknown[],
    timeoutMs: number,
  ): Promise<{ result: T; latencyMs: number }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    try {
      const res = await fetch(httpEquivalent(url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (res.status === 429) throw new Error('HTTP 429 rate limited');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as RpcEnvelope<T>;
      if (body.error) throw new Error(body.error.message?.slice(0, 80) ?? 'RPC error');
      return { result: body.result as T, latencyMs: Date.now() - started };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw new Error('timeout');
      throw err instanceof Error ? err : new Error('network error');
    } finally {
      clearTimeout(timer);
    }
  }

  /** JSON-RPC call with automatic failover on HTTP 429, timeout or RPC error. */
  async call<T = unknown>(
    method: string,
    params: unknown[] = [],
    opts: { timeoutMs?: number; rotate?: boolean } = {},
  ): Promise<{ result: T; endpoint: RpcEndpointHealth }> {
    if (!this.entries.length) throw new Error('RPC unavailable: no endpoints configured');
    const timeoutMs = opts.timeoutMs ?? PROBE_TIMEOUT_MS;
    const attempts = Math.min(this.entries.length, 4);
    let lastError = 'unknown error';
    for (let attempt = 0; attempt < attempts; attempt++) {
      const entry = this.next(opts.rotate ?? true);
      if (!entry) break;
      try {
        const { result, latencyMs } = await this.request<T>(entry.url, method, params, timeoutMs);
        this.markSuccess(entry, latencyMs, method === 'getSlot' && typeof result === 'number' ? result : null);
        return { result, endpoint: { ...entry } };
      } catch (err) {
        lastError = err instanceof Error ? err.message.slice(0, 80) : 'network error';
        this.markFailure(entry, lastError);
        // Loop continues: next() skips the failed endpoint and picks a healthy fallback.
      }
    }
    throw new Error(`RPC unavailable: ${lastError}`);
  }

  /** Probe every configured endpoint once and update its health state. */
  async probeAll(): Promise<RpcEndpointHealth[]> {
    const targets = this.entries.map((e) => ({ url: e.url, host: e.host }));
    const results = await Promise.all(
      targets.map(async ({ url, host }) => {
        try {
          const { result, latencyMs } = await this.request<number>(url, 'getSlot', [], PROBE_TIMEOUT_MS);
          return { url, host, ok: true, latencyMs, slot: typeof result === 'number' ? result : null, error: null as string | null };
        } catch (err) {
          return {
            url,
            host,
            ok: false,
            latencyMs: 0,
            slot: null as number | null,
            error: err instanceof Error ? err.message.slice(0, 80) : 'network error',
          };
        }
      }),
    );
    for (const r of results) {
      const entry = this.entries.find((e) => e.url === r.url);
      if (!entry) continue;
      if (r.ok) this.markSuccess(entry, r.latencyMs, r.slot);
      else this.markFailure(entry, r.error ?? 'network error');
    }
    return this.snapshot();
  }
}
