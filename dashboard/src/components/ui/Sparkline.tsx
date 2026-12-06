import { useId } from 'react';

export interface SparklineProps {
  data: readonly number[];
  label: string;
  color?: string;
  threshold?: number;
  min?: number;
  max?: number;
  height?: number;
  stale?: boolean;
}

export function Sparkline({
  data,
  label,
  color = 'var(--color-qnx)',
  threshold,
  min,
  max,
  height = 44,
  stale = false,
}: SparklineProps) {
  const gradId = useId();
  const titleId = useId();
  const width = 200;

  if (data.length < 2) {
    return (
      <div
        role="img"
        aria-label={`${label}: awaiting samples`}
        style={{ height }}
        className="flex items-center justify-center rounded border border-hairline/70 bg-surface-1/50 font-mono text-xs text-ink-secondary"
      >
        —
      </div>
    );
  }

  let lo = min ?? Math.min(...data);
  let hi = max ?? Math.max(...data);
  if (threshold !== undefined) {
    lo = min ?? Math.min(lo, threshold);
    hi = max ?? Math.max(hi, threshold);
  }
  if (hi - lo < 1e-6) {
    hi = lo + 1;
  }

  const padY = 4;
  const plotH = height - padY * 2;
  const points = data.map((v, idx) => {
    const x = (idx / (data.length - 1)) * width;
    const y = padY + plotH - ((v - lo) / (hi - lo)) * plotH;
    return { x, y };
  });

  const linePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  const stroke = stale ? 'var(--text-muted)' : color;
  const thresholdY =
    threshold !== undefined ? padY + plotH - ((threshold - lo) / (hi - lo)) * plotH : null;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ height }}
      className="w-full overflow-visible"
      role="img"
      aria-labelledby={titleId}
      preserveAspectRatio="none"
    >
      <title id={titleId}>{label}</title>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      {thresholdY !== null && (
        <line
          x1={0}
          y1={thresholdY}
          x2={width}
          y2={thresholdY}
          stroke="var(--color-caution)"
          strokeOpacity="0.7"
          strokeDasharray="4 3"
          strokeWidth="1"
        />
      )}
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinejoin="round" />
    </svg>
  );
}
