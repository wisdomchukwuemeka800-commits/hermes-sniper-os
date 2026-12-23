import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Crosshair,
  FlaskConical,
  Network,
  Newspaper,
  Radar,
  Radio,
  Send,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useEngine } from './hooks/useEngine';
import { LiveRadar } from './components/LiveRadar';
import { SocialExtractor } from './components/SocialExtractor';
import { WalletGraph } from './components/WalletGraph';
import { SniperConsole } from './components/SniperConsole';
import { BacktestLab } from './components/BacktestLab';
import { Badge } from './components/ui';
import { cls } from './lib/format';

type TabId = 'radar' | 'social' | 'graph' | 'sniper' | 'backtest';

const TABS = [
  { id: 'radar', label: 'Live Radar', short: 'Radar', icon: Radar },
  { id: 'social', label: 'Social Extractor', short: 'Social', icon: Newspaper },
  { id: 'graph', label: 'Wallet Graph & Insiders', short: 'Wallets', icon: Network },
  { id: 'sniper', label: 'Sniper Console', short: 'Sniper', icon: Crosshair },
  { id: 'backtest', label: 'Backtest Lab', short: 'Backtest', icon: FlaskConical },
] as const;

function BootScreen({ connected }: { connected: boolean }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="relative grid h-16 w-16 place-items-center rounded-2xl border border-neon/40 bg-gradient-to-br from-neon/20 to-aqua/10 text-2xl font-extrabold text-neon shadow-glow-neon">
        H
        <span className="absolute -right-1 -top-1 h-3 w-3 animate-pulse-dot rounded-full bg-neon" />
      </div>
      <div>
        <h1 className="text-lg font-extrabold tracking-[0.2em] text-slate-50">
          HERMES <span className="text-neon">SNIPER</span> OS
        </h1>
        <p className="mt-1 text-[10px] uppercase tracking-[0.22em] text-mute">Booting core engine</p>
      </div>
      <div className="h-1 w-48 overflow-hidden rounded-full bg-ink-700">
        <div className="h-full w-1/3 animate-sweep rounded-full bg-neon" />
      </div>
      <p className="max-w-xs text-[10.5px] leading-relaxed text-mute">
        {connected
          ? 'Socket connected. Waiting for the first state snapshot…'
          : 'Connecting to the Hermes API and WebSocket server. Make sure the dev server is running.'}
      </p>
    </div>
  );
}

