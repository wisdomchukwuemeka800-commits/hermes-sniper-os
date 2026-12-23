import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { cls } from '../lib/format';

export type Tone = 'neon' | 'aqua' | 'pink' | 'amber' | 'danger' | 'muted' | 'slate' | 'violet';

const TONE_BADGE: Record<Tone, string> = {
  neon: 'border-neon/40 bg-neon/10 text-neon',
  aqua: 'border-aqua/40 bg-aqua/10 text-aqua',
  pink: 'border-pink/40 bg-pink/10 text-pink',
  amber: 'border-amber/40 bg-amber/10 text-amber',
  danger: 'border-danger/40 bg-danger/10 text-danger',
  muted: 'border-ink-500/80 bg-ink-700/50 text-mute',
  slate: 'border-ink-500 bg-ink-700/60 text-slate-300',
  violet: 'border-violet-400/40 bg-violet-400/10 text-violet-300',
};

const TONE_BAR: Record<Tone, string> = {
  neon: 'bg-neon',
  aqua: 'bg-aqua',
  pink: 'bg-pink',
  amber: 'bg-amber',
  danger: 'bg-danger',
  muted: 'bg-ink-500',
  slate: 'bg-slate-400',
  violet: 'bg-violet-400',
};

export const TONE_TEXT: Record<Tone, string> = {
  neon: 'text-neon',
  aqua: 'text-aqua',
  pink: 'text-pink',
  amber: 'text-amber',
  danger: 'text-danger',
  muted: 'text-mute',
  slate: 'text-slate-300',
  violet: 'text-violet-300',
};

export function Badge({
  tone = 'muted',
  className,
  children,
  title,
}: {
  tone?: Tone;
  className?: string;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cls(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-wider',
        TONE_BADGE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cls('panel', className)}>{children}</section>;
}

export function PanelHeader({
  title,
  icon,
  right,
  sub,
}: {
  title: string;
  icon?: ReactNode;
  right?: ReactNode;
  sub?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-2 border-b border-ink-600/70 px-3 py-2.5 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        {icon ? <span className="text-neon">{icon}</span> : null}
        <div className="min-w-0">
          <h2 className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-200">{title}</h2>
          {sub ? <p className="mt-0.5 text-[10px] leading-snug text-mute">{sub}</p> : null}
        </div>
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  );
}

export function Meter({ value, tone = 'neon', className }: { value: number; tone?: Tone; className?: string }) {
  const width = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className={cls('h-1.5 w-full overflow-hidden rounded-full bg-ink-700', className)}>
      <div
        className={cls('h-full rounded-full transition-[width] duration-500', TONE_BAR[tone])}
        style={{ width: `${width}%` }}
      />
    </div>
  );
}

export function CopyButton({ text, className, label = 'Copy' }: { text: string; className?: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 1300);
    } catch {
      setCopied(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied' : label}
      className={cls(
        'inline-flex shrink-0 items-center justify-center rounded-md border border-ink-600 bg-ink-900/70 p-1 text-mute transition hover:border-neon/40 hover:text-neon active:scale-95',
        copied && 'border-neon/50 text-neon',
        className,
      )}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <div className="min-w-0">
        <p className="text-[11px] font-medium text-slate-200">{label}</p>
        {hint ? <p className="mt-0.5 text-[10px] leading-snug text-mute">{hint}</p> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cls(
          'relative mt-0.5 h-5 w-10 shrink-0 rounded-full border transition-colors',
          checked ? 'border-neon/60 bg-neon/25' : 'border-ink-500 bg-ink-700',
        )}
      >
        <span
          className={cls(
            'absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full transition-all',
            checked ? 'left-[22px] bg-neon shadow-glow-neon' : 'left-[3px] bg-slate-400',
          )}
        />
      </button>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  fullWidth = false,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
  fullWidth?: boolean;
}) {
  return (
    <div
      className={cls(
        'inline-flex rounded-lg border border-ink-600 bg-ink-900/70 p-0.5',
        fullWidth && 'flex w-full',
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cls(
              'rounded-md px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider transition-colors',
              fullWidth && 'flex-1',
              active ? 'bg-neon/15 text-neon shadow-[inset_0_0_0_1px_rgba(184,255,60,0.35)]' : 'text-mute hover:text-slate-200',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function RangeSetting({
  label,
  value,
  min,
  max,
  step = 1,
  display,
  hint,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display: string;
  hint?: string;
  onChange: (value: number) => void;
}) {
  const [local, setLocal] = useState(value);
  const activeRef = useRef(false);
  const releaseTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!activeRef.current) setLocal(value);
  }, [value]);

  useEffect(
    () => () => {
      if (releaseTimer.current) window.clearTimeout(releaseTimer.current);
    },
    [],
  );

  const begin = () => {
    activeRef.current = true;
    if (releaseTimer.current) window.clearTimeout(releaseTimer.current);
  };

  const release = () => {
    if (releaseTimer.current) window.clearTimeout(releaseTimer.current);
    releaseTimer.current = window.setTimeout(() => {
      activeRef.current = false;
    }, 550);
  };

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] text-slate-300">{label}</span>
        <span className="text-[11px] font-bold tabular-nums text-neon">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={local}
        aria-label={label}
        onPointerDown={begin}
        onPointerUp={release}
        onTouchStart={begin}
        onTouchEnd={release}
        onKeyDown={begin}
        onKeyUp={release}
        onBlur={() => {
          activeRef.current = false;
        }}
        onChange={(event) => {
          const next = Number(event.target.value);
          setLocal(next);
          onChange(next);
        }}
        className="mt-1.5 w-full cursor-pointer"
      />
      {hint ? <p className="mt-0.5 text-[10px] leading-snug text-mute">{hint}</p> : null}
    </div>
  );
}

export function Stat({
  label,
  value,
  sub,
  tone = 'slate',
  icon,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: Tone;
  icon?: ReactNode;
}) {
  return (
    <div className="panel px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-mute">{label}</span>
        {icon ? <span className={TONE_TEXT[tone]}>{icon}</span> : null}
      </div>
      <p className={cls('mt-1 truncate text-base font-extrabold tabular-nums sm:text-lg', TONE_TEXT[tone])}>{value}</p>
      {sub ? <p className="mt-0.5 truncate text-[10px] text-mute">{sub}</p> : null}
    </div>
  );
}

export function EmptyState({ icon, title, text }: { icon?: ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      {icon ? <div className="text-mute">{icon}</div> : null}
      <p className="text-xs font-semibold text-slate-300">{title}</p>
      <p className="max-w-sm text-[11px] leading-relaxed text-mute">{text}</p>
    </div>
  );
}

export function Divider({ className }: { className?: string }) {
  return <div className={cls('h-px w-full bg-ink-600/70', className)} />;
}
