// engines/engineB_dexscreener.js
// Polls DexScreener's free public API for newly paid profiles & boosts on Solana
const DEX_PROFILES_URL = "https://api.dexscreener.com/token-profiles/latest/v1";
const DEX_BOOSTS_URL = "https://api.dexscreener.com/token-boosts/latest/v1";
const DEX_TOKENS_URL = "https://api.dexscreener.com/tokens/v1/solana";

const seenTokens = new Set();

export async function fetchPreTrendingCandidates() {
  const candidates = new Map();

  for (const [source, url] of [
    ["paid_profile", DEX_PROFILES_URL],
    ["boosted", DEX_BOOSTS_URL],
  ]) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const rows = await res.json();
      if (!Array.isArray(rows)) continue;

      for (const item of rows) {
        if (item.chainId !== "solana" || !item.tokenAddress) continue;
        if (seenTokens.has(item.tokenAddress)) continue;

        candidates.set(item.tokenAddress, {
          ca: item.tokenAddress,
          source,
          description: item.description || "",
          links: item.links || [],
        });
      }
    } catch (err) {
      console.error(`[Engine B] ${source} fetch error:`, err.message);
    }
  }

  const addresses = [...candidates.keys()].slice(0, 30); // DexScreener allows up to 30 per batch
  if (addresses.length === 0) return [];

  try {
    const res = await fetch(`${DEX_TOKENS_URL}/${addresses.join(",")}`);
    if (!res.ok) return [];
    const pairs = await res.json();
    if (!Array.isArray(pairs)) return [];

    const enriched = [];
    for (const pair of pairs) {
      const ca = pair?.baseToken?.address;
      if (!ca) continue;

      const meta = candidates.get(ca);
      const liqUsd = pair?.liquidity?.usd ?? 0;
      const mcUsd = pair?.marketCap ?? pair?.fdv ?? 0;
      const volM5 = pair?.volume?.m5 ?? 0;
      const buysM5 = pair?.txns?.m5?.buys ?? 0;
      const sellsM5 = pair?.txns?.m5?.sells ?? 0;
      const buyRatio = sellsM5 > 0 ? buysM5 / sellsM5 : buysM5;

      // Mark seen so we don't spam the same token every loop
      seenTokens.add(ca);

      enriched.push({
        ca,
        symbol: pair.baseToken.symbol || "UNKNOWN",
        name: pair.baseToken.name || "Unknown Token",
        source: meta?.source || "dexscreener",
        priceUsd: Number(pair.priceUsd || 0),
        marketCap: mcUsd,
        liquidityUsd: liqUsd,
        volumeM5: volM5,
        buysM5,
        sellsM5,
        buyRatio: Number(buyRatio.toFixed(2)),
        pairUrl: pair.url || `https://dexscreener.com/solana/${ca}`,
        timestamp: Date.now(),
      });
    }

    return enriched;
  } catch (err) {
    console.error("[Engine B] batch pair lookup error:", err.message);
    return [];
  }
}
