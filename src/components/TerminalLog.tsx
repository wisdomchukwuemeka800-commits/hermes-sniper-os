import { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, Terminal } from 'lucide-react';
import type { LogEntry, LogLevel } from '../../shared/types';
import { clockTime, cls, fmtAge } from '../lib/format';

const LEVEL_BADGE: Record<LogLevel, string> = {
  INFO: 'text-slate-300 border-ink-500 bg-ink-700/50',
  SCAN: 'text-aqua border-aqua/40 bg-aqua/10',
  AI: 'text-violet-300 border-violet-400/40 bg-violet-400/10',
  SNIPE: 'text-neon border-neon/40 bg-neon/10',
  RISK: 'text-danger border-danger/40 bg-danger/10',
  ALERT: 'text-amber border-amber/40 bg-amber/10',
  WARN: 'text-amber border-amber/40 bg-amber/10',
  EXIT: 'text-slate-50 border-slate-300/40 bg-slate-400/10',
};

const LEVEL_TEXT: Record<LogLevel, string> = {
  INFO: 'text-slate-300',
  SCAN: 'text-slate-200',
  AI: 'text-violet-200/90',
  SNIPE: 'text-neon/90',
  RISK: 'text-danger/90',
  ALERT: 'text-amber-100/90',
  WARN: 'text-amber-100/90',
  EXIT: 'text-slate-50',
};

export function TerminalLog({
  logs,
  className,
  bodyClassName,
  now,
}: {
  logs: LogEntry[];
  className?: string;
  bodyClassName?: string;
  now: number;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);
  const [stick, setStick] = useState(true);
  const lastId = logs.length ? logs[logs.length - 1].id : 0;
  const lastTs = logs.length ? logs[logs.length - 1].ts : 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 56;
    stickRef.current = nearBottom;
    setStick(nearBottom);
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    setStick(true);
    el.scrollTop = el.scrollHeight;
  };

  return (
    <div className={cls('panel flex min-h-0 flex-col overflow-hidden', className)}>
      <div className="flex items-center justify-between gap-2 border-b border-ink-600/70 px-3 py-2">
        <div className="flex items-center gap-2">
          <Terminal size={13} className="text-neon" />
          <span className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-slate-200">Live terminal</span>
          <span className="rounded border border-ink-600 bg-ink-900/70 px-1.5 py-0.5 text-[9.5px] tabular-nums text-mute">
            {logs.length}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[9.5px] uppercase tracking-wider text-mute">
          <span className={cls('h-1.5 w-1.5 rounded-full', stick ? 'animate-pulse-dot bg-neon' : 'bg-amber')} />
          {stick ? 'Auto-scroll' : 'Paused'}
        </div>
      </div>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className={cls('terminal-scroll relative overflow-y-auto px-2.5 py-2 text-[10.5px] leading-[1.65] sm:px-3 sm:text-[11px]', bodyClassName ?? 'h-72 lg:h-[640px]')}
      >
        {logs.length === 0 ? (
          <p className="px-1 py-4 text-mute">Waiting for the first engine event…</p>
        ) : (
          logs.map((log) => (
            <div key={log.id} className="flex items-start gap-1.5 py-[1px]">
              <span className="hidden shrink-0 tabular-nums text-mute/70 sm:inline">{clockTime(log.ts)}</span>
              <span
                className={cls(
                  'w-[44px] shrink-0 rounded border px-1 text-center text-[9px] font-bold leading-[15px] tracking-wide',
                  LEVEL_BADGE[log.level],
                )}
              >
                {log.level}
              </span>
              <span className="shrink-0 text-mute">[{log.module}]</span>
              <span className={cls('min-w-0 break-words', LEVEL_TEXT[log.level])}>{log.message}</span>
            </div>
          ))
        )}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-ink-600/70 px-3 py-1.5 text-[9.5px] text-mute">
        <span className="truncate">last event {lastTs ? fmtAge(Math.max(0, (now - lastTs) / 1000)) + ' ago' : '—'}</span>
        {!stick ? (
          <button
            type="button"
            onClick={jumpToLatest}
            className="inline-flex items-center gap-1 rounded border border-neon/40 bg-neon/10 px-1.5 py-0.5 font-bold uppercase tracking-wider text-neon"
          >
            <ArrowDownToLine size={10} /> Latest
          </button>
        ) : null}
      </div>
    </div>
  );
}
