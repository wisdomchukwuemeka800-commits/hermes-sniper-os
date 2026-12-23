import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlaskConical,
  LineChart,
  Play,
  RefreshCw,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type {
  BacktestReport,
  BacktestRequest,
  BacktestScenarioId,
  BacktestScenarioInfo,
  BacktestSweepResult,
  EngineState,
} from '../../shared/types';
import type { EngineActions } from '../hooks/useEngine';
import { api } from '../lib/api';
import { cls, clockTime, fmtPct, fmtPrice, fmtUsd } from '../lib/format';
import { Badge, EmptyState, Panel, PanelHeader, RangeSetting, Stat } from './ui';

const EVENT_TONE: Record<string, string> = {
  entry: 'text-neon',
  skip: 'text-mute',
  tp: 'text-aqua',
  exit: 'text-slate-200',
};

function EquityChart({ report }: { report: BacktestReport }) {
  const points = report.equityCurve;
  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const w = 600;
    const h = 160;
    const pad = 8;
    const start = report.params.startingBalanceUsd;
    let min = Math.min(start, ...points.map((p) => p.equity));
    let max = Math.max(start, ...points.map((p) => p.equity));
    if (max === min) {
      max += 1;
      min -= 1;
    }
    const x = (i: number) => pad + (i / (points.length - 1)) * (w - pad * 2);
    const y = (v: number) => pad + (1 - (v - min) / (max - min)) * (h - pad * 2);
    const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.equity).toFixed(1)}`).join(' ');
    const area = `${pad},${h - pad} ${line} ${w - pad},${h - pad}`;
    return { w, h, line, area, baseY: y(start), min, max };
  }, [points, report.params.startingBalanceUsd]);

  if (!geo) {
    return <p className="px-3 py-6 text-center text-[11px] text-mute">Not enough candles to draw an equity curve.</p>;
  }
  const up = report.totalRoiPct >= 0;
  return (
    <div className="px-3 pb-3 pt-2 sm:px-4">
      <svg viewBox={`0 0 ${geo.w} ${geo.h}`} preserveAspectRatio="none" className="h-36 w-full sm:h-44" role="img" aria-label="Equity curve">
        <defs>
          <linearGradient id="bt-equity-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={up ? '#b8ff3c' : '#ff4d6d'} stopOpacity="0.28" />
            <stop offset="100%" stopColor={up ? '#b8ff3c' : '#ff4d6d'} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="8" y1={geo.baseY} x2={geo.w - 8} y2={geo.baseY} stroke="#334155" strokeWidth="1" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        <polygon points={geo.area} fill="url(#bt-equity-fill)" />
        <polyline
          points={geo.line}
          fill="none"
          stroke={up ? '#b8ff3c' : '#ff4d6d'}
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="mt-1 flex items-center justify-between text-[10px] tabular-nums text-mute">
        <span>Start {fmtUsd(report.params.startingBalanceUsd)}</span>
        <span>
          Low {fmtUsd(geo.min)} · High {fmtUsd(geo.max)}
        </span>
        <span>End {fmtUsd(report.finalEquityUsd)}</span>
      </div>
    </div>
  );
}

export function BacktestLab({ state, actions }: { state: EngineState; actions: EngineActions }) {
  const cfg = state.config;
  const [scenarios, setScenarios] = useState<BacktestScenarioInfo[]>([]);
  const [scenario, setScenario] = useState<BacktestScenarioId>('viral-runner');
  const [datasetText, setDatasetText] = useState('');
  const [fileName, setFileName] = useState('');
  const [slippagePct, setSlippagePct] = useState(1);
  const [latencySeconds, setLatencySeconds] = useState(2);
  const [report, setReport] = useState<BacktestReport | null>(null);
  const [sweep, setSweep] = useState<BacktestSweepResult | null>(null);
  const [busy, setBusy] = useState<'run' | 'sweep' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applyMsg, setApplyMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getBacktestScenarios()
      .then((res) => {
        if (!cancelled && Array.isArray(res.scenarios)) setScenarios(res.scenarios);
      })
      .catch(() => {
        /* scenario buttons still work with local ids if the API is unreachable */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const usingDataset = datasetText.trim().length > 0;

  const buildRequest = (): BacktestRequest => {
    const baseParams = {
      autoFilterThreshold: cfg.autoFilterThreshold,
      minLiquidityUsd: cfg.minLiquidityUsd,
      maxTop10Holders: cfg.maxTop10Holders,
      maxInsiderRisk: cfg.maxInsiderRisk,
      takeProfitX: cfg.takeProfitX,
      trailingStopPct: cfg.trailingStopPct,
      stopLossPct: cfg.stopLossPct,
      positionSizeUsd: cfg.positionSizeUsd,
      maxOpenPositions: cfg.maxOpenPositions,
      slippagePct,
      latencySeconds,
    };
    if (usingDataset) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(datasetText);
      } catch {
        throw new Error('Dataset is not valid JSON. Paste an OHLCV array or upload a .json file.');
      }
      return { dataset: parsed, datasetName: fileName || 'Pasted dataset', params: baseParams };
    }
    return { scenario, params: baseParams };
  };

  const run = async () => {
    setError(null);
    setApplyMsg(null);
    setBusy('run');
    try {
      const res = await api.runBacktest(buildRequest());
      setReport(res.report);
      setSweep(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest failed');
    } finally {
      setBusy(null);
    }
  };

  const runSweep = async () => {
    setError(null);
    setApplyMsg(null);
    setBusy('sweep');
    try {
      const res = await api.sweepBacktest(buildRequest());
      setSweep(res.sweep);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Parameter sweep failed');
    } finally {
      setBusy(null);
    }
  };

  const onFile = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setApplyMsg(null);
    try {
      const text = await file.text();
      JSON.parse(text);
      setDatasetText(text);
      setFileName(file.name);
      setReport(null);
      setSweep(null);
    } catch {
      setError(`${file.name} is not valid JSON.`);
    }
  };

  const clearDataset = () => {
    setDatasetText('');
    setFileName('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const applyBest = () => {
    const best = sweep?.best;
    if (!best) return;
    actions.updateConfig({
      autoFilterThreshold: best.params.autoFilterThreshold,
      stopLossPct: best.params.stopLossPct,
      takeProfitX: best.params.takeProfitX,
      trailingStopPct: best.params.trailingStopPct,
    });
    setApplyMsg(
      `Applied to the paper engine: threshold ${best.params.autoFilterThreshold}% · stop ${best.params.stopLossPct}% · TP ${best.params.takeProfitX}x · trail ${best.params.trailingStopPct}%.`,
    );
  };

  const scenarioLabel = (id: BacktestScenarioId): string => scenarios.find((s) => s.id === id)?.label ?? id;

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
      {/* ── Setup ─────────────────────────────────────────────── */}
      <div className="space-y-3">
        <Panel>
          <PanelHeader
            title="Backtest Lab"
            icon={<FlaskConical size={14} />}
            sub="Replay historical launches through the same risk gates and exit rules as the paper sniper."
            right={<Badge tone="violet">replay</Badge>}
          />

          <div className="space-y-3 p-3">
            <div>
              <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-mute">Scenario</p>
              <div className="grid grid-cols-2 gap-1.5">
                {(scenarios.length
                  ? scenarios
                  : ([
                      { id: 'viral-runner', label: '10x Viral Narrative Runner' },
                      { id: 'slow-rug', label: 'Slow Rug / Liquidity Drain' },
                      { id: 'dev-bundle', label: 'Dev Bundle Dump' },
                      { id: 'cto-bounce', label: 'CTO Retracement Bounce' },
                    ] as Array<Pick<BacktestScenarioInfo, 'id' | 'label'>>)
                ).map((s) => {
                  const active = !usingDataset && scenario === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        setScenario(s.id);
                        clearDataset();
                      }}
                      className={cls(
                        'rounded-lg border px-2 py-2 text-left text-[10.5px] font-semibold leading-snug transition-colors',
                        active
                          ? 'border-neon/50 bg-neon/10 text-neon'
                          : 'border-ink-600 bg-ink-900/60 text-slate-300 hover:border-neon/30 hover:text-slate-100',
                      )}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
              {scenarios.length ? (
                <p className="mt-1.5 text-[10px] leading-snug text-mute">
                  {scenarios.find((s) => s.id === scenario)?.description}
                </p>
              ) : null}
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-mute">OHLCV JSON dataset (optional)</p>
                {usingDataset ? (
                  <button type="button" onClick={clearDataset} className="text-[10px] font-semibold text-aqua hover:underline">
                    clear file
                  </button>
                ) : null}
              </div>
              <label
                className={cls(
                  'flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-[11px] font-semibold transition-colors',
                  usingDataset ? 'border-aqua/50 bg-aqua/5 text-aqua' : 'border-ink-600 text-slate-300 hover:border-neon/40 hover:text-neon',
                )}
              >
                <Upload size={13} />
                {usingDataset ? `Loaded: ${fileName || 'pasted dataset'}` : 'Upload .json file'}
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={(e) => void onFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <textarea
                value={datasetText}
                onChange={(e) => {
                  setDatasetText(e.target.value);
                  if (!e.target.value.trim()) setFileName('');
                }}
                rows={4}
                spellCheck={false}
                placeholder='[{"address":"So111...","timestamp":1767225600,"open":0.0002,"high":0.00024,"low":0.00019,"close":0.00023,"volume":42000}]'
                aria-label="Paste OHLCV JSON dataset"
                className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-950/70 p-2 font-mono text-[10px] leading-snug text-slate-200 placeholder:text-mute/70 focus:border-neon/50 focus:outline-none"
              />
              <p className="mt-1 text-[10px] leading-snug text-mute">
                Each row: token address (optional for one token), timestamp, open, high, low, close, volume. Missing risk metadata is
                derived from the address. A pasted dataset overrides the selected scenario.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <RangeSetting
                label="Slippage"
                value={slippagePct}
                min={0}
                max={10}
                step={0.1}
                display={`${slippagePct.toFixed(1)}%`}
                hint="Applied on entry and exit fills."
                onChange={setSlippagePct}
              />
              <RangeSetting
                label="Entry latency"
                value={latencySeconds}
                min={0}
                max={120}
                step={1}
                display={`${latencySeconds}s`}
                hint="Delay from signal to fill."
                onChange={setLatencySeconds}
              />
            </div>

            <div className="rounded-lg border border-ink-600/70 bg-ink-900/40 px-2.5 py-2 text-[10px] leading-snug text-mute">
              Replay uses the live paper settings: threshold ≥{cfg.autoFilterThreshold}% · stop {cfg.stopLossPct}% · trail {cfg.trailingStopPct}% ·
              TP {cfg.takeProfitX}x (then {cfg.takeProfitX + 1}x, {cfg.takeProfitX + 3}x) · max insider {cfg.maxInsiderRisk} · top10 {cfg.maxTop10Holders}% ·
              min liquidity {fmtUsd(cfg.minLiquidityUsd)}.
            </div>

            {error ? (
              <p className="rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 text-[11px] leading-snug text-danger">{error}</p>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void run()}
                disabled={busy !== null}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-neon/60 bg-neon/15 px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-neon transition hover:bg-neon/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'run' ? <RefreshCw size={13} className="animate-spin" /> : <Play size={13} />}
                {busy === 'run' ? 'Running' : 'Run backtest'}
              </button>
              <button
                type="button"
                onClick={() => void runSweep()}
                disabled={busy !== null}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-400/50 bg-violet-400/10 px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-violet-300 transition hover:bg-violet-400/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'sweep' ? <RefreshCw size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {busy === 'sweep' ? 'Learning' : 'Auto-learn'}
              </button>
            </div>
            <p className="text-[10px] leading-snug text-mute">
              Auto-learn tests 81 stop-loss / take-profit / trailing / threshold combinations on the selected data and recommends the best win rate.
            </p>
          </div>
        </Panel>
      </div>

      {/* ── Results ───────────────────────────────────────────── */}
      <div className="min-w-0 space-y-3">
        {!report && !sweep ? (
          <Panel>
            <PanelHeader title="Performance report" icon={<LineChart size={14} />} sub="Equity curve, metrics and a trade-by-trade replay log." />
            <EmptyState
              icon={<FlaskConical size={22} />}
              title="No backtest yet"
              text="Pick a scenario or paste an OHLCV dataset, then run a backtest. The replay shows why each token was bought, skipped or stopped out."
            />
          </Panel>
        ) : null}

        {report ? (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
              <Stat label="Total trades" value={String(report.totalTrades)} sub={`${report.wins}W / ${report.losses}L`} tone="slate" />
              <Stat label="Win rate" value={`${report.winRatePct.toFixed(1)}%`} sub={`${report.wins} of ${report.totalTrades}`} tone={report.winRatePct >= 50 ? 'neon' : 'amber'} />
              <Stat
                label="Total ROI"
                value={fmtPct(report.totalRoiPct)}
                sub={`End ${fmtUsd(report.finalEquityUsd)}`}
                tone={report.totalRoiPct >= 0 ? 'neon' : 'danger'}
                icon={report.totalRoiPct >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
              />
              <Stat label="Max drawdown" value={`${report.maxDrawdownPct.toFixed(2)}%`} sub="peak to trough" tone={report.maxDrawdownPct > 25 ? 'danger' : 'amber'} />
              <Stat label="Profit factor" value={report.profitFactor >= 99 ? '∞' : report.profitFactor.toFixed(2)} sub="gross win ÷ loss" tone="aqua" />
              <Stat label="Rugs avoided" value={String(report.rugsAvoided)} sub={`${report.skipped} skipped`} tone="violet" />
            </div>

            <Panel>
              <PanelHeader
                title="Equity curve"
                icon={<LineChart size={14} />}
                sub={`${report.label} · ${report.tokensReplayed} token(s) · ${report.candlesReplayed} candles · slippage ${report.params.slippagePct}% · latency ${report.params.latencySeconds}s`}
                right={<Badge tone={report.totalRoiPct >= 0 ? 'neon' : 'danger'}>{fmtPct(report.totalRoiPct)}</Badge>}
              />
              <EquityChart report={report} />
            </Panel>

            <Panel>
              <PanelHeader
                title="Trade-by-trade replay"
                icon={<FlaskConical size={14} />}
                sub="Why each token was bought, skipped, took profit or stopped out."
                right={<Badge tone="muted">{report.events.length} events</Badge>}
              />
              <div className="max-h-96 overflow-y-auto">
                {report.events.length === 0 ? (
                  <p className="px-3 py-6 text-center text-[11px] text-mute">No events. The dataset had no entries that matched the rules.</p>
                ) : (
                  <ul className="divide-y divide-ink-600/50">
                    {report.events.map((ev, i) => (
                      <li key={`${ev.ts}-${ev.mint}-${ev.type}-${i}`} className="px-3 py-2 sm:px-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-mute">{clockTime(ev.ts)}</span>
                            <span
                              className={cls(
                                'shrink-0 rounded px-1 py-px text-[9px] font-bold uppercase tracking-wider',
                                ev.type === 'entry' && 'bg-neon/15 text-neon',
                                ev.type === 'skip' && 'bg-ink-700 text-mute',
                                ev.type === 'tp' && 'bg-aqua/15 text-aqua',
                                ev.type === 'exit' && (ev.pnlUsd !== undefined && ev.pnlUsd < 0 ? 'bg-danger/15 text-danger' : 'bg-neon/15 text-neon'),
                              )}
                            >
                              {ev.type === 'tp' ? 'TP' : ev.type}
                            </span>
                            <span className={cls('truncate text-[11px] font-bold', EVENT_TONE[ev.type])}>${ev.symbol}</span>
                          </div>
                          <div className="shrink-0 text-right text-[10px] tabular-nums leading-tight">
                            <p className="text-slate-300">{fmtPrice(ev.price)}</p>
                            {ev.pnlPct !== undefined ? (
                              <p className={cls('font-bold', ev.pnlPct >= 0 ? 'text-neon' : 'text-danger')}>{fmtPct(ev.pnlPct)}</p>
                            ) : null}
                          </div>
                        </div>
                        <p className="mt-0.5 break-words text-[10.5px] leading-snug text-mute">{ev.reason}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
          </>
        ) : null}

        {sweep ? (
          <Panel>
            <PanelHeader
              title="Auto-learn / parameter sweep"
              icon={<Sparkles size={14} />}
              sub={`${sweep.evaluated} combinations tested · ranked by win rate, then ROI and profit factor`}
              right={sweep.best ? <Badge tone="violet">best {sweep.best.winRatePct.toFixed(1)}% WR</Badge> : null}
            />
            {!sweep.best ? (
              <EmptyState icon={<Sparkles size={22} />} title="No result" text="The sweep produced no candidates for this dataset." />
            ) : (
              <>
                <div className="border-b border-ink-600/70 p-3">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Stat label="Threshold" value={`${sweep.best.params.autoFilterThreshold}%`} tone="slate" />
                    <Stat label="Stop loss" value={`${sweep.best.params.stopLossPct}%`} tone="amber" />
                    <Stat label="Take profit" value={`${sweep.best.params.takeProfitX}x`} tone="neon" />
                    <Stat label="Trailing stop" value={`${sweep.best.params.trailingStopPct}%`} tone="aqua" />
                  </div>
                  <button
                    type="button"
                    onClick={applyBest}
                    className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-neon/60 bg-neon/15 px-3 py-2.5 text-[11px] font-bold uppercase tracking-wider text-neon transition hover:bg-neon/25"
                  >
                    <Sparkles size={13} />
                    Apply best settings to live paper engine
                  </button>
                  {applyMsg ? <p className="mt-2 text-[10.5px] leading-snug text-aqua">{applyMsg}</p> : null}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-left text-[10.5px]">
                    <thead className="text-[9.5px] uppercase tracking-wider text-mute">
                      <tr className="border-b border-ink-600/60">
                        <th className="px-3 py-1.5 font-semibold">#</th>
                        <th className="px-2 py-1.5 font-semibold">Threshold</th>
                        <th className="px-2 py-1.5 font-semibold">Stop</th>
                        <th className="px-2 py-1.5 font-semibold">TP</th>
                        <th className="px-2 py-1.5 font-semibold">Trail</th>
                        <th className="px-2 py-1.5 font-semibold">Trades</th>
                        <th className="px-2 py-1.5 font-semibold">Win rate</th>
                        <th className="px-2 py-1.5 font-semibold">ROI</th>
                        <th className="px-3 py-1.5 font-semibold">Drawdown</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums text-slate-300">
                      {sweep.candidates.slice(0, 8).map((c, i) => (
                        <tr key={`${c.params.autoFilterThreshold}-${c.params.stopLossPct}-${c.params.takeProfitX}-${c.params.trailingStopPct}`} className={cls('border-b border-ink-700/50', i === 0 && 'bg-neon/5')}>
                          <td className="px-3 py-1.5 text-mute">{i + 1}</td>
                          <td className="px-2 py-1.5">{c.params.autoFilterThreshold}%</td>
                          <td className="px-2 py-1.5">{c.params.stopLossPct}%</td>
                          <td className="px-2 py-1.5">{c.params.takeProfitX}x</td>
                          <td className="px-2 py-1.5">{c.params.trailingStopPct}%</td>
                          <td className="px-2 py-1.5">{c.totalTrades}</td>
                          <td className={cls('px-2 py-1.5 font-bold', i === 0 ? 'text-neon' : 'text-slate-200')}>{c.winRatePct.toFixed(1)}%</td>
                          <td className={cls('px-2 py-1.5 font-semibold', c.totalRoiPct >= 0 ? 'text-neon' : 'text-danger')}>{fmtPct(c.totalRoiPct)}</td>
                          <td className="px-3 py-1.5">{c.maxDrawdownPct.toFixed(1)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Panel>
        ) : null}

        {report || sweep ? (
          <p className="px-1 text-[10px] leading-snug text-mute">
            Replay uses historical candles and simulated fills. It does not predict future prices.{' '}
            {usingDataset ? 'Rules come from the live paper engine' : `${scenarioLabel(scenario)} rules match the live paper engine`}, but results
            depend on the dataset quality and the friction settings.
          </p>
        ) : null}
      </div>
    </div>
  );
}
