import type { DevGraph, DevProfile, FundingKind, FundingOrigin, SniperWallet } from '../../shared/types.js';
import { clamp, randomAddress, round, type Rng } from './rng.js';

export interface WalletIntel {
  dev: DevProfile;
  funding: FundingOrigin;
  snipers: SniperWallet[];
  insiderRisk: number;
  clusterFlag: boolean;
  clusterScore: number;
  clusterWallets: number;
  first5BlockBuys: number;
  fundingTag: string;
  relationshipTags: string[];
}

const FUNDING_LABELS: Record<FundingKind, string[]> = {
  cex: [
    'Binance Hot Wallet 14',
    'Binance Hot Wallet 7',
    'Coinbase Prime 03',
    'OKX Internal Wallet',
    'Bybit Cold Wallet 2',
    'Kraken Hot Wallet 6',
    'Gate.io Withdrawal',
  ],
  mixer: ['Tornado Cash Router', 'Mixer Hop Pool #4', 'Obfuscation Route (2 hops)'],
  'insider-cluster': ['Insider Cluster Treasury #7', 'Cabal Multisig Vault', 'Alpha Group Funding Wallet'],
  'smart-money': ['Cielo Capital (smart money)', 'KOL Sniper Fund', 'Wintermute-linked bot'],
  fresh: ['Fresh Wallet (2 days old)', 'Fresh Wallet (0 prior txs)'],
  unknown: ['Unresolved 2-Hop Wallet'],
};

const FUNDING_TAGS: Record<FundingKind, string> = {
  cex: 'CEX WITHDRAWAL',
  mixer: 'MIXER',
  'insider-cluster': 'INSIDER CLUSTER',
  'smart-money': 'SMART MONEY',
  fresh: 'FRESH WALLET',
  unknown: 'UNKNOWN ORIGIN',
};

const SNIPER_LABELS = ['Alpha Sniper', 'Bundle Bot', 'Fresh Sniper', 'Insider Wallet', 'Copycat Bot', 'KOL Wallet'];

function pickFundingKind(rng: Rng, bias: number): FundingKind {
  // bias > 0 pushes toward cleaner origins, bias < 0 toward cabal origins.
  const roll = rng.next() - bias * 0.12;
  if (roll < 0.1) return 'mixer';
  if (roll < 0.28) return 'insider-cluster';
  if (roll < 0.42) return 'smart-money';
  if (roll < 0.62) return 'fresh';
  if (roll < 0.95) return 'cex';
  return 'unknown';
}

/**
 * Build simulated dev / insider intelligence for a token.
 * The model mirrors the data shape a real on-chain indexer would return:
 * dev wallet → 2-hop funding origin → sniper wallets that bought early.
 */
