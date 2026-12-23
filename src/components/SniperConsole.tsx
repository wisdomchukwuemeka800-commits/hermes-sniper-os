import { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  KeyRound,
  Loader2,
  Play,
  Power,
  Send,
  ShieldAlert,
  Square,
  Target,
  X,
  Zap,
} from 'lucide-react';
import type { EngineActions } from '../hooks/useEngine';
import type { EngineState, KeysPatch, Position, StrategyId } from '../../shared/types';
import { STRATEGY_SHORT } from '../../shared/types';
import { cls, fmtMoney, fmtPct, fmtPrice, fmtSignedMoney, fmtUsd, timeAgo } from '../lib/format';
import { Badge, Divider, EmptyState, Meter, Panel, PanelHeader, RangeSetting, Segmented, Toggle } from './ui';

const STRATEGY_INFO: Array<{ id: StrategyId; name: string; desc: string }> = [
  {
    id: 'first-block',
    name: 'First-Block Narrative Snipe',
    desc: 'Enter within the first 5 blocks when the narrative match is 75%+ and the token is still fresh.',
  },
  {
    id: 'smart-copytrade',
    name: 'Smart-Wallet Copytrade',
    desc: 'Mirror launches funded by smart-money wallets or clean CEX-linked devs with low insider risk.',
  },
  {
    id: 'cto-dip',
    name: 'Retracement / CTO Dip Entry',
    desc: 'Buy tokens with a high community-takeover likelihood after a pullback, not at the first spike.',
  },
];

function PositionCard({ pos, now, onClose }: { pos: Position; now: number; onClose: (id: string) => void }) {
  const win = pos.pnlUsd >= 0;
  const progress = Math.max(
    0,
    Math.min(100, ((pos.currentPrice - pos.entryPrice) / Math.max(pos.takeProfitPrice - pos.entryPrice, 1e-12)) * 100),
  );

  return (
    <div className="rounded-lg border border-neon/25 bg-ink-900/60 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-extrabold tracking-tight text-slate-50">
            ${pos.symbol} <span className="text-[10.5px] font-normal text-mute">{pos.name}</span>
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <Badge tone="neon">
              <Crosshair size={9} /> {STRATEGY_SHORT[pos.strategy]}
            </Badge>
            <Badge tone="aqua">PAPER</Badge>
            <span className="text-[9.5px] text-mute">{timeAgo(pos.openedAt, now)}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onClose(pos.id)}
          className="btn btn-ghost !px-2 !py-1 text-[10px]"
          title="Close this paper position at the current price"
        >
          <X size={11} /> Close
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className={cls('text-xl font-extrabold tabular-nums leading-none', win ? 'text-neon' : 'text-danger')}>
            {fmtPct(pos.unrealizedPct)}
          </p>
          <p className="mt-1 text-[10.5px] text-mute">
            {fmtSignedMoney(pos.pnlUsd)} on {fmtUsd(pos.amountUsd)}
          </p>
        </div>
        <div className="text-right text-[10px] leading-relaxed text-mute">
          <p>
            Entry <span className="text-slate-200">{fmtPrice(pos.entryPrice)}</span> → Now{' '}
            <span className="text-slate-200">{fmtPrice(pos.currentPrice)}</span>
          </p>
          <p>
            TP <span className="text-neon">{fmtPrice(pos.takeProfitPrice)}</span> · Stop{' '}
            <span className="text-danger">{fmtPrice(pos.stopPrice)}</span>
          </p>
        </div>
      </div>

      <div className="mt-2">
        <div className="flex items-center justify-between text-[9.5px] uppercase tracking-wider text-mute">
          <span>Progress to take-profit</span>
          <span className="tabular-nums">{progress.toFixed(0)}%</span>
        </div>
        <Meter className="mt-1" value={progress} tone={win ? 'neon' : 'amber'} />
      </div>

      <p className="mt-2 truncate text-[9.5px] text-mute" title={`Route: ${pos.rpcLabel}`}>
        RPC {pos.rpcLabel} · jitter +{pos.jitterMs}ms · slip {(pos.slippageBps / 100).toFixed(2)}% · priority{' '}
        {pos.priorityFeeLamports.toLocaleString('en-US')} · {pos.mevProtected ? 'anti-MEV' : 'standard route'}
      </p>
    </div>
  );
}

