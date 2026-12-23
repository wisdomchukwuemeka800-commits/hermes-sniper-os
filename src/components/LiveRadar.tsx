import { useMemo, useState, type ReactNode } from 'react';
import {
  Activity,
  Check,
  Crosshair,
  ExternalLink,
  Radar,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type { EngineState, Position, RiskGate, TokenCandidate } from '../../shared/types';
import { STRATEGY_SHORT } from '../../shared/types';
import {
  cls,
  fmtAge,
  fmtPct,
  fmtPrice,
  fmtSignedMoney,
  fmtUsd,
} from '../lib/format';
import { dexScreenerUrl, fundingInfo, insiderInfo, statusInfo, trustTone } from '../lib/labels';
import { Badge, CopyButton, EmptyState, Meter, Stat, TONE_TEXT, type Tone } from './ui';
import { TerminalLog } from './TerminalLog';

type FilterId = 'all' | 'sniped' | 'watch' | 'flagged';

const FILTERS: Array<{ id: FilterId; label: string }> = [
  { id: 'all', label: 'All signals' },
  { id: 'sniped', label: 'Sniped' },
  { id: 'watch', label: 'Watchlist' },
  { id: 'flagged', label: 'Cabal flagged' },
];

const GATE_SHORT: Record<RiskGate['key'], string> = {
  mint: 'MINT',
  freeze: 'FREEZE',
  top10: 'TOP10',
  lp: 'LP',
  social: 'SOCIAL',
  insiders: 'INSIDERS',
};

function MetricCell({
  label,
  value,
  tone,
  children,
}: {
  label: string;
  value: string;
  tone: Tone;
  children?: ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-ink-600/70 bg-ink-900/50 px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-1.5">
        <span className="truncate text-[9.5px] font-semibold uppercase tracking-wider text-mute">{label}</span>
        <span className={cls('shrink-0 text-[11px] font-bold tabular-nums', TONE_TEXT[tone])}>{value}</span>
      </div>
      {children}
    </div>
  );
}

function TokenCard({
  token,
  position,
  threshold,
}: {
  token: TokenCandidate;
  position?: Position;
  threshold: number;
}) {
  const status = statusInfo(token.status);
  const insider = insiderInfo(token.insiderRisk);
  const funding = fundingInfo(token.funding.kind);
  const matchTone: Tone = token.narrativeMatch >= threshold ? 'neon' : token.narrativeMatch >= 55 ? 'amber' : 'muted';
  const tTone = trustTone(token.dev.trustScore);
  const changeTone: Tone = token.priceChangePct >= 0 ? 'neon' : 'danger';
  const pairUrl = token.pairUrl ?? dexScreenerUrl(token.chain, token.mint);

  return (
    <article className="panel animate-feed-in p-3 sm:p-3.5">
      <div className="flex items-start gap-2.5">
        <div
          className={cls(
            'grid h-10 w-10 shrink-0 place-items-center rounded-lg border text-[10.5px] font-extrabold tracking-tight',
            token.status === 'rugged'
              ? 'border-danger/40 bg-danger/10 text-danger'
              : 'border-neon/30 bg-gradient-to-br from-neon/20 via-ink-700 to-aqua/10 text-neon',
          )}
        >
          {token.symbol.slice(0, 3)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-extrabold tracking-tight text-slate-50">${token.symbol}</span>
            <span className="truncate text-[11px] text-mute">{token.name}</span>
            <Badge tone={status.tone}>{status.label}</Badge>
            {position ? <Badge tone="neon">IN POSITION</Badge> : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-mute">
            <span className="font-semibold text-slate-400">{fmtAge(token.ageSeconds)}</span>
            <span>·</span>
            <span>block +{token.blockAge}</span>
            <span>·</span>
            <span>{token.chain}/{token.dex}</span>
            <span>·</span>
            <span className="truncate">{token.source}</span>
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-ink-600/70 bg-ink-900/60 px-2 py-1.5">
        <span className="shrink-0 text-[9px] font-bold uppercase tracking-wider text-mute">CA</span>
        <span className="min-w-0 flex-1 truncate text-[10.5px] text-slate-300">{token.mint}</span>
        <CopyButton text={token.mint} label="Copy contract address" />
        <a
          href={pairUrl}
          target="_blank"
          rel="noreferrer noopener"
          aria-label={`Open ${token.symbol} on DexScreener`}
          title="Open chart on DexScreener"
          className="inline-flex shrink-0 items-center justify-center rounded-md border border-ink-600 bg-ink-900/70 p-1 text-mute transition hover:border-neon/40 hover:text-neon"
        >
          <ExternalLink size={12} />
        </a>
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <MetricCell label="Narrative match" value={`${token.narrativeMatch}%`} tone={matchTone}>
          <Meter className="mt-1.5" value={token.narrativeMatch} tone={matchTone} />
          <p className="mt-1 truncate text-[10px] text-mute">{token.narrativeName}</p>
        </MetricCell>

        <MetricCell label="Dev trust" value={`${token.dev.trustScore}/100`} tone={tTone}>
          <Meter className="mt-1.5" value={token.dev.trustScore} tone={tTone} />
          <p className="mt-1 truncate text-[10px] text-mute">
            {token.dev.launches} launches · rug {token.dev.rugRate}%{token.dev.dexPaid ? ' · Dex Paid' : ''}
          </p>
        </MetricCell>

        <MetricCell label="Insider risk" value={`${insider.label} ${token.insiderRisk}`} tone={insider.tone}>
          <Meter className="mt-1.5" value={token.insiderRisk} tone={insider.tone} />
          <p className="mt-1 truncate text-[10px] text-mute">
            {token.clusterFlag ? `Cabal cluster · ${token.clusterWallets} wallets` : `${token.clusterWallets} linked wallet(s)`}
          </p>
        </MetricCell>

        <MetricCell label="Price" value={fmtPrice(token.priceUsd)} tone="slate">
          <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
            <span className={cls('inline-flex items-center gap-0.5 font-bold tabular-nums', TONE_TEXT[changeTone])}>
              {token.priceChangePct >= 0 ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
              {fmtPct(token.priceChangePct)}
            </span>
            <span className="truncate text-mute">MC {fmtUsd(token.marketCapUsd)}</span>
          </div>
          <p className="mt-1 truncate text-[10px] text-mute">Liq {fmtUsd(token.liquidityUsd)} · Vol {fmtUsd(token.volumeUsd)}</p>
        </MetricCell>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Badge tone={funding.tone} title={`Funding source: ${token.funding.label} · 2-hop from dev`}>
          <Wallet size={10} /> {token.fundingTag}
        </Badge>
        {token.clusterFlag ? (
          <Badge tone="danger" title="Multiple fresh wallets bought early or share the same funding source">
            <ShieldAlert size={10} /> Cabal cluster · score {token.clusterScore}
          </Badge>
        ) : null}
        {token.strategy ? (
          <Badge tone="neon">
            <Crosshair size={10} /> {STRATEGY_SHORT[token.strategy]}
          </Badge>
        ) : null}
        {token.lpStatus === 'locked' ? <Badge tone="amber">LP locked</Badge> : null}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1">
        {token.gates.map((gate) => (
          <span
            key={gate.key}
            title={`${gate.label}: ${gate.detail}`}
            className={cls(
              'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide',
              gate.passed
                ? 'border-ink-600/80 bg-ink-900/60 text-slate-400'
                : 'border-danger/40 bg-danger/10 text-danger',
            )}
          >
            {gate.passed ? <Check size={9} /> : <X size={9} />}
            {GATE_SHORT[gate.key]}
          </span>
        ))}
      </div>

      {position ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-neon/30 bg-neon/5 px-2.5 py-2 text-[10.5px]">
          <span className="text-slate-300">
            Paper entry <b className="text-slate-100">{fmtPrice(position.entryPrice)}</b> · {fmtUsd(position.amountUsd)}
          </span>
          <span className={cls('font-bold tabular-nums', position.pnlUsd >= 0 ? 'text-neon' : 'text-danger')}>
            {fmtPct(position.unrealizedPct)} · {fmtSignedMoney(position.pnlUsd)}
          </span>
          <span className="text-mute">
            TP {fmtPrice(position.takeProfitPrice)} · Stop {fmtPrice(position.stopPrice)}
          </span>
        </div>
      ) : null}

      {token.status === 'skipped' && token.skipReason ? (
        <p className="mt-2 rounded-md border border-amber/20 bg-amber/5 px-2 py-1.5 text-[10px] leading-snug text-amber/90">
          <span className="font-bold">FILTERED · </span>
          {token.skipReason}
        </p>
      ) : null}

      {token.status === 'rugged' ? (
        <p className="mt-2 rounded-md border border-danger/30 bg-danger/10 px-2 py-1.5 text-[10px] leading-snug text-danger">
          <span className="font-bold">RUG PULL · </span>
          Liquidity pulled. Price collapsed 78%. Trading halted on this pair.
        </p>
      ) : null}
    </article>
  );
}

export function LiveRadar({ state, now }: { state: EngineState; now: number }) {
  const [filter, setFilter] = useState<FilterId>('all');
  const { stats, tokens, positions, config, engine } = state;

  const activeTokens = useMemo(() => tokens.filter((t) => t.status !== 'expired'), [tokens]);
  const positionByToken = useMemo(() => new Map(positions.map((p) => [p.tokenId, p])), [positions]);

  const counts: Record<FilterId, number> = useMemo(
    () => ({
      all: activeTokens.length,
      sniped: activeTokens.filter((t) => t.status === 'sniped' || positionByToken.has(t.id)).length,
      watch: activeTokens.filter((t) => t.status === 'new' || t.status === 'watching').length,
      flagged: activeTokens.filter((t) => t.clusterFlag || t.insiderRisk >= 45).length,
    }),
    [activeTokens, positionByToken],
  );

  const list = useMemo(() => {
    const base = [...activeTokens].sort((a, b) => b.detectedAt - a.detectedAt);
    switch (filter) {
      case 'sniped':
        return base.filter((t) => t.status === 'sniped' || positionByToken.has(t.id));
      case 'watch':
        return base.filter((t) => t.status === 'new' || t.status === 'watching');
      case 'flagged':
        return base.filter((t) => t.clusterFlag || t.insiderRisk >= 45);
      default:
        return base;
    }
  }, [activeTokens, filter, positionByToken]);

  const pnlTone: Tone = stats.realizedPnlUsd > 0 ? 'neon' : stats.realizedPnlUsd < 0 ? 'danger' : 'slate';

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat
          label="Paper equity"
          value={`$${stats.equityUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          sub={`Cash $${stats.cashUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })} · from $${stats.paperBalanceUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`}
          tone="neon"
          icon={<Activity size={14} />}
        />
        <Stat
          label="Realized P&L"
          value={fmtSignedMoney(stats.realizedPnlUsd)}
          sub={`${stats.wins}W / ${stats.losses}L · win rate ${stats.winRate}%`}
          tone={pnlTone}
          icon={<TrendingUp size={14} />}
        />
        <Stat
          label="Open exposure"
          value={fmtSignedMoney(stats.unrealizedPnlUsd)}
          sub={`${stats.openPositions}/${config.maxOpenPositions} positions · ${engine.paperMode ? 'paper' : 'live locked'}`}
          tone={stats.unrealizedPnlUsd >= 0 ? 'aqua' : 'danger'}
          icon={<Crosshair size={14} />}
        />
        <Stat
          label="Signals processed"
          value={`${stats.sniped} sniped`}
          sub={`${stats.tokensScanned} launches · ${stats.skipped} filtered · ${stats.rugPulls} rugs`}
          tone="slate"
          icon={<Radar size={14} />}
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="min-w-0 space-y-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {FILTERS.map((f) => {
              const active = f.id === filter;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={cls(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider transition-colors',
                    active
                      ? 'border-neon/50 bg-neon/10 text-neon'
                      : 'border-ink-600 bg-ink-900/60 text-mute hover:border-ink-500 hover:text-slate-200',
                  )}
                >
                  {f.label}
                  <span className="text-[9.5px] tabular-nums opacity-70">{counts[f.id]}</span>
                </button>
              );
            })}
            <span className="ml-auto hidden shrink-0 items-center gap-1 text-[10px] text-mute sm:inline-flex">
              filter ≥{config.autoFilterThreshold}% · insider ≤{config.maxInsiderRisk}
            </span>
          </div>

          {list.length === 0 ? (
            <div className="panel">
              <EmptyState
                icon={<Radar size={26} />}
                title="No tokens match this filter"
                text="The radar updates in real time. New launches are matched to social narratives automatically. Arm the engine in Sniper Console to let it trade clean signals on paper."
              />
            </div>
          ) : (
            <div className="space-y-2.5">
              {list.map((token) => (
                <TokenCard key={token.id} token={token} position={positionByToken.get(token.id)} threshold={config.autoFilterThreshold} />
              ))}
            </div>
          )}
        </div>

        <aside className="min-w-0 lg:sticky lg:top-[150px] lg:self-start">
          <TerminalLog logs={state.logs} now={now} bodyClassName="h-64 lg:h-[calc(100vh-260px)] lg:max-h-[720px] lg:min-h-[320px]" />
        </aside>
      </div>
    </div>
  );
}
