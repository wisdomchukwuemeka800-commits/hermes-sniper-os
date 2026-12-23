import { useMemo, useState, type ReactNode } from 'react';
import { Network, ShieldAlert, Users, Wallet } from 'lucide-react';
import type { DevGraph, EngineState } from '../../shared/types';
import { cls, fmtPct, fmtUsd, timeAgo } from '../lib/format';
import { fundingInfo, insiderInfo, trustTone } from '../lib/labels';
import { Badge, CopyButton, EmptyState, Meter, Panel, PanelHeader } from './ui';

const INITIAL_VISIBLE = 6;

function FlowConnector({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-2 py-1 pl-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-mute">
      <span className="text-neon/80">↳</span>
      <span className="shrink-0">{label}</span>
      <span className="h-px min-w-4 flex-1 bg-gradient-to-r from-neon/40 to-transparent" />
    </div>
  );
}

function FlowNode({
  role,
  badge,
  children,
}: {
  role: string;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-ink-600 bg-ink-900/60 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute">{role}</span>
        {badge}
      </div>
      {children}
    </div>
  );
}

function AddressRow({ address, label }: { address: string; label: string }) {
  return (
    <div className="mt-1.5 flex items-center gap-1.5 rounded-md border border-ink-600/70 bg-ink-950/50 px-2 py-1">
      <span className="min-w-0 flex-1 truncate text-[10.5px] text-slate-200" title={address}>
        {address}
      </span>
      <CopyButton text={address} label={label} />
    </div>
  );
}

