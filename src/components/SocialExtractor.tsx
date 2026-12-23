import { useMemo, useState } from 'react';
import { Bot, Cpu, Crosshair, Loader2, Newspaper, Radio, Sparkles, Webhook } from 'lucide-react';
import type { EngineActions } from '../hooks/useEngine';
import type { EngineState, IngestResult, SourceKind } from '../../shared/types';
import { defaultSourceName } from '../lib/api';
import { cls, timeAgo } from '../lib/format';
import { sentimentTone, sourceGlyph, sourceTone } from '../lib/labels';
import { Badge, CopyButton, Divider, EmptyState, Meter, Panel, PanelHeader } from './ui';

const SOURCE_OPTIONS: Array<{ value: SourceKind; label: string }> = [
  { value: 'x', label: 'X post' },
  { value: 'news', label: 'News' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'webhook', label: 'Webhook' },
];

export function SocialExtractor({
  state,
  now,
  actions,
}: {
  state: EngineState;
  now: number;
  actions: Pick<EngineActions, 'ingestNarrative'>;
}) {
  const { config, narratives, engine } = state;
  const [text, setText] = useState('');
  const [source, setSource] = useState<SourceKind>('x');
  const [sourceName, setSourceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<IngestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const matchBySymbol = useMemo(() => {
    const map = new Map<string, number>();
    for (const token of state.tokens) map.set(token.symbol, token.narrativeMatch);
    return map;
  }, [state.tokens]);

  const sampleSymbol = state.tokens[0]?.symbol ?? 'FROGAI';

  const presets: Array<{ label: string; source: SourceKind; sourceName: string; text: string }> = [
    {
      label: 'X post',
      source: 'x',
      sourceName: 'X / @0xSniperette',
      text: `@0xSniperette: "$${sampleSymbol} is the cleanest AI Agents launch today. Dev wallet is 2 hops from a CEX, no bundle. Ape small, size up after 100k."`,
    },
    {
      label: 'News flash',
      source: 'news',
      sourceName: 'CoinDesk RSS',
      text: `BREAKING: AI Agents tokens surge as the narrative returns — $${sampleSymbol} leads early movers on pump.fun, +180% in 15 minutes`,
    },
    {
      label: 'Telegram call',
      source: 'telegram',
      sourceName: 'TG / @SolAlphaCalls',
      text: `ALPHA CALL | $${sampleSymbol} — fresh launch on pump.fun, AI Agents narrative heating up. Insider wallets already buying in block 2. Degen size only.`,
    },
    {
      label: 'Sector note',
      source: 'news',
      sourceName: 'The Block RSS',
      text: 'The Block: DePIN sector volume climbs 64% as traders rotate into AI Agents plays. Waiting for a clean dev wallet to ape.',
    },
  ];

  const applyPreset = (preset: (typeof presets)[number]) => {
    setText(preset.text);
    setSource(preset.source);
    setSourceName(preset.sourceName);
    setError(null);
    setResult(null);
  };

  const submit = async () => {
    const value = text.trim();
    if (!value) {
      setError('Paste a headline, post or call first, or pick a sample below.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const res = await actions.ingestNarrative({
        text: value,
        source,
        sourceName: sourceName.trim() || defaultSourceName(source),
      });
      setResult(res);
      if (res.ok) {
        setText('');
      } else {
        setError(res.error ?? 'Ingest failed');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ingest failed');
    } finally {
      setBusy(false);
    }
  };

  const sourceCounts = useMemo(() => {
    const counts: Record<SourceKind, number> = { x: 0, news: 0, telegram: 0, webhook: 0 };
    for (const n of narratives) counts[n.source] += 1;
    return counts;
  }, [narratives]);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const curlExample = [
    `curl -X POST ${origin}/api/webhook/telegram \\`,
    `  -H 'content-type: application/json' \\`,
    `  -d '{"text":"ALPHA CALL | $${sampleSymbol} — fresh launch, AI Agents narrative heating up","source":"telegram","sourceName":"TG / @SolAlphaCalls"}'`,
  ].join('\n');

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-3">
        <Panel>
          <PanelHeader
            title="Inject narrative"
            icon={<Sparkles size={14} />}
            sub="Paste a post, headline or call. HERMES extracts tickers, keywords + sentiment, then matches active launches."
            right={<Badge tone={config.aiConfigured ? 'violet' : 'amber'}>{config.aiConfigured ? 'AI' : 'FALLBACK'}</Badge>}
          />
          <div className="space-y-2.5 p-3 sm:p-4">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              maxLength={1200}
              placeholder={`ALPHA CALL | $${sampleSymbol} — fresh launch, AI Agents narrative heating up…`}
              className="input resize-y leading-relaxed"
            />

            <div>
              <p className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-mute">Source</p>
              <div className="grid grid-cols-4 gap-1">
                {SOURCE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setSource(opt.value)}
                    className={cls(
                      'rounded-md border px-1 py-1.5 text-[10px] font-bold uppercase tracking-wide transition-colors',
                      source === opt.value
                        ? 'border-neon/50 bg-neon/10 text-neon'
                        : 'border-ink-600 bg-ink-900/60 text-mute hover:text-slate-200',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <input
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              maxLength={48}
              placeholder={`Source name (optional) — ${defaultSourceName(source)}`}
              className="input"
            />

            <button type="button" onClick={() => void submit()} disabled={busy} className="btn btn-primary w-full">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Bot size={13} />}
              {busy ? 'Extracting narrative…' : 'Analyze & match tokens'}
            </button>
            {error ? <p className="text-[10.5px] leading-snug text-danger">{error}</p> : null}

            {result?.ok && result.narrative ? (
              <div className="rounded-lg border border-neon/30 bg-neon/5 p-2.5 text-[11px] leading-relaxed">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={result.narrative.simulated ? 'amber' : 'violet'}>
                    {result.narrative.simulated ? 'Heuristic fallback' : `AI · ${result.narrative.model}`}
                  </Badge>
                  <span className="font-bold text-slate-100">{result.narrative.narrativeName}</span>
                  <span className="text-mute">· sentiment {result.narrative.sentiment}/100</span>
                </div>
                <p className="mt-1 text-slate-300">{result.narrative.summary}</p>
                <p className="mt-1.5 text-[10.5px] text-mute">
                  {result.spawnedSymbol
                    ? `New launch $${result.spawnedSymbol} was added to the radar.`
                    : result.matchedSymbols && result.matchedSymbols.length > 0
                      ? `Matched active tokens → ${result.matchedSymbols.map((s) => `$${s}`).join(', ')}`
                      : 'No active token matched this item.'}
                </p>
              </div>
            ) : null}

            <div>
              <p className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-mute">Quick samples</p>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className="rounded-md border border-ink-600 bg-ink-900/60 px-2 py-1 text-[10px] font-semibold text-slate-300 transition-colors hover:border-aqua/40 hover:text-aqua"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            title="AI brain"
            icon={<Cpu size={14} />}
            right={<Badge tone={config.aiConfigured ? 'violet' : 'amber'}>{config.aiConfigured ? 'AI LIVE' : 'HEURISTIC'}</Badge>}
          />
          <div className="space-y-2 p-3 text-[11px] leading-relaxed text-slate-300 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-mute">Model</span>
              <span className="truncate font-semibold text-slate-100">{engine.aiProvider === 'ai' ? config.aiModel : 'deterministic extractor'}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-mute">AI key</span>
              <span className="text-slate-200">
                {config.aiConfigured ? `${config.aiSource === 'env' ? '.env' : 'session'} · ${config.aiKeyMask}` : 'not set'}
              </span>
            </div>
            <p className="text-[10.5px] leading-relaxed text-mute">
              With an AI key, each item is analysed by <span className="text-slate-300">{config.aiModel}</span> at{' '}
              <span className="text-slate-300">{config.aiProviderHost}</span> (OpenAI-compatible API).
              Without a key, the deterministic fallback still extracts tickers, keywords, category and sentiment locally.
            </p>
            <Divider />
            <div className="grid grid-cols-4 gap-1.5 text-center">
              {(['x', 'news', 'telegram', 'webhook'] as SourceKind[]).map((s) => (
                <div key={s} className="rounded-lg border border-ink-600/70 bg-ink-900/50 px-1 py-1.5">
                  <p className="text-[13px] font-extrabold tabular-nums text-slate-100">{sourceCounts[s]}</p>
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-mute">{sourceGlyph(s)}</p>
                </div>
              ))}
            </div>
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Webhook intake" icon={<Webhook size={14} />} sub="Send Telegram channel posts or custom webhooks. They run through the same extractor + matcher." />
          <div className="space-y-2 p-3 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1 text-[10px]">
                <Badge tone="aqua">POST /api/webhook/telegram</Badge>
                <Badge tone="muted">POST /api/webhook/social</Badge>
              </div>
              <CopyButton text={curlExample} label="Copy curl example" />
            </div>
            <pre className="overflow-x-auto rounded-lg border border-ink-600/70 bg-ink-950/80 p-2.5 text-[10px] leading-relaxed text-slate-300">
              {curlExample}
            </pre>
            <p className="text-[10px] leading-snug text-mute">
              Real RSS feeds are polled every 30s when <span className="text-slate-300">SOCIAL_FEEDS</span> is set in <span className="text-slate-300">.env</span>.
            </p>
          </div>
        </Panel>
      </div>

      <div className="min-w-0">
        <Panel className="overflow-hidden">
          <PanelHeader
            title="Narrative feed"
            icon={<Newspaper size={14} />}
            sub={`${narratives.length} tracked · auto-matched to active tickers`}
            right={
              <Badge tone={config.liveData ? 'neon' : 'muted'}>
                <Radio size={10} /> {config.liveData ? 'DexScreener enrich' : 'Simulated feed'}
              </Badge>
            }
          />
          {narratives.length === 0 ? (
            <EmptyState icon={<Newspaper size={24} />} title="No narratives yet" text="Inject one on the left or wait for the extractor to pick up the next headline." />
          ) : (
            <div className="max-h-none overflow-y-auto lg:max-h-[calc(100vh-170px)]">
              {narratives.map((n) => {
                const sTone = sentimentTone(n.sentiment);
                return (
                  <article key={n.id} className="animate-feed-in border-b border-ink-600/60 p-3 last:border-b-0 sm:p-3.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <Badge tone={sourceTone(n.source)}>
                        {sourceGlyph(n.source)} {n.sourceName}
                      </Badge>
                      <Badge tone={n.simulated ? 'amber' : 'violet'} title={n.simulated ? 'Deterministic heuristic extraction' : `AI model: ${n.model}`}>
                        {n.simulated ? 'Heuristic' : 'AI'}
                      </Badge>
                      <span className="text-mute">{timeAgo(n.createdAt, now)}</span>
                      <span className="ml-auto">
                        <Badge tone={sTone}>Sentiment {n.sentiment}</Badge>
                      </span>
                    </div>

                    <p className="mt-2 text-[12.5px] font-medium leading-snug text-slate-100">{n.headline}</p>
                    <p className="mt-1 text-[11px] leading-snug text-mute">{n.summary}</p>

                    <div className="mt-2 flex items-center gap-2">
                      <Meter value={n.sentiment} tone={sTone} className="max-w-[140px]" />
                      <span className="text-[10px] text-mute">
                        velocity {n.velocity}/min · {n.simulated ? 'fallback parser' : n.model}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      {n.tickers.length > 0 ? (
                        n.tickers.map((t) => (
                          <Badge key={t} tone={n.matchedSymbols.includes(t) ? 'neon' : 'aqua'}>
                            ${t}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-[10px] text-mute">no ticker in text</span>
                      )}
                      {n.keywords.slice(0, 5).map((k) => (
                        <span key={k} className="rounded border border-ink-600 bg-ink-900/50 px-1.5 py-0.5 text-[9.5px] text-mute">
                          {k}
                        </span>
                      ))}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px]">
                      <span className="inline-flex items-center gap-1 text-mute">
                        <Crosshair size={10} /> Matched:
                      </span>
                      {n.matchedSymbols.length > 0 ? (
                        n.matchedSymbols.map((s) => {
                          const match = matchBySymbol.get(s);
                          return (
                            <Badge key={s} tone="neon">
                              ${s}
                              {match !== undefined ? ` · ${match}%` : ''}
                            </Badge>
                          );
                        })
                      ) : (
                        <span className="text-mute">no active token yet</span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