export default function App() {
  const { state, connected, actionError, setActionError, actions } = useEngine();
  const [tab, setTab] = useState<TabId>('radar');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!state) return <BootScreen connected={connected} />;

  const { engine, config } = state;
  const ai = config.aiConfigured;

  const counts: Record<TabId, number> = {
    radar: state.tokens.filter((t) => t.status !== 'expired').length,
    social: state.narratives.length,
    graph: state.walletGraph.filter((g) => g.clusterFlag).length,
    sniper: state.positions.length,
    backtest: 0,
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-ink-600/70 bg-ink-950/85 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-3 sm:px-5">
          <div className="flex items-center gap-3 py-2.5">
            <div className="relative grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-neon/40 bg-gradient-to-br from-neon/20 to-aqua/10 text-sm font-extrabold text-neon shadow-glow-neon">
              H
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse-dot rounded-full bg-neon" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-sm font-extrabold tracking-[0.16em] text-slate-50 sm:text-base">
                HERMES <span className="text-neon">SNIPER</span> OS
              </h1>
              <p className="truncate text-[9px] uppercase tracking-[0.2em] text-mute sm:text-[9.5px]">
                Autonomous narrative &amp; wallet intelligence
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <span
                className={cls(
                  'hidden items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-bold uppercase tracking-wider sm:inline-flex',
                  connected ? 'border-neon/40 bg-neon/10 text-neon' : 'border-amber/40 bg-amber/10 text-amber',
                )}
              >
                {connected ? <Wifi size={11} /> : <WifiOff size={11} />}
                {connected ? 'Live socket' : 'Polling'}
              </span>
              <span
                className={cls(
                  'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-bold uppercase tracking-wider',
                  engine.running ? 'border-neon/40 bg-neon/10 text-neon' : 'border-ink-600 bg-ink-900/70 text-slate-300',
                )}
              >
                <span className={cls('h-1.5 w-1.5 rounded-full', engine.running ? 'animate-pulse-dot bg-neon' : 'bg-slate-500')} />
                {engine.running ? 'Armed' : 'Idle'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 pb-2 sm:flex-nowrap sm:overflow-x-auto">
            <span className="hidden sm:block">
              <Badge tone="aqua">
                <Radio size={10} /> Scanner live
              </Badge>
            </span>
            <Badge tone={engine.paperMode ? 'aqua' : 'amber'}>{engine.paperMode ? 'Paper / dry-run' : 'Live · locked'}</Badge>
            <Badge tone={ai ? 'violet' : 'amber'} title={ai ? `${config.aiModel} @ ${config.aiProviderHost}` : 'Deterministic heuristic fallback'}>
              <Cpu size={10} /> {ai ? 'AI live' : 'AI fallback'}
            </Badge>
            <Badge tone={engine.feedMode === 'dexscreener' ? 'neon' : 'muted'} title={engine.feedMode === 'dexscreener' ? 'DexScreener live enrichment' : 'Simulated market feed'}>
              {engine.feedMode === 'dexscreener' ? 'Live feed' : 'Sim feed'}
            </Badge>
            <Badge tone={config.telegramConfigured ? 'neon' : 'muted'} title={config.telegramConfigured ? 'Telegram alerts ready' : 'Telegram alerts simulated' }>
              <Send size={10} /> {config.telegramConfigured ? 'TG ready' : 'TG simulated'}
            </Badge>
            <span className="hidden sm:block">
              <Badge tone="muted">tick {engine.tickMs}ms</Badge>
            </span>
          </div>

          <nav className="grid grid-cols-5 gap-1 pb-2" aria-label="Dashboard tabs">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = t.id === tab;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  aria-current={active ? 'page' : undefined}
                  className={cls(
                    'flex items-center justify-center gap-1 rounded-lg border px-1 py-2 text-[9.5px] font-bold uppercase tracking-wider transition-colors sm:gap-1.5 sm:px-1.5 sm:text-[11px]',
                    active
                      ? 'border-neon/50 bg-neon/10 text-neon'
                      : 'border-transparent text-mute hover:bg-ink-800/70 hover:text-slate-200',
                  )}
                >
                  <Icon size={13} className="hidden shrink-0 sm:block" />
                  <span className="sm:hidden">{t.short}</span>
                  <span className="hidden sm:inline">{t.label}</span>
                  {counts[t.id] > 0 ? (
                    <span
                      className={cls(
                        'hidden rounded px-1 py-px text-[9px] font-bold tabular-nums sm:inline-block',
                        active ? 'bg-neon/20 text-neon' : 'bg-ink-700 text-mute',
                      )}
                    >
                      {counts[t.id]}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-3 py-3 sm:px-5 sm:py-4">
        {actionError ? (
          <div className="mb-3 flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[11px] leading-snug text-danger">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              aria-label="Dismiss error"
              className="shrink-0 rounded p-0.5 hover:bg-danger/10"
            >
              <X size={13} />
            </button>
          </div>
        ) : null}

        {tab === 'radar' ? <LiveRadar state={state} now={now} /> : null}
        {tab === 'social' ? <SocialExtractor state={state} now={now} actions={actions} /> : null}
        {tab === 'graph' ? <WalletGraph state={state} now={now} /> : null}
        {tab === 'sniper' ? <SniperConsole state={state} now={now} actions={actions} /> : null}
        {tab === 'backtest' ? <BacktestLab state={state} actions={actions} /> : null}
      </main>

      <footer className="mx-auto max-w-7xl px-3 pb-10 pt-1 text-[10px] leading-relaxed text-mute sm:px-5">
        <p>
          HERMES SNIPER OS is a research and simulation tool. Wallet-graph intelligence is simulated unless a live on-chain
          indexer is connected. Trades are paper only — live execution is locked in this build. Not financial advice.
        </p>
      </footer>
    </div>
  );
}
