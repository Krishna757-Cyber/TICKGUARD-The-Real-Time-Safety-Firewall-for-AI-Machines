import { useEffect, useRef } from 'react';
import { animate, useReducedMotion } from 'framer-motion';

export type StatAccent = 'default' | 'qnx' | 'ai' | 'ok' | 'warn' | 'danger';

export interface StatProps {
  label: string;
  value: number | null | undefined;
  unit?: string;
  decimals?: number;
  accent?: StatAccent;
  stale?: boolean;
  caption?: string;
  size?: 'sm' | 'md' | 'lg';
  instant?: boolean;
}

const ACCENT_CLASSES: Record<StatAccent, string> = {
  default: 'text-ink-primary',
  qnx: 'text-qnx',
  ai: 'text-ai',
  ok: 'text-mode-normal',
  warn: 'text-mode-caution',
  danger: 'text-mode-stop',
};

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'text-lg',
  md: 'text-2xl',
  lg: 'text-3xl',
};

export function Stat({
  label,
  value,
  unit,
  decimals = 2,
  accent = 'default',
  stale = false,
  caption,
  size = 'md',
  instant = false,
}: StatProps) {
  const numRef = useRef<HTMLSpanElement | null>(null);
  const prevValRef = useRef<number | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const hasValue = value !== null && value !== undefined && Number.isFinite(value);

  useEffect(() => {
    const el = numRef.current;
    if (!el) return;
    if (!hasValue) {
      el.textContent = '—';
      prevValRef.current = null;
      return;
    }

    const target = value as number;
    const from = prevValRef.current;
    prevValRef.current = target;

    if (instant || prefersReducedMotion || from === null || Math.abs(target - from) < 1e-6) {
      el.textContent = target.toFixed(decimals);
      return;
    }

    const controls = animate(from, target, {
      duration: 0.2,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => {
        if (numRef.current) {
          numRef.current.textContent = latest.toFixed(decimals);
        }
      },
    });
    return () => controls.stop();
  }, [hasValue, value, decimals, instant, prefersReducedMotion]);

  const valueClass = stale && hasValue ? 'stale-value' : ACCENT_CLASSES[accent];

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-secondary">
        <span>{label}</span>
        {stale && hasValue && (
          <span className="rounded bg-surface-2 px-1 py-0.2 text-[10px] font-mono text-ink-secondary">
            stale
          </span>
        )}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span
          ref={numRef}
          className={`font-mono font-semibold tabular-nums tracking-tight ${SIZE_CLASSES[size]} ${valueClass}`}
        >
          {hasValue ? (value as number).toFixed(decimals) : '—'}
        </span>
        {unit && (
          <span className={`font-mono text-xs ${stale && hasValue ? 'text-ink-muted' : 'text-ink-secondary'}`}>
            {unit}
          </span>
        )}
      </div>
      {caption && <span className="text-xs text-ink-secondary">{caption}</span>}
    </div>
  );
}
