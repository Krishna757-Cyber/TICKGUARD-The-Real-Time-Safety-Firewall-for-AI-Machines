import { useId } from 'react';

export interface GaugeProps {
  label: string;
  value: number | null | undefined;
  min?: number;
  max: number;
  unit?: string;
  markerValue?: number | null;
  accentColor?: string;
  stale?: boolean;
  decimals?: number;
}

export function Gauge({
  label,
  value,
  min = 0,
  max,
  unit = '',
  markerValue = null,
  accentColor = 'var(--color-qnx)',
  stale = false,
  decimals = 2,
}: GaugeProps) {
  const titleId = useId();
  const hasValue = value !== null && value !== undefined && Number.isFinite(value);
  const span = Math.max(1e-6, max - min);
  const norm = hasValue ? Math.min(1, Math.max(0, ((value as number) - min) / span)) : 0;

  const radius = 44;
  const cx = 56;
  const cy = 56;
  const startAngle = (150 * Math.PI) / 180;
  const sweepAngle = (240 * Math.PI) / 180;

  const polar = (t: number, r = radius) => {
    const a = startAngle + sweepAngle * t;
    return {
      x: cx + r * Math.cos(a),
      y: cy + r * Math.sin(a),
    };
  };

  const arcPath = (tEnd: number) => {
    const p0 = polar(0);
    const p1 = polar(tEnd);
    const largeArc = tEnd * 240 > 180 ? 1 : 0;
    return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  };

  const markerNorm =
    markerValue !== null && Number.isFinite(markerValue)
      ? Math.min(1, Math.max(0, (markerValue - min) / span))
      : null;
  const markerInner = markerNorm !== null ? polar(markerNorm, radius - 6) : null;
  const markerOuter = markerNorm !== null ? polar(markerNorm, radius + 6) : null;

  return (
    <div className="flex flex-col items-center">
      <svg
        width="112"
        height="96"
        viewBox="0 0 112 96"
        role="img"
        aria-labelledby={titleId}
        className="overflow-visible"
      >
        <title id={titleId}>
          {label}: {hasValue ? `${(value as number).toFixed(decimals)} ${unit}`.trim() : 'unavailable'}
        </title>
        <path
          d={arcPath(1)}
          fill="none"
          stroke="rgba(120, 200, 255, 0.14)"
          strokeWidth="8"
          strokeLinecap="round"
        />
        {hasValue && norm > 0.005 && (
          <path
            d={arcPath(norm)}
            fill="none"
            stroke={stale ? 'var(--text-muted)' : accentColor}
            strokeWidth="8"
            strokeLinecap="round"
          />
        )}
        {markerInner && markerOuter && (
          <line
            x1={markerInner.x}
            y1={markerInner.y}
            x2={markerOuter.x}
            y2={markerOuter.y}
            stroke="var(--color-ai)"
            strokeWidth="3"
            strokeLinecap="round"
          />
        )}
        <text
          x={cx}
          y={cy + 2}
          textAnchor="middle"
          className={`fill-current font-mono text-base font-semibold tabular-nums ${
            stale && hasValue ? 'stale-value' : 'text-ink-primary'
          }`}
        >
          {hasValue ? (value as number).toFixed(decimals) : '—'}
        </text>
        <text x={cx} y={cy + 18} textAnchor="middle" className="fill-ink-secondary font-mono text-[10px]">
          {unit}
        </text>
      </svg>
      <span className="mt-1 text-xs font-medium text-ink-secondary">{label}</span>
    </div>
  );
}