export function SniperConsole({
  state,
  now,
  actions,
}: {
  state: EngineState;
  now: number;
  actions: EngineActions;
}) {
  const { config: cfg, stats, engine } = state;
  const updateConfig = actions.updateConfig;

  const [toggling, setToggling] = useState(false);
  const [rpcText, setRpcText] = useState(cfg.rpcEndpoints.join('\n'));
  const rpcFocusedRef = useRef(false);

  const [aiKey, setAiKey] = useState('');
  const [tgToken, setTgToken] = useState('');
  const [tgChat, setTgChat] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!rpcFocusedRef.current) setRpcText(cfg.rpcEndpoints.join('\n'));
  }, [cfg.rpcEndpoints]);

  const toggleEngine = async () => {
    setToggling(true);
    if (engine.running) await actions.stopEngine();
    else await actions.startEngine();
    setToggling(false);
  };

  const applyRpc = () => {
    const list = rpcText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    updateConfig({ rpcEndpoints: list });
  };

  const saveKeys = async () => {
    const keys: KeysPatch = {};
    if (aiKey.trim()) keys.aiApiKey = aiKey.trim();
    if (tgToken.trim()) keys.telegramBotToken = tgToken.trim();
    if (tgChat.trim()) keys.telegramChatId = tgChat.trim();
    if (Object.keys(keys).length === 0) {
      setSavedMsg('Enter an AI API key, Telegram token or chat id first.');
      return;
    }
    setSaving(true);
    setSavedMsg(null);
    const ok = await actions.saveKeys(keys);
    setSaving(false);
    if (ok) {
      setAiKey('');
      setTgToken('');
      setTgChat('');
      setSavedMsg('Saved to server session memory. Not written to disk.');
    } else {
      setSavedMsg('Could not save keys. See the error banner above.');
    }
  };

  const runTest = async () => {
    setTesting(true);
    setTestMsg(null);
    const res = await actions.sendTestAlert();
    setTesting(false);
    if (!res) {
      setTestMsg('Test request failed. Check the error banner.');
      return;
    }
    if (res.delivery === 'sent') setTestMsg('Test alert delivered to Telegram.');
    else if (res.delivery === 'simulated') setTestMsg('Test alert simulated — add a bot token + chat id to deliver it.');
    else setTestMsg(`Telegram error: ${res.error ?? 'delivery failed'}`);
  };

  const positions = state.positions;
  const trades = state.trades.slice(0, 8);
  const alerts = state.alerts.slice(0, 6);

  return (
    <div className="space-y-3">
      {/* ── Engine control ─────────────────────────────────────── */}
      <Panel className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-neon/70 to-transparent" />
        <div className="flex flex-col gap-3 p-3 sm:p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={cls(
                'grid h-11 w-11 shrink-0 place-items-center rounded-xl border transition-colors',
                engine.running
                  ? 'border-neon/50 bg-neon/10 text-neon shadow-glow-neon'
                  : 'border-ink-600 bg-ink-900 text-mute',
              )}
            >
              {engine.running ? <Zap size={20} /> : <Power size={20} />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-sm font-extrabold uppercase tracking-[0.14em] text-slate-50">Sniper Engine</h2>
                <Badge tone={engine.running ? 'neon' : 'muted'}>
                  <span
                    className={cls(
                      'h-1.5 w-1.5 rounded-full',
                      engine.running ? 'animate-pulse-dot bg-neon' : 'bg-slate-500',
                    )}
                  />
                  {engine.running ? 'ARMED' : 'IDLE'}
                </Badge>
                <Badge tone={engine.paperMode ? 'aqua' : 'amber'}>
                  {engine.paperMode ? 'PAPER / DRY-RUN' : 'LIVE · LOCKED'}
                </Badge>
              </div>
              <p className="mt-1 max-w-2xl text-[11px] leading-snug text-mute">
                {engine.running
                  ? `Scanning and filtering · match ≥${cfg.autoFilterThreshold}% · insider ≤${cfg.maxInsiderRisk} · ${stats.openPositions}/${cfg.maxOpenPositions} open · ${stats.alertsSent} alerts`
                  : 'Scanner stays live in the background. Arm the engine to open paper positions on fresh signals that pass every risk gate.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              value={cfg.paperMode ? 'paper' : 'live'}
              onChange={(v) => updateConfig({ paperMode: v === 'paper' })}
              options={[
                { value: 'paper', label: 'Paper' },
                { value: 'live', label: 'Live' },
              ]}
            />
            <button
              type="button"
              onClick={() => void toggleEngine()}
              disabled={toggling}
              className={cls('btn min-w-[140px] flex-1 sm:flex-none', engine.running ? 'btn-danger' : 'btn-primary')}
            >
              {toggling ? (
                <Loader2 size={13} className="animate-spin" />
              ) : engine.running ? (
                <Square size={13} />
              ) : (
                <Play size={13} />
              )}
              {engine.running ? 'Disarm engine' : 'Arm engine'}
            </button>
          </div>
        </div>

        {!engine.paperMode ? (
          <div className="flex items-start gap-2 border-t border-amber/20 bg-amber/5 px-3 py-2.5 text-[10.5px] leading-snug text-amber sm:px-4">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" />
            <span>
              <b>Live execution locked.</b> {cfg.liveBlockedReason} Switch back to Paper to continue testing strategies.
              This dashboard never accepts wallet private keys or seed phrases.
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-px border-t border-ink-600/70 bg-ink-600/40 sm:grid-cols-4">
          {[
            { label: 'Open positions', value: `${stats.openPositions}/${cfg.maxOpenPositions}`, tone: 'text-slate-100' },
            {
              label: 'Unrealized P&L',
              value: fmtSignedMoney(stats.unrealizedPnlUsd),
              tone: stats.unrealizedPnlUsd >= 0 ? 'text-neon' : 'text-danger',
            },
            { label: 'Live orders blocked', value: String(stats.liveBlocked), tone: stats.liveBlocked > 0 ? 'text-amber' : 'text-slate-100' },
            {
              label: 'Background scans',
              value: `${stats.tokensScanned} launches · ${stats.narrativesSeen} narratives`,
              tone: 'text-slate-100',
            },
          ].map((cell) => (
            <div key={cell.label} className="bg-ink-800/90 px-3 py-2">
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-mute">{cell.label}</p>
              <p className={cls('mt-0.5 truncate text-[12px] font-bold tabular-nums', cell.tone)}>{cell.value}</p>
            </div>
          ))}
        </div>
      </Panel>

      {/* ── Open positions ─────────────────────────────────────── */}
      <Panel>
        <PanelHeader
          title="Open paper positions"
          icon={<Target size={14} />}
          sub="Auto take-profit and trailing stop run on every engine tick, even while the engine is disarmed."
          right={
            <Badge tone={positions.length > 0 ? 'neon' : 'muted'}>
              {positions.length} open · equity {fmtMoney(stats.equityUsd)}
            </Badge>
          }
        />
        {positions.length === 0 ? (
          <EmptyState
            icon={<Crosshair size={24} />}
            title="No open positions"
            text="Arm the engine. Fresh launches that match a narrative and pass every risk gate are filled here on the paper book with simulated RPC routing, jitter and slippage."
          />
        ) : (
          <div className="grid gap-2 p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-3">
            {positions.map((pos) => (
              <PositionCard key={pos.id} pos={pos} now={now} onClose={(id) => void actions.closePosition(id)} />
            ))}
          </div>
        )}
      </Panel>

      <div className="grid gap-3 xl:grid-cols-2">
        {/* ── Left column ──────────────────────────────────────── */}
        <div className="min-w-0 space-y-3">
          <Panel>
            <PanelHeader
              title="AI auto-filter & risk gates"
              icon={<ShieldAlert size={14} />}
              sub="Every entry must pass mint/freeze revocation, top-10 concentration, LP burn, social match and insider risk."
            />
            <div className="grid gap-x-5 gap-y-3.5 p-3 sm:grid-cols-2 sm:p-4">
              <RangeSetting
                label="AI auto-filter threshold"
                value={cfg.autoFilterThreshold}
                min={0}
                max={100}
                step={1}
                display={`${cfg.autoFilterThreshold}%`}
                hint="Minimum narrative match score required before the engine may enter."
                onChange={(v) => updateConfig({ autoFilterThreshold: v })}
              />
              <RangeSetting
                label="Max insider risk"
                value={cfg.maxInsiderRisk}
                min={0}
                max={100}
                step={1}
                display={`${cfg.maxInsiderRisk}/100`}
                hint="Reject tokens whose dev / cluster insider risk is above this value."
                onChange={(v) => updateConfig({ maxInsiderRisk: v })}
              />
              <RangeSetting
                label="Max top-10 holders"
                value={cfg.maxTop10Holders}
                min={5}
                max={80}
                step={1}
                display={`${cfg.maxTop10Holders}%`}
                hint="Risk gate: concentration of the top 10 holder wallets."
                onChange={(v) => updateConfig({ maxTop10Holders: v })}
              />
              <RangeSetting
                label="Minimum liquidity"
                value={cfg.minLiquidityUsd}
                min={0}
                max={150000}
                step={5000}
                display={fmtUsd(cfg.minLiquidityUsd)}
                hint="Skip launches with less DEX liquidity than this."
                onChange={(v) => updateConfig({ minLiquidityUsd: v })}
              />
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Exit strategy & sizing"
              icon={<Target size={14} />}
              sub="Take-profit sells the whole paper position. The trailing stop locks in profit from the high-water mark."
            />
            <div className="grid gap-x-5 gap-y-3.5 p-3 sm:grid-cols-2 sm:p-4">
              <RangeSetting
                label="Take-profit multiple"
                value={cfg.takeProfitX}
                min={1.2}
                max={8}
                step={0.1}
                display={`${cfg.takeProfitX.toFixed(1)}x`}
                hint="Auto take-profit: sell the whole position at this multiple of entry."
                onChange={(v) => updateConfig({ takeProfitX: v })}
              />
              <RangeSetting
                label="Trailing stop"
                value={cfg.trailingStopPct}
                min={3}
                max={60}
                step={1}
                display={`${cfg.trailingStopPct}%`}
                hint="Exit when price falls this far from the highest price since entry."
                onChange={(v) => updateConfig({ trailingStopPct: v })}
              />
              <RangeSetting
                label="Hard stop-loss"
                value={cfg.stopLossPct}
                min={5}
                max={80}
                step={1}
                display={`${cfg.stopLossPct}%`}
                hint="Exit if price falls this far below entry before any profit."
                onChange={(v) => updateConfig({ stopLossPct: v })}
              />
              <RangeSetting
                label="Paper position size"
                value={cfg.positionSizeUsd}
                min={25}
                max={5000}
                step={25}
                display={fmtUsd(cfg.positionSizeUsd)}
                hint="USD amount committed per paper trade."
                onChange={(v) => updateConfig({ positionSizeUsd: v })}
              />
              <RangeSetting
                label="Max open positions"
                value={cfg.maxOpenPositions}
                min={1}
                max={10}
                step={1}
                display={`${cfg.maxOpenPositions}`}
                hint="Engine refuses new entries above this count."
                onChange={(v) => updateConfig({ maxOpenPositions: v })}
              />
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Autonomous strategies"
              icon={<Zap size={14} />}
              sub="The engine picks the first enabled strategy that fits a signal."
            />
            <div className="divide-y divide-ink-600/60 px-3 sm:px-4">
              {STRATEGY_INFO.map((s) => (
                <Toggle
                  key={s.id}
                  checked={cfg.strategies[s.id]}
                  onChange={(value) => updateConfig({ strategies: { [s.id]: value } })}
                  label={s.name}
                  hint={s.desc}
                />
              ))}
            </div>
          </Panel>
        </div>

        {/* ── Right column ─────────────────────────────────────── */}
        <div className="min-w-0 space-y-3">
          <Panel>
            <PanelHeader
              title="Stealth & execution"
              icon={<Crosshair size={14} />}
              sub="RPC rotation, jitter, dynamic slippage and priority fees simulate a stealthy order path."
              right={<Badge tone="aqua">{cfg.rpcEndpoints.length} RPC</Badge>}
            />
            <div className="p-3 sm:p-4">
              <div className="grid gap-x-5 gap-y-3.5 sm:grid-cols-2">
                <div className="space-y-3">
                  <div>
                    <p className="mb-1.5 text-[11px] text-slate-300">Slippage mode</p>
                    <Segmented
                      value={cfg.slippageMode}
                      onChange={(v) => updateConfig({ slippageMode: v })}
                      options={[
                        { value: 'dynamic', label: 'Dynamic' },
                        { value: 'fixed', label: 'Fixed' },
                      ]}
                    />
                  </div>
                  <RangeSetting
                    label="Base slippage"
                    value={cfg.baseSlippageBps}
                    min={10}
                    max={1000}
                    step={10}
                    display={`${(cfg.baseSlippageBps / 100).toFixed(2)}%`}
                    hint="Dynamic mode adds extra bps for volatility and thin liquidity."
                    onChange={(v) => updateConfig({ baseSlippageBps: Math.min(v, cfg.maxSlippageBps) })}
                  />
                  <RangeSetting
                    label="Max slippage cap"
                    value={cfg.maxSlippageBps}
                    min={50}
                    max={3000}
                    step={25}
                    display={`${(cfg.maxSlippageBps / 100).toFixed(2)}%`}
                    onChange={(v) => updateConfig({ maxSlippageBps: v })}
                  />
                </div>
                <div className="space-y-3">
                  <div>
                    <p className="mb-1.5 text-[11px] text-slate-300">Priority fee mode</p>
                    <Segmented
                      value={cfg.priorityFeeMode}
                      onChange={(v) => updateConfig({ priorityFeeMode: v })}
                      options={[
                        { value: 'low', label: 'Low' },
                        { value: 'medium', label: 'Med' },
                        { value: 'high', label: 'High' },
                        { value: 'dynamic', label: 'Dyn' },
                      ]}
                    />
                  </div>
                  <RangeSetting
                    label="Priority fee cap"
                    value={cfg.maxPriorityFeeLamports}
                    min={5000}
                    max={1000000}
                    step={5000}
                    display={`${cfg.maxPriorityFeeLamports.toLocaleString('en-US')} lamports`}
                    hint="Upper bound per order (1 SOL = 1,000,000,000 lamports)."
                    onChange={(v) => updateConfig({ maxPriorityFeeLamports: v })}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <RangeSetting
                      label="Jitter min"
                      value={cfg.jitterMinMs}
                      min={0}
                      max={2000}
                      step={10}
                      display={`${cfg.jitterMinMs} ms`}
                      onChange={(v) => updateConfig({ jitterMinMs: v })}
                    />
                    <RangeSetting
                      label="Jitter max"
                      value={cfg.jitterMaxMs}
                      min={0}
                      max={2000}
                      step={10}
                      display={`${cfg.jitterMaxMs} ms`}
                      onChange={(v) => updateConfig({ jitterMaxMs: v })}
                    />
                  </div>
                </div>
              </div>

              <Divider className="my-3" />

              <div className="grid gap-x-5 sm:grid-cols-2">
                <div>
                  <Toggle
                    checked={cfg.rpcRotation}
                    onChange={(v) => updateConfig({ rpcRotation: v })}
                    label="Rotate RPC endpoints"
                    hint="Round-robin across the pool below for each order."
                  />
                  <Toggle
                    checked={cfg.antiMev}
                    onChange={(v) => updateConfig({ antiMev: v })}
                    label="Anti-MEV flags"
                    hint="Tag every route as protected (bundle hint + private mempool)."
                  />
                </div>
                <div>
                  <Toggle
                    checked={cfg.bundleCheck}
                    onChange={(v) => updateConfig({ bundleCheck: v })}
                    label="Bundle check"
                    hint="Flag suspicious early buyer bundles before entry."
                  />
                  <Toggle
                    checked={cfg.liveData}
                    onChange={(v) => updateConfig({ liveData: v })}
                    label="DexScreener live enrichment"
                    hint="Search real pairs for narrative tickers (falls back to simulation on error)."
                  />
                </div>
              </div>

              <div className="mt-3">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="rpc-endpoints" className="text-[11px] text-slate-300">
                    RPC endpoint pool
                  </label>
                  <button type="button" onClick={applyRpc} className="btn btn-primary !px-2.5 !py-1 text-[10px]">
                    Apply RPCs
                  </button>
                </div>
                <textarea
                  id="rpc-endpoints"
                  value={rpcText}
                  rows={3}
                  spellCheck={false}
                  onFocus={() => {
                    rpcFocusedRef.current = true;
                  }}
                  onBlur={() => {
                    rpcFocusedRef.current = false;
                  }}
                  onChange={(e) => setRpcText(e.target.value)}
                  placeholder="https://api.mainnet-beta.solana.com"
                  className="input mt-1.5 resize-y font-mono text-[10.5px] leading-relaxed"
                />
                <p className="mt-1 text-[10px] leading-snug text-mute">
                  One URL per line (or comma separated). Logs show hostnames only. Rotation steps through this pool in order.
                </p>
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="AI brain & Telegram alerts"
              icon={<KeyRound size={14} />}
              sub="Session keys live in server memory only. Nothing is written to disk or sent back to the browser."
              right={
                <Badge tone={cfg.aiConfigured ? 'violet' : 'amber'}>
                  {cfg.aiConfigured ? 'AI LIVE' : 'FALLBACK'}
                </Badge>
              }
            />
            <div className="space-y-2.5 p-3 sm:p-4">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-ink-600/70 bg-ink-900/50 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-mute">AI provider</span>
                    <Badge tone={cfg.aiConfigured ? 'neon' : 'amber'}>
                      {cfg.aiConfigured ? `LIVE · ${cfg.aiSource === 'env' ? '.env' : 'session'}` : 'NOT SET'}
                    </Badge>
                  </div>
                  <p className="mt-1 truncate text-[10.5px] text-slate-300">
                    {cfg.aiConfigured ? `${cfg.aiModel} @ ${cfg.aiProviderHost} · ${cfg.aiKeyMask}` : 'Heuristic fallback active'}
                  </p>
                </div>
                <div className="rounded-lg border border-ink-600/70 bg-ink-900/50 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-mute">Telegram</span>
                    <Badge tone={cfg.telegramConfigured ? 'neon' : 'amber'}>
                      {cfg.telegramConfigured ? `READY · ${cfg.telegramSource === 'env' ? '.env' : 'session'}` : 'SIMULATED'}
                    </Badge>
                  </div>
                  <p className="mt-1 truncate text-[10.5px] text-slate-300">
                    {cfg.telegramConfigured
                      ? `${cfg.telegramTokenMask} · chat ${cfg.telegramChatIdSet ? 'set' : 'missing'}`
                      : 'Alerts are logged and rendered locally'}
                  </p>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  type="password"
                  value={aiKey}
                  onChange={(e) => setAiKey(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="AI API key (OpenRouter, Groq, Cerebras…)"
                  aria-label="AI API key"
                  className="input"
                />
                <input
                  type="password"
                  value={tgToken}
                  onChange={(e) => setTgToken(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Telegram bot token"
                  aria-label="Telegram bot token"
                  className="input"
                />
                <input
                  type="text"
                  value={tgChat}
                  onChange={(e) => setTgChat(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Telegram chat id"
                  aria-label="Telegram chat id"
                  className="input"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void saveKeys()} disabled={saving} className="btn btn-primary flex-1 sm:flex-none">
                  {saving ? <Loader2 size={13} className="animate-spin" /> : <KeyRound size={13} />}
                  Save keys to session
                </button>
                <button type="button" onClick={() => void runTest()} disabled={testing} className="btn btn-ghost flex-1 sm:flex-none">
                  {testing ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                  Send test alert
                </button>
              </div>
              {savedMsg ? <p className="text-[10.5px] leading-snug text-aqua">{savedMsg}</p> : null}
              {testMsg ? <p className="text-[10.5px] leading-snug text-slate-300">{testMsg}</p> : null}

              <p className="text-[10px] leading-relaxed text-mute">
                For permanent keys, copy <span className="text-slate-300">.env.example</span> to{' '}
                <span className="text-slate-300">.env</span> and set <span className="text-slate-300">AI_API_KEY</span>,{' '}
                <span className="text-slate-300">AI_BASE_URL</span>, <span className="text-slate-300">AI_MODEL</span>,{' '}
                <span className="text-slate-300">SOLANA_RPC_URL</span>, <span className="text-slate-300">TELEGRAM_BOT_TOKEN</span>{' '}
                and <span className="text-slate-300">TELEGRAM_CHAT_ID</span>. Wallet private keys are never requested here, and
                live trading stays locked in this build.
              </p>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Recent paper trades"
              icon={<Target size={14} />}
              right={<Badge tone={stats.closedTrades > 0 ? (stats.realizedPnlUsd >= 0 ? 'neon' : 'danger') : 'muted'}>{stats.closedTrades} closed</Badge>}
            />
            {trades.length === 0 ? (
              <EmptyState icon={<Target size={22} />} title="No closed trades yet" text="Closed paper trades appear here with exit reason and P&L. Take-profit, trailing stop and stop-loss all close positions automatically." />
            ) : (
              <div className="divide-y divide-ink-600/60">
                {trades.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[11px] sm:px-4">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-100">
                        ${t.symbol}{' '}
                        <span className="ml-1 text-[9.5px] font-normal uppercase tracking-wider text-mute">
                          {STRATEGY_SHORT[t.strategy]} · {t.exitReason}
                        </span>
                      </p>
                      <p className="mt-0.5 truncate text-[10px] text-mute">
                        {fmtPrice(t.entryPrice)} → {fmtPrice(t.exitPrice)} · {fmtUsd(t.amountUsd)} · {timeAgo(t.closedAt, now)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className={cls('font-bold tabular-nums', t.pnlUsd >= 0 ? 'text-neon' : 'text-danger')}>{fmtPct(t.pnlPct)}</p>
                      <p className="text-[10px] tabular-nums text-mute">{fmtSignedMoney(t.pnlUsd)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel>
            <PanelHeader
              title="Telegram delivery log"
              icon={<Send size={14} />}
              sub="Every snipe and exit alert is recorded, even when Telegram is not configured."
              right={<Badge tone={cfg.telegramConfigured ? 'neon' : 'muted'}>{stats.alertsSent} alerts</Badge>}
            />
            {alerts.length === 0 ? (
              <EmptyState icon={<Send size={22} />} title="No alerts yet" text="When the engine opens or closes a paper position, the alert card is shown here with its delivery status." />
            ) : (
              <div className="divide-y divide-ink-600/60">
                {alerts.map((a) => (
                  <div key={a.id} className="px-3 py-2 sm:px-4">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <Badge tone={a.kind === 'exit' ? 'aqua' : a.kind === 'test' ? 'violet' : 'neon'}>{a.kind}</Badge>
                      <span className="font-semibold text-slate-100">${a.symbol}</span>
                      <Badge tone={a.delivery === 'sent' ? 'neon' : a.delivery === 'failed' ? 'danger' : 'amber'}>
                        {a.delivery}
                      </Badge>
                      <span className="ml-auto text-mute">{timeAgo(a.ts, now)}</span>
                    </div>
                    <p className="mt-1 line-clamp-2 whitespace-pre-line text-[10px] leading-snug text-mute" title={a.text}>
                      {a.text.split('\n').filter(Boolean).slice(0, 3).join(' · ')}
                    </p>
                    {a.error ? <p className="mt-0.5 text-[10px] text-danger">{a.error}</p> : null}
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