export function generateWalletIntel(rng: Rng, now: number, opts: { bias?: number } = {}): WalletIntel {
  const bias = opts.bias ?? 0;

  // ── Dev reputation ────────────────────────────────────────────────
  const launches = rng.int(1, 11);
  const rugRoll = rng.next();
  const rugRate = Math.round(
    rugRoll < 0.48 ? rng.float(0, 22) : rugRoll < 0.78 ? rng.float(24, 55) : rng.float(56, 94),
  );
  const dexPaid = rng.chance(0.55 + bias * 0.1);
  const ctoLikelihood = rng.int(12, 92);
  const trustScore = Math.round(
    clamp(
      100 - rugRate * 0.72 - (launches > 6 ? 9 : 0) + (dexPaid ? 14 : 0) + ctoLikelihood * 0.14 + bias * 6 + rng.int(-4, 4),
      4,
      98,
    ),
  );
  const dev: DevProfile = {
    address: randomAddress(rng),
    launches,
    rugRate: round(rugRate, 1),
    dexPaid,
    ctoLikelihood,
    trustScore,
  };

  // ── 2-hop funding origin for the dev wallet ───────────────────────
  const kind = pickFundingKind(rng, bias);
  const funding: FundingOrigin = {
    address: randomAddress(rng),
    kind,
    label: rng.pick(FUNDING_LABELS[kind]),
    amountSol: round(rng.float(0.35, 48), 2),
    fundedAt: now - rng.int(25, 600) * 60_000,
  };

  // ── Connected sniper wallets ──────────────────────────────────────
  const sniperCount =
    kind === 'insider-cluster'
      ? rng.int(2, 5)
      : kind === 'mixer'
        ? rng.int(1, 4)
        : kind === 'smart-money'
          ? rng.int(1, 2)
          : kind === 'cex'
            ? rng.int(0, 3)
            : rng.int(0, 2);

  const cabal = kind === 'insider-cluster' || kind === 'mixer';
  const snipers: SniperWallet[] = [];
  for (let i = 0; i < sniperCount; i++) {
    const blocksAfterLaunch = cabal ? rng.int(1, 5) : rng.int(0, 9);
    const tags: string[] = [];
    if (blocksAfterLaunch <= 5) tags.push('first-5-block buyer');
    if (cabal) tags.push('same-source funded');
    if (rng.chance(cabal ? 0.75 : 0.4)) tags.push('fresh wallet');
    if (rng.chance(0.35)) tags.push('sniper bot');
    if (kind === 'smart-money') tags.push('smart money');
    snipers.push({
      address: randomAddress(rng),
      label: kind === 'insider-cluster' ? `Insider Wallet #${i + 1}` : `${rng.pick(SNIPER_LABELS)} ${String.fromCharCode(65 + i)}`,
      fundingOrigin: funding.address,
      blocksAfterLaunch,
      buyUsd: rng.int(8, 42) * 100,
      pnlPct: rng.int(-45, 340),
      tags,
    });
  }

  const first5BlockBuys = snipers.filter((s) => (s.blocksAfterLaunch ?? 99) <= 5).length;
  const clusterFlag =
    kind === 'insider-cluster' || first5BlockBuys >= 3 || (kind === 'mixer' && first5BlockBuys >= 2);

  const insiderRisk = Math.round(
    clamp(
      (clusterFlag ? 30 : 0) +
        first5BlockBuys * 9 +
        (kind === 'mixer' ? 20 : 0) +
        (kind === 'insider-cluster' ? 16 : 0) +
        (kind === 'cex' ? 4 : 0) +
        (kind === 'fresh' ? 7 : 0) +
        (kind === 'smart-money' ? -5 : 0) +
        rng.int(-7, 8),
      3,
      98,
    ),
  );

  const clusterScore = Math.round(clamp(first5BlockBuys * 18 + (clusterFlag ? 24 : 0) + snipers.length * 4, 0, 100));
  const fundingTag = `${FUNDING_TAGS[kind]} · ${funding.label}`;

  const relationshipTags: string[] = [`${FUNDING_TAGS[kind]} → 2-HOP DEV FUNDING`];
  if (clusterFlag) relationshipTags.push('CABAL CLUSTER');
  if (first5BlockBuys > 0) relationshipTags.push(`FIRST-5-BLOCK BUYS ×${first5BlockBuys}`);
  if (kind === 'smart-money') relationshipTags.push('SMART MONEY LINKED');
  if (dev.dexPaid) relationshipTags.push('DEX PAID');
  if (dev.ctoLikelihood >= 65) relationshipTags.push('CTO LIKELY');
  if (dev.rugRate >= 50) relationshipTags.push('RUG HISTORY');

  return {
    dev,
    funding,
    snipers,
    insiderRisk,
    clusterFlag,
    clusterScore,
    clusterWallets: snipers.length,
    first5BlockBuys,
    fundingTag,
    relationshipTags,
  };
}

export function buildDevGraph(
  token: { id: string; symbol: string; name: string; mint: string; launchedAt: number },
  intel: WalletIntel,
): DevGraph {
  return {
    id: `g-${token.id}`,
    tokenId: token.id,
    tokenSymbol: token.symbol,
    tokenName: token.name,
    mint: token.mint,
    createdAt: token.launchedAt,
    dev: intel.dev,
    funding: intel.funding,
    snipers: intel.snipers,
    clusterFlag: intel.clusterFlag,
    clusterScore: intel.clusterScore,
    first5BlockBuys: intel.first5BlockBuys,
    relationshipTags: intel.relationshipTags,
    simulated: true,
  };
}
