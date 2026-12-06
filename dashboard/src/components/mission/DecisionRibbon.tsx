import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, ArrowRight, CheckCircle2, Cpu, ShieldCheck, SlidersHorizontal, XOctagon } from 'lucide-react';
import type { DecisionEvent, GovEvent, ModeEvent } from '@tickguard/protocol';
import { getModeHexColor } from '../../utils/corridorMath.js';
import { RIBBON_WINDOW_MS } from '../../utils/twinConstants.js';
import { formatUptimeMs } from '../../store/selectors.js';
import { useLiveDisplaySnapshot, useTickguardStore } from '../../store/useTickguardStore.js';
import { Panel, VerdictBadge } from '../ui/index.js';

interface PlottedTick {
  x: number;
  ev: DecisionEvent;
}

const VERDICT_COLORS = {
  allow: '#00F5A0',
  clamp: '#FFC24B',
  reject: '#FF3B5C',
} as const;

export function DecisionRibbon() {
  const navigate = useNavigate();
  const eventRing = useTickguardStore((s) => s.eventRing);
  const eventVersion = useTickguardStore((s) => s.eventVersion);
  const frozenSnapshot = useTickguardStore((s) => s.frozenSnapshot);
  const { isLive, hello, latestDecision, stale, viewFrozen } = useLiveDisplaySnapshot();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const plottedRef = useRef<PlottedTick[]>([]);
  const [hovered, setHovered] = useState<{ x: number; ev: DecisionEvent } | null>(null);
  const [widthPx, setWidthPx] = useState<number>(760);

  const windowEvents = useMemo(() => {
    void eventVersion;
    const source: GovEvent[] =
      viewFrozen && frozenSnapshot ? frozenSnapshot.recentEvents : eventRing.getRecentEvents(800);
    if (source.length === 0) return [];
    const latestT = source[source.length - 1]!.t_ms;
    const minT = latestT - RIBBON_WINDOW_MS;
    return source.filter((e) => e.t_ms >= minT);
  }, [eventRing, eventVersion, viewFrozen, frozenSnapshot]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0) setWidthPx(Math.floor(rect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const height = 88;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = widthPx * dpr;
    canvas.height = height * dpr;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, widthPx, height);

    ctx.strokeStyle = 'rgba(0, 217, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let s = 1; s < 6; s++) {
      const x = (s / 6) * widthPx;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    plottedRef.current = [];
    if (windowEvents.length === 0) return;

    const latestT = windowEvents[windowEvents.length - 1]!.t_ms;
    const startT = latestT - RIBBON_WINDOW_MS;
    const maxSpeed =
      hello?.policy.max_speed_mps ??
      Math.max(
        1,
        ...windowEvents.map((e) => (e.ev === 'decision' ? e.req : 0)),
      );

    // 1. Mode change vertical bands
    for (const ev of windowEvents) {
      if (ev.ev !== 'mode') continue;
      const modeEv = ev as ModeEvent;
      const x = ((modeEv.t_ms - startT) / RIBBON_WINDOW_MS) * widthPx;
      const color = getModeHexColor(modeEv.to);
      ctx.fillStyle = `${color}22`;
      ctx.fillRect(x - 1, 0, 12, height);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.fillText(`→ ${modeEv.to}`, Math.min(widthPx - 92, x + 4), 12);
    }

    // 2. Decision ticks: violet underlay = req, foreground = QNX granted
    const barW = Math.max(2, Math.min(5, widthPx / 260));
    const plotBottom = height - 14;
    const plotTop = 16;
    const plotH = plotBottom - plotTop;

    for (const ev of windowEvents) {
      if (ev.ev !== 'decision') continue;
      const x = ((ev.t_ms - startT) / RIBBON_WINDOW_MS) * widthPx;
      const reqFrac = Math.min(1.2, Math.max(0, ev.req / maxSpeed));
      const grantFrac = Math.min(1, Math.max(0, ev.granted / maxSpeed));

      const reqH = Math.max(3, reqFrac * plotH);
      ctx.fillStyle = stale ? 'rgba(88, 108, 135, 0.25)' : 'rgba(167, 139, 250, 0.36)';
      ctx.fillRect(x - barW * 0.5, plotBottom - reqH, barW, reqH);

      const grantH = ev.verdict === 'reject' ? 4 : Math.max(4, grantFrac * plotH);
      ctx.fillStyle = stale ? '#586C87' : VERDICT_COLORS[ev.verdict];
      ctx.fillRect(x - barW * 0.5, plotBottom - grantH, barW, grantH);

      plottedRef.current.push({ x, ev });
    }

    ctx.fillStyle = '#91A4BE';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillText('-60s', 4, height - 3);
    ctx.fillText('-30s', widthPx * 0.5 - 12, height - 3);
    ctx.fillText('now', widthPx - 24, height - 3);
  }, [windowEvents, widthPx, hello, stale]);

  const findNearestTick = (clientX: number, target: HTMLCanvasElement): PlottedTick | null => {
    const rect = target.getBoundingClientRect();
    const mx = clientX - rect.left;
    let best: PlottedTick | null = null;
    let bestDist = 18;
    for (const item of plottedRef.current) {
      const d = Math.abs(item.x - mx);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    return best;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const best = findNearestTick(e.clientX, e.currentTarget);
    setHovered(best ? { x: best.x, ev: best.ev } : null);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const target = hovered ?? findNearestTick(e.clientX, e.currentTarget);
    if (!target) return;
    navigate(`/replay?t_ms=${target.ev.t_ms}&n=${target.ev.n}`);
  };

  const decisionCount = windowEvents.filter((e) => e.ev === 'decision').length;
  const tsLabel = latestDecision ? formatUptimeMs(latestDecision.t_ms) : '—';

  const checkLabel = !latestDecision
    ? 'Pending'
    : latestDecision.verdict === 'allow'
      ? 'Passed'
      : latestDecision.verdict === 'clamp'
        ? 'Clamped'
        : 'Blocked';

  const outcomeLabel = !latestDecision
    ? 'Awaiting decision'
    : latestDecision.verdict === 'allow'
      ? 'Movement Approved'
      : latestDecision.verdict === 'clamp'
        ? 'Movement Capped'
        : 'Movement Rejected';

  const stageColorClass = !latestDecision || stale
    ? 'border-hairline text-ink-secondary'
    : latestDecision.verdict === 'allow'
      ? 'border-[#00F5A0]/50 text-[#00F5A0]'
      : latestDecision.verdict === 'clamp'
        ? 'border-[#FFC24B]/50 text-[#FFC24B]'
        : 'border-[#FF3B5C]/55 text-[#FF6B85]';

  return (
    <Panel
      title="Incident Timeline"
      subtitle={`${decisionCount} decisions in last 60s · Click any tick to inspect & replay`}
      icon={<Activity className="h-4 w-4" aria-hidden="true" />}
      actions={
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${
              viewFrozen
                ? 'border-qnx/45 bg-qnx/10 text-qnx'
                : isLive
                  ? 'border-[#00F5A0]/45 bg-[#00F5A0]/10 text-[#00F5A0]'
                  : 'border-[#FF3B5C]/45 bg-[#FF3B5C]/10 text-[#FF6B85]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                viewFrozen ? 'bg-qnx' : isLive ? 'bg-[#00F5A0]' : 'bg-[#FF3B5C]'
              }`}
              aria-hidden="true"
            />
            <span>{viewFrozen ? 'Frozen' : isLive ? 'Live' : 'Offline'}</span>
          </span>
        </div>
      }
    >
      {/* 3-stage live decision causal pipeline */}
      <div className="glass-card-inset mb-3 px-3.5 py-2.5">
        <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr]">
          {/* Stage 1: AI Command */}
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ai/50 bg-ai/15 text-ai">
              <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] font-semibold text-ink-primary">AI Command</div>
              <div className={`truncate font-mono text-[10px] tabular-nums ${stale ? 'stale-value' : 'text-ai'}`}>
                {latestDecision ? `${latestDecision.req.toFixed(2)} m/s` : '—'}{' '}
                <span className="text-ink-muted">· {tsLabel}</span>
              </div>
            </div>
          </div>

          {/* Animated connector 1 -> 2 */}
          <div className="hidden items-center sm:flex" aria-hidden="true">
            <div className="relative h-0.5 w-5 overflow-hidden rounded-full bg-hairline-strong xl:w-7">
              {isLive && !stale && (
                <div className="animate-signal-flow h-full w-3 bg-gradient-to-r from-ai to-qnx" />
              )}
            </div>
            <ArrowRight className="ml-0.5 h-3 w-3 text-qnx/80" />
          </div>

          {/* Stage 2: Safety Check */}
          <div className="flex min-w-0 items-center gap-2">
            <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-surface-2 ${stageColorClass}`}>
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] font-semibold text-ink-primary">Safety Check</div>
              <div className={`truncate font-mono text-[10px] tabular-nums ${stageColorClass}`}>
                {checkLabel}{' '}
                <span className="text-ink-muted">
                  {latestDecision ? `· ${latestDecision.decision_us.toFixed(1)} µs` : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Animated connector 2 -> 3 */}
          <div className="hidden items-center sm:flex" aria-hidden="true">
            <div className="relative h-0.5 w-5 overflow-hidden rounded-full bg-hairline-strong xl:w-7">
              {isLive && !stale && (
                <div className="animate-signal-flow h-full w-3 bg-gradient-to-r from-qnx to-[#00F5A0]" />
              )}
            </div>
            <ArrowRight className="ml-0.5 h-3 w-3 text-qnx/80" />
          </div>

          {/* Stage 3: Movement Verdict */}
          <div className="flex min-w-0 items-center gap-2">
            <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border bg-surface-2 ${stageColorClass}`}>
              {latestDecision?.verdict === 'clamp' ? (
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              ) : latestDecision?.verdict === 'reject' ? (
                <XOctagon className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] font-semibold text-ink-primary">{outcomeLabel}</div>
              <div className={`truncate font-mono text-[10px] tabular-nums ${stale ? 'stale-value' : 'text-qnx'}`}>
                {latestDecision ? `${latestDecision.granted.toFixed(2)} m/s` : '—'}{' '}
                <span className="text-ink-muted">· {tsLabel}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive 60-second historical decision ribbon */}
      <div ref={containerRef} className="relative w-full">
        <canvas
          ref={canvasRef}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHovered(null)}
          onClick={handleClick}
          data-testid="decision-ribbon-canvas"
          aria-label={`Decision ribbon over the last 60 seconds with ${decisionCount} decisions`}
          className="h-[88px] w-full cursor-crosshair rounded-lg border border-hairline bg-[#020611]/85"
          style={{ height: 88 }}
        />

        {hovered && (
          <div
            role="tooltip"
            style={{ left: Math.min(Math.max(8, hovered.x - 110), Math.max(8, widthPx - 240)) }}
            className="pointer-events-none absolute -top-24 z-30 w-60 rounded-xl border border-hairline-strong bg-surface-2 p-2.5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <VerdictBadge verdict={hovered.ev.verdict} size="sm" />
              <span className="font-mono text-[10px] text-ink-secondary tabular-nums">
                cmd #{hovered.ev.cmd} · {hovered.ev.decision_us.toFixed(2)} µs
              </span>
            </div>
            <div className="mt-1.5 font-mono text-[11px] text-ink-primary tabular-nums">
              <span className="text-ai">{hovered.ev.req.toFixed(2)}</span> →{' '}
              <span className="text-qnx">{hovered.ev.granted.toFixed(2)} m/s</span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-ink-secondary">
              {hovered.ev.reason}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
