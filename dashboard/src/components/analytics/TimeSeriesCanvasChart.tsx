import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Image as ImageIcon } from 'lucide-react';
import { getModeHexColor } from '../../utils/corridorMath.js';
import { MS_PER_SECOND } from '../../store/selectors.js';
import { decimateMinMax, findNearestByTime, type ModeBand } from '../../utils/decimation.js';
import { exportCanvasPng, exportCsv } from '../../utils/exportUtils.js';
import { Panel } from '../ui/index.js';

export interface CanvasSeriesSpec {
  id: string;
  label: string;
  color: string;
  dashed?: boolean;
  points: ReadonlyArray<{ t_ms: number; value: number }>;
}

export interface TimeSeriesCanvasChartProps {
  title: string;
  subtitle: string;
  unit: string;
  exportBaseName: string;
  series: readonly CanvasSeriesSpec[];
  threshold?: { value: number; label: string; color?: string };
  shadeAboveThreshold?: boolean;
  shadeUnsafePair?: { higherSeriesId: string; lowerSeriesId: string; color?: string };
  modeBands?: readonly ModeBand[];
  height?: number;
  stale?: boolean;
  testId?: string;
}

export function TimeSeriesCanvasChart({
  title,
  subtitle,
  unit,
  exportBaseName,
  series,
  threshold,
  shadeAboveThreshold = false,
  shadeUnsafePair,
  modeBands,
  height = 200,
  stale = false,
  testId,
}: TimeSeriesCanvasChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [widthPx, setWidthPx] = useState(560);
  const [hoverTMs, setHoverTMs] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setWidthPx(Math.floor(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const decimated = useMemo(() => {
    const targetPoints = Math.max(160, Math.min(700, Math.floor(widthPx * 0.9)));
    return series.map((s) => ({
      ...s,
      rendered: decimateMinMax(s.points, targetPoints, (p) => p.value),
    }));
  }, [series, widthPx]);

  const bounds = useMemo(() => {
    let minT = Infinity;
    let maxT = -Infinity;
    let minY = 0;
    let maxY = threshold ? threshold.value * 1.15 : 1;

    for (const s of decimated) {
      for (const p of s.rendered) {
        if (p.t_ms < minT) minT = p.t_ms;
        if (p.t_ms > maxT) maxT = p.t_ms;
        if (p.value < minY) minY = p.value;
        if (p.value > maxY) maxY = p.value;
      }
    }

    if (!Number.isFinite(minT) || !Number.isFinite(maxT)) {
      return null;
    }
    if (maxT <= minT) maxT = minT + 1;
    if (maxY <= minY) maxY = minY + 1;
    return { minT, maxT, minY, maxY: maxY * 1.06 };
  }, [decimated, threshold]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = widthPx * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#04060A';
    ctx.fillRect(0, 0, widthPx, height);

    if (!bounds) {
      ctx.fillStyle = '#8FA4BD';
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText('— awaiting telemetry samples', 14, height * 0.5);
      return;
    }

    const padL = 46;
    const padR = 12;
    const padT = 12;
    const padB = 22;
    const plotW = Math.max(20, widthPx - padL - padR);
    const plotH = Math.max(20, height - padT - padB);

    const toX = (t: number) => padL + ((t - bounds.minT) / (bounds.maxT - bounds.minT)) * plotW;
    const toY = (v: number) => padT + plotH - ((v - bounds.minY) / (bounds.maxY - bounds.minY)) * plotH;

    // 1. Optional operating mode background bands
    if (modeBands && modeBands.length > 0) {
      for (const band of modeBands) {
        const x1 = Math.max(padL, toX(band.fromTMs));
        const x2 = Math.min(padL + plotW, toX(band.toTMs));
        if (x2 <= x1) continue;
        ctx.fillStyle = `${getModeHexColor(band.mode)}16`;
        ctx.fillRect(x1, padT, x2 - x1, plotH);
      }
    }

    // 2. Grid lines & Y-axis labels
    ctx.strokeStyle = 'rgba(120, 200, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.fillStyle = '#8FA4BD';
    ctx.font = '10px "JetBrains Mono", monospace';
    for (let g = 0; g <= 3; g++) {
      const frac = g / 3;
      const val = bounds.minY + (bounds.maxY - bounds.minY) * (1 - frac);
      const y = padT + plotH * frac;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillText(val.toFixed(val >= 10 ? 0 : 1), 4, y + 3);
    }

    // 3. Optional unsafe pair shading (e.g. stopping_m > obstacle_m)
    if (shadeUnsafePair) {
      const hiSeries = decimated.find((s) => s.id === shadeUnsafePair.higherSeriesId);
      const loSeries = series.find((s) => s.id === shadeUnsafePair.lowerSeriesId);
      if (hiSeries && loSeries && loSeries.points.length > 0) {
        ctx.fillStyle = shadeUnsafePair.color ?? 'rgba(255, 59, 92, 0.24)';
        for (let i = 1; i < hiSeries.rendered.length; i++) {
          const p0 = hiSeries.rendered[i - 1]!;
          const p1 = hiSeries.rendered[i]!;
          const lo0 = findNearestByTime(loSeries.points, p0.t_ms, (p) => p.t_ms);
          const lo1 = findNearestByTime(loSeries.points, p1.t_ms, (p) => p.t_ms);
          if (!lo0 || !lo1) continue;
          if (p0.value > lo0.value || p1.value > lo1.value) {
            ctx.beginPath();
            ctx.moveTo(toX(p0.t_ms), toY(p0.value));
            ctx.lineTo(toX(p1.t_ms), toY(p1.value));
            ctx.lineTo(toX(p1.t_ms), toY(lo1.value));
            ctx.lineTo(toX(p0.t_ms), toY(lo0.value));
            ctx.closePath();
            ctx.fill();
          }
        }
      }
    }

    // 4. Threshold breach shading + threshold line
    if (threshold) {
      const ty = toY(threshold.value);
      if (shadeAboveThreshold && decimated[0] && decimated[0].rendered.length > 1) {
        const pts = decimated[0].rendered;
        ctx.fillStyle = 'rgba(255, 59, 92, 0.25)';
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1]!;
          const b = pts[i]!;
          if (a.value > threshold.value || b.value > threshold.value) {
            const x0 = toX(a.t_ms);
            const x1 = toX(b.t_ms);
            const y0 = toY(Math.max(a.value, threshold.value));
            const y1 = toY(Math.max(b.value, threshold.value));
            ctx.beginPath();
            ctx.moveTo(x0, ty);
            ctx.lineTo(x0, y0);
            ctx.lineTo(x1, y1);
            ctx.lineTo(x1, ty);
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      ctx.save();
      ctx.strokeStyle = threshold.color ?? '#FFC24B';
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(padL, ty);
      ctx.lineTo(padL + plotW, ty);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = threshold.color ?? '#FFC24B';
      ctx.fillText(threshold.label, padL + 6, Math.max(11, ty - 4));
    }

    // 5. Draw each series
    for (const s of decimated) {
      if (s.rendered.length === 0) continue;
      ctx.save();
      ctx.strokeStyle = stale ? '#5B6B80' : s.color;
      ctx.lineWidth = 1.75;
      if (s.dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      for (let i = 0; i < s.rendered.length; i++) {
        const p = s.rendered[i]!;
        const x = toX(p.t_ms);
        const y = toY(p.value);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 6. X-axis span labels (seconds relative to start)
    const spanS = (bounds.maxT - bounds.minT) / MS_PER_SECOND;
    ctx.fillStyle = '#8FA4BD';
    ctx.fillText('0.0 s', padL, height - 5);
    ctx.fillText(`+${spanS.toFixed(1)} s`, Math.max(padL + 40, widthPx - 58), height - 5);

    // 7. Hover crosshair
    if (hoverTMs !== null) {
      const hx = toX(hoverTMs);
      ctx.strokeStyle = 'rgba(230, 241, 255, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + plotH);
      ctx.stroke();
    }
  }, [bounds, decimated, height, hoverTMs, modeBands, series, shadeAboveThreshold, shadeUnsafePair, stale, threshold, widthPx]);

  const hoverValues = useMemo(() => {
    if (hoverTMs === null) return null;
    return series.map((s) => ({
      label: s.label,
      color: s.color,
      point: findNearestByTime(s.points, hoverTMs, (p) => p.t_ms),
    }));
  }, [hoverTMs, series]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!bounds) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const padL = 46;
    const padR = 12;
    const plotW = Math.max(20, widthPx - padL - padR);
    const frac = Math.min(1, Math.max(0, (mx - padL) / plotW));
    setHoverX(mx);
    setHoverTMs(bounds.minT + frac * (bounds.maxT - bounds.minT));
  };

  const handleExportCsv = () => {
    const primary = series[0];
    if (!primary) return;
    const headers = ['t_ms', ...series.map((s) => `${s.label} (${unit})`)];
    const rows = primary.points.map((pt) => [
      pt.t_ms.toFixed(3),
      ...series.map((s, idx) => {
        if (idx === 0) return pt.value;
        const match = findNearestByTime(s.points, pt.t_ms, (p) => p.t_ms);
        return match ? match.value : '';
      }),
    ]);
    exportCsv(`${exportBaseName}.csv`, headers, rows);
  };

  const handleExportPng = () => {
    if (!canvasRef.current) return;
    exportCanvasPng(canvasRef.current, `${exportBaseName}.png`);
  };

  return (
    <Panel
      title={title}
      subtitle={subtitle}
      actions={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleExportPng}
            aria-label={`Export ${title} PNG`}
            className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:border-hairline-strong hover:text-ink-primary"
          >
            <ImageIcon className="h-3 w-3 text-qnx" aria-hidden="true" />
            <span>PNG</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            aria-label={`Export ${title} CSV`}
            className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:border-hairline-strong hover:text-ink-primary"
          >
            <Download className="h-3 w-3 text-ai" aria-hidden="true" />
            <span>CSV</span>
          </button>
        </div>
      }
    >
      <div className="mb-2 flex flex-wrap items-center gap-3 text-[11px]">
        {series.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5 text-ink-secondary">
            <span className="inline-block h-2 w-3 rounded-sm" style={{ backgroundColor: s.color }} />
            <span>{s.label}</span>
          </span>
        ))}
      </div>

      <div ref={containerRef} className="relative w-full">
        <canvas
          ref={canvasRef}
          data-testid={testId}
          aria-label={title}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverTMs(null)}
          className="w-full cursor-crosshair rounded border border-hairline bg-void"
          style={{ height }}
        />

        {hoverValues && hoverTMs !== null && (
          <div
            role="tooltip"
            style={{ left: Math.min(Math.max(8, hoverX - 90), Math.max(8, widthPx - 210)) }}
            className="pointer-events-none absolute top-2 z-20 w-52 rounded-lg border border-hairline-strong bg-surface-2/95 p-2 font-mono text-[11px] shadow-xl"
          >
            <div className="text-ink-secondary tabular-nums">t = {hoverTMs.toFixed(1)} ms</div>
            {hoverValues.map((hv) => (
              <div key={hv.label} className="mt-0.5 flex items-center justify-between gap-2">
                <span style={{ color: hv.color }}>{hv.label}</span>
                <span className="text-ink-primary tabular-nums">
                  {hv.point ? `${hv.point.value.toFixed(2)} ${unit}` : '—'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