function DevGraphCard({ graph, now, insiderRisk }: { graph: DevGraph; now: number; insiderRisk?: number }) {
  const funding = fundingInfo(graph.funding.kind);
  const tTone = trustTone(graph.dev.trustScore);
  const ins = insiderRisk !== undefined ? insiderInfo(insiderRisk) : null;

  return (
    <article className="panel p-3 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-neon/30 bg-gradient-to-br from-neon/20 via-ink-700 to-aqua/10 text-[10.5px] font-extrabold text-neon">
            {graph.tokenSymbol.slice(0, 3)}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold tracking-tight text-slate-50">
              ${graph.tokenSymbol} <span className="text-[11px] font-normal text-mute">{graph.tokenName}</span>
            </p>
            <p className="mt-0.5 text-[10px] text-mute">
              2-hop graph · {timeAgo(graph.createdAt, now)} · {graph.snipers.length} linked sniper wallet(s) · {graph.first5BlockBuys} first-5-block buy(s)
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1">
          {graph.relationshipTags.map((tag) => {
            const tone = tag.includes('CABAL') || tag.includes('MIXER') || tag.includes('INSIDER')
              ? 'danger'
              : tag.includes('SMART MONEY')
                ? 'aqua'
                : tag.includes('DEX PAID') || tag.includes('CTO')
                  ? 'neon'
                  : tag.includes('RUG') || tag.includes('FRESH')
                    ? 'amber'
                    : 'muted';
            return (
              <Badge key={tag} tone={tone}>
                {tag}
              </Badge>
            );
          })}
        </div>
      </div>

      <div className="mt-3">
        <FlowNode role="Dev deployer wallet" badge={<Badge tone={tTone}>Trust {graph.dev.trustScore}/100</Badge>}>
          <AddressRow address={graph.dev.address} label="Copy dev wallet" />
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-mute">
            <span>{graph.dev.launches} previous launches</span>
            <span>·</span>
            <span className={graph.dev.rugRate >= 50 ? 'text-danger' : ''}>rug rate {graph.dev.rugRate}%</span>
            <span>·</span>
            <span>CTO likelihood {graph.dev.ctoLikelihood}%</span>
            <span>·</span>
            <span className={graph.dev.dexPaid ? 'text-neon' : ''}>{graph.dev.dexPaid ? 'Dex Paid ✓' : 'Dex not paid'}</span>
          </div>
        </FlowNode>

        <FlowConnector label="dev wallet funded by 2-hop parent" />

        <FlowNode
          role="Funding origin"
          badge={
            <Badge tone={funding.tone}>
              <Wallet size={10} /> {funding.label}
            </Badge>
          }
        >
          <p className="mt-1 text-[11px] font-semibold text-slate-100">{graph.funding.label}</p>
          <AddressRow address={graph.funding.address} label="Copy funding wallet" />
          <p className="mt-1.5 text-[10px] text-mute">
            sent {graph.funding.amountSol} SOL to dev · {timeAgo(graph.funding.fundedAt, now)}
          </p>
        </FlowNode>

        <FlowConnector
          label={
            graph.snipers.length > 0
              ? `funds distributed → ${graph.snipers.length} connected sniper wallet(s)`
              : 'no connected sniper wallets'
          }
        />

        <FlowNode
          role="Connected sniper wallets"
          badge={
            <Badge tone={graph.snipers.length > 0 ? 'pink' : 'muted'}>
              <Users size={10} /> {graph.snipers.length}
            </Badge>
          }
        >
          {graph.snipers.length === 0 ? (
            <p className="mt-1.5 text-[10.5px] leading-snug text-mute">
              No early buyer shares the funding source. Snipers may still be present from unrelated wallets.
            </p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {graph.snipers.map((s) => (
                <div key={s.address} className="rounded-md border border-ink-600/70 bg-ink-950/50 px-2 py-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-slate-100">{s.label}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      {s.blocksAfterLaunch !== undefined ? (
                        <Badge tone={s.blocksAfterLaunch <= 5 ? 'danger' : 'muted'}>block +{s.blocksAfterLaunch}</Badge>
                      ) : null}
                      <Badge tone={s.pnlPct >= 0 ? 'neon' : 'danger'}>{fmtPct(s.pnlPct, 0)}</Badge>
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <span className="min-w-0 flex-1 truncate text-[10px] text-mute" title={s.address}>
                      {s.address}
                    </span>
                    <CopyButton text={s.address} label="Copy sniper wallet" />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    <span className="mr-1 text-[10px] text-mute">bought {fmtUsd(s.buyUsd)}</span>
                    {s.tags.map((tag) => (
                      <Badge
                        key={tag}
                        tone={
                          tag.includes('first-5') || tag.includes('same-source')
                            ? 'pink'
                            : tag.includes('smart')
                              ? 'aqua'
                              : 'muted'
                        }
                      >
                        {tag}
                      </Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </FlowNode>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-ink-600/70 bg-ink-900/50 px-2.5 py-2 text-[10px] text-mute">
        <span className="inline-flex items-center gap-1 font-semibold">
          <ShieldAlert size={11} className={graph.clusterFlag ? 'text-danger' : 'text-mute'} /> Insider assessment
        </span>
        {ins ? <Badge tone={ins.tone}>{ins.label} · risk {insiderRisk}/100</Badge> : null}
        <div className="flex min-w-[120px] flex-1 items-center gap-2">
          <Meter value={graph.clusterScore} tone={graph.clusterFlag ? 'danger' : 'muted'} />
          <span className="shrink-0 tabular-nums">cluster {graph.clusterScore}/100</span>
        </div>
        <span className={cls(graph.clusterFlag && 'font-semibold text-danger')}>
          {graph.clusterFlag ? 'Cabal cluster detected' : 'No cabal cluster detected'}
        </span>
      </div>
    </article>
  );
}

export function WalletGraph({ state, now }: { state: EngineState; now: number }) {
  const { walletGraph, tokens, positions } = state;
  const [showAll, setShowAll] = useState(false);

  const riskByToken = useMemo(() => new Map(tokens.map((t) => [t.id, t.insiderRisk])), [tokens]);
  const openMints = useMemo(() => new Set(positions.map((p) => p.tokenId)), [positions]);

  const clusters = walletGraph.filter((g) => g.clusterFlag).length;
  const smartMoney = walletGraph.filter((g) => g.funding.kind === 'smart-money').length;
  const first5 = walletGraph.reduce((sum, g) => sum + g.first5BlockBuys, 0);

  const visible = showAll ? walletGraph : walletGraph.slice(0, INITIAL_VISIBLE);

  const summary: Array<{ label: string; value: string; tone: string }> = [
    { label: 'Dev graphs tracked', value: String(walletGraph.length), tone: 'text-slate-100' },
    { label: 'Cabal clusters', value: String(clusters), tone: clusters > 0 ? 'text-danger' : 'text-slate-100' },
    { label: 'Smart-money links', value: String(smartMoney), tone: 'text-aqua' },
    { label: 'First-5-block buys', value: String(first5), tone: 'text-amber' },
  ];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {summary.map((s) => (
          <div key={s.label} className="panel px-3 py-2.5">
            <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-mute">{s.label}</p>
            <p className={cls('mt-1 text-lg font-extrabold tabular-nums', s.tone)}>{s.value}</p>
          </div>
        ))}
      </div>

      <Panel>
        <PanelHeader
          title="Wallet graph & insiders"
          icon={<Network size={14} />}
          sub="Dev deployer → 2-hop funding origin → connected sniper wallets. Flags cabal clusters when fresh wallets buy in the first 5 blocks or share one funding source."
          right={<Badge tone="amber">SIMULATED INTEL</Badge>}
        />
        {walletGraph.length === 0 ? (
          <EmptyState
            icon={<Network size={26} />}
            title="No dev graphs yet"
            text="Each new launch builds a 2-hop funding graph. Wait for the next token or inject a narrative in Social Extractor."
          />
        ) : (
          <div className="space-y-2.5 p-3 sm:p-4">
            {visible.map((graph) => (
              <DevGraphCard key={graph.id} graph={graph} now={now} insiderRisk={riskByToken.get(graph.tokenId)} />
            ))}
            {walletGraph.length > INITIAL_VISIBLE ? (
              <button type="button" onClick={() => setShowAll((v) => !v)} className="btn btn-ghost w-full">
                {showAll ? 'Show fewer graphs' : `Show all ${walletGraph.length} graphs`}
              </button>
            ) : null}
            <p className="text-[10px] leading-relaxed text-mute">
              Funding labels (CEX hot wallets, mixers, insider treasuries) and sniper clusters are generated by the built-in
              simulation. Connect a live on-chain indexer to replace them with real transfers.{' '}
              {openMints.size > 0 ? `(${openMints.size} token(s) currently in a paper position.)` : ''}
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}
