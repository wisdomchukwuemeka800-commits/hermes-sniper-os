// engines/engineC_bundleCheck.js
// Lightweight anti-rug & top-holder concentration check for Solana tokens
const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";

async function rpcCall(method, params, rpcUrl) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || "RPC error");
  return json.result;
}

export async function runBundleAndHolderCheck(mintAddress) {
  const rpcUrl = process.env.SOLANA_RPC_URL || DEFAULT_RPC;

  try {
    // 1. Get token supply & largest holder accounts
    const [supplyRes, largestRes] = await Promise.all([
      rpcCall("getTokenSupply", [mintAddress], rpcUrl),
      rpcCall("getTokenLargestAccounts", [mintAddress], rpcUrl),
    ]);

    const totalSupply = Number(supplyRes?.value?.uiAmount || 0);
    const largest = largestRes?.value || [];

    if (totalSupply === 0 || largest.length === 0) {
      return { ok: false, riskLevel: "UNKNOWN", reason: "No supply/holder data" };
    }

    // Calculate top 10 holder % (note: index 0 is often the Raydium/Pump LP pool)
    const top10Amount = largest
      .slice(0, 10)
      .reduce((sum, acct) => sum + Number(acct.uiAmount || 0), 0);
    const nonPoolTop9Amount = largest
      .slice(1, 10)
      .reduce((sum, acct) => sum + Number(acct.uiAmount || 0), 0);

    const top10Pct = Number(((top10Amount / totalSupply) * 100).toFixed(1));
    const nonPoolTop9Pct = Number(((nonPoolTop9Amount / totalSupply) * 100).toFixed(1));

    // 2. Flag concentrated supply
    let riskLevel = "LOW";
    const flags = [];
    if (nonPoolTop9Pct >= 35) {
      riskLevel = "HIGH";
      flags.push(`Top 9 non-LP wallets hold ${nonPoolTop9Pct}%`);
    } else if (nonPoolTop9Pct >= 20) {
      riskLevel = "MEDIUM";
      flags.push(`Elevated concentration (${nonPoolTop9Pct}% in top 9)`);
    }

    return {
      ok: true,
      riskLevel,
      top10Pct,
      nonPoolTop9Pct,
      flags,
    };
  } catch (err) {
    console.error(`[Engine C] error on ${mintAddress}:`, err.message);
    return { ok: false, riskLevel: "UNKNOWN", reason: err.message };
  }
}
