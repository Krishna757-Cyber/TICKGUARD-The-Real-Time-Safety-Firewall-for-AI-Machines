import { useMemo, useRef, useState } from 'react';
import { Download, Image as ImageIcon } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DecisionEvent } from '@tickguard/protocol';
import {
  buildLogLatencyComparison,
  buildReasonBreakdown,
  decimateMinMax,
  type ModeBand,
} from '../utils/decimation.js';
import { exportCsv, exportSvgContainerPng } from '../utils/exportUtils.js';
import { MS_PER_SECOND } from '../store/selectors.js';
import { useLiveDisplaySnapshot, useTickguardStore } from '../store/useTickguardStore.js';
import { TimeSeriesCanvasChart } from '../components/analytics/TimeSeriesCanvasChart.js';
import { ErrorBoundary, Panel, Stat } from '../components/ui/index.js';

export function AnalyticsPage() {
  const stateRing = useTickguardStore((s) => s.stateRing);
  const eventRing = useTickguardStore((s) => s.eventRing);
  const stateVersion = useTickguardStore((s) => s.stateVersion);
  const eventVersion = useTickguardStore((s) => s.eventVersion);
  const faultTimeline = useTickguardStore((s) => s.faultTimeline);
  const chainHistory = useTickguardStore((s) => s.chainHistory);
  const faultLog = useTickguardStore((s) => s.faultLog);
  const { hello, stale, latencyStats, verdictCounts } = useLiveDisplaySnapshot();

  const [compareFaults, setCompareFaults] = useState(false);
  const histContainerRef = useRef<HTMLDivElement | null>(null);
  const reasonContainerRef = useRef<HTMLDivElement | null>(null);
  const chainContainerRef = useRef<HTMLDivElement | null>(null);

  const policy = hello?.policy ?? null;
  const platformLabel = hello
    ? `${hello.platform.sysname} ${hello.platform.release} (${hello.platform.machine})`
    : '—';

  const { states, decisions, modeBands } = useMemo(() => {
    void stateVersion;
    void eventVersion;
    const allStates = stateRing.getAllStates();
    const allEvents = eventRing.getAllEvents();
    const decs: DecisionEvent[] = [];
    for (const ev of allEvents) {
      if (ev.ev === 'decision') decs.push(ev);
    }

    // Build contiguous operating mode bands from state stream
    const bands: ModeBand[] = [];
    for (const st of allStates) {
      const last = bands[bands.length - 1];
      if (!last || last.mode !== st.gov.mode) {
        if (last) last.toTMs = st.t_ms;
        bands.push({ fromTMs: st.t_ms, toTMs: st.t_ms, mode: st.gov.mode });
      } else {
        last.toTMs = st.t_ms;
      }
    }

    return { states: allStates, decisions: decs, modeBands: bands };
  }, [stateRing, eventRing, stateVersion, eventVersion]);

  const basisAgeSeries = useMemo(
    () => decisions.map((d) => ({ t_ms: d.t_ms, value: d.basis_age_ms })),
    [decisions],
  );
  const sensorAgeSeries = useMemo(
    () => states.map((s) => ({ t_ms: s.t_ms, value: s.gov.sensor_age_ms })),
    [states],
  );
  const reqSpeedSeries = useMemo(
    () => decisions.map((d) => ({ t_ms: d.t_ms, value: d.req })),
    [decisions],
  );
  const grantedSpeedSeries = useMemo(
    () => decisions.map((d) => ({ t_ms: d.t_ms, value: d.granted })),
    [decisions],
  );
  const actualSpeedSeries = useMemo(
    () => states.map((s) => ({ t_ms: s.t_ms, value: s.robot.speed_mps })),
    [states],
  );
  const capSpeedSeries = useMemo(
    () => states.map((s) => ({ t_ms: s.t_ms, value: s.robot.cap_mps })),
    [states],
  );
  const obstacleSeries = useMemo(
    () => decisions.map((d) => ({ t_ms: d.t_ms, value: d.obstacle_m })),
    [decisions],
  );
  const stoppingSeries = useMemo(
    () => decisions.map((d) => ({ t_ms: d.t_ms, value: d.stopping_m })),
    [decisions],
  );

  const latencySummary = useMemo(
    () => buildLogLatencyComparison(decisions, faultTimeline),
    [decisions, faultTimeline],
  );

  const reasonRows = useMemo(() => buildReasonBreakdown(decisions), [decisions]);

  const decimatedChain = useMemo(
    () => decimateMinMax(chainHistory, 240, (c) => c.count),
    [chainHistory],
  );

  const restarts = useMemo(
    () => faultLog.filter((f) => f.kind === 'ai_restart' || f.kind === 'governor_restart'),
    [faultLog],
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-lg font-bold text-ink-primary">Temporal Analytics</h1>
          <p className="text-xs text-ink-secondary">
            Computed strictly from received telemetry · Target platform:{' '}
            <span className="font-mono text-qnx">{platformLabel}</span>
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <Stat
            label="States (20 Hz)"
            value={states.length > 0 ? states.length : null}
            decimals={0}
            size="sm"
            accent="qnx"
            stale={stale && states.length > 0}
          />
          <Stat
            label="Decisions"
            value={verdictCounts.total > 0 ? verdictCounts.total : null}
            decimals={0}
            size="sm"
            accent="ai"
            stale={stale && verdictCounts.total > 0}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* 1. Command Age */}
        <ErrorBoundary name="Command Age Chart">
          <TimeSeriesCanvasChart
            testId="chart-command-age"
            title="1. Command Age (basis_age_ms)"
            subtitle={`Governor-measured sensor snapshot age (ms) · Target: ${platformLabel}`}
            unit="ms"
            exportBaseName="tickguard-command-age"
            series={[{ id: 'basis_age', label: 'basis_age_ms', color: '#2DE2E6', points: basisAgeSeries }]}
            threshold={
              policy
                ? { value: policy.max_data_age_ms, label: `max_data_age (${policy.max_data_age_ms} ms)` }
                : undefined
            }
            shadeAboveThreshold
            stale={stale && basisAgeSeries.length > 0}
          />
        </ErrorBoundary>

        {/* 2. Sensor Freshness */}
        <ErrorBoundary name="Sensor Freshness Chart">
          <TimeSeriesCanvasChart
            testId="chart-sensor-freshness"
            title="2. Sensor Freshness (sensor_age_ms)"
            subtitle={`Trusted lidar sample age (ms) · Target: ${platformLabel}`}
            unit="ms"
            exportBaseName="tickguard-sensor-freshness"
            series={[{ id: 'sensor_age', label: 'sensor_age_ms', color: '#34F5A1', points: sensorAgeSeries }]}
            threshold={
              policy
                ? { value: policy.max_sensor_age_ms, label: `max_sensor_age (${policy.max_sensor_age_ms} ms)` }
                : undefined
            }
            shadeAboveThreshold
            stale={stale && sensorAgeSeries.length > 0}
          />
        </ErrorBoundary>

        {/* 3. Speed Story */}
        <ErrorBoundary name="Speed Story Chart">
          <TimeSeriesCanvasChart
            testId="chart-speed-story"
            title="3. Speed Story (m/s)"
            subtitle={`AI requested (violet) vs QNX granted (cyan) vs actual vs ceiling · Mode bands`}
            unit="m/s"
            exportBaseName="tickguard-speed-story"
            series={[
              { id: 'req', label: 'AI requested', color: '#A78BFA', points: reqSpeedSeries },
              { id: 'granted', label: 'QNX granted', color: '#2DE2E6', points: grantedSpeedSeries },
              { id: 'actual', label: 'Robot speed', color: '#E6F1FF', points: actualSpeedSeries },
              { id: 'cap', label: 'Gov ceiling', color: '#FFC24B', dashed: true, points: capSpeedSeries },
            ]}
            modeBands={modeBands}
            stale={stale && actualSpeedSeries.length > 0}
          />
        </ErrorBoundary>

        {/* 4. Stopping Envelope */}
        <ErrorBoundary name="Stopping Envelope Chart">
          <TimeSeriesCanvasChart
            testId="chart-stopping-envelope"
            title="4. Stopping Envelope vs Obstacle (m)"
            subtitle="Unsafe region shaded where stopping_m > obstacle_m"
            unit="m"
            exportBaseName="tickguard-stopping-envelope"
            series={[
              { id: 'obstacle', label: 'obstacle_m', color: '#34F5A1', points: obstacleSeries },
              { id: 'stopping', label: 'stopping_m', color: '#FF3B5C', points: stoppingSeries },
            ]}
            shadeUnsafePair={{ higherSeriesId: 'stopping', lowerSeriesId: 'obstacle' }}
            stale={stale && obstacleSeries.length > 0}
          />
        </ErrorBoundary>
      </div>

      {/* 5. Decision Latency Log-Scale Histogram + Fault Comparison */}
      <ErrorBoundary name="Decision Latency Histogram">
        <Panel
          title="5. Decision Latency Histogram (µs, log-scale bins)"
          subtitle={`Measured on ${platformLabel} · Note: QEMU numbers show relative behaviour, not real-hardware timing guarantees`}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCompareFaults((v) => !v)}
                aria-pressed={compareFaults}
                data-testid="toggle-fault-comparison"
                className={`rounded border px-2.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                  compareFaults
                    ? 'border-qnx/60 bg-qnx/15 text-qnx'
                    : 'border-hairline bg-surface-2 text-ink-secondary hover:text-ink-primary'
                }`}
              >
                With / without fault comparison
              </button>
              <button
                type="button"
                onClick={() => {
                  if (histContainerRef.current) {
                    void exportSvgContainerPng(histContainerRef.current, 'tickguard-latency-histogram.png');
                  }
                }}
                aria-label="Export Decision Latency PNG"
                className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
              >
                <ImageIcon className="h-3 w-3 text-qnx" aria-hidden="true" />
                <span>PNG</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    'tickguard-latency-histogram.csv',
                    ['bin_us', 'all_count', 'without_fault_count', 'with_fault_count'],
                    latencySummary.bins.map((b) => [b.label, b.all, b.withoutFault, b.withFault]),
                  )
                }
                aria-label="Export Decision Latency CSV"
                className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
              >
                <Download className="h-3 w-3 text-ai" aria-hidden="true" />
                <span>CSV</span>
              </button>
            </div>
          }
        >
          <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Stat label="Samples" value={latencyStats?.count} decimals={0} size="sm" stale={stale && latencyStats !== null} />
            <Stat label="p50" value={latencyStats?.p50} unit="µs" size="sm" accent="qnx" stale={stale && latencyStats !== null} />
            <Stat label="p95" value={latencyStats?.p95} unit="µs" size="sm" stale={stale && latencyStats !== null} />
            <Stat label="p99" value={latencyStats?.p99} unit="µs" size="sm" stale={stale && latencyStats !== null} />
            <Stat label="max" value={latencyStats?.max} unit="µs" size="sm" stale={stale && latencyStats !== null} />
          </div>

          {compareFaults && (
            <div
              data-testid="fault-comparison-summary"
              className="mb-3 grid grid-cols-1 gap-3 rounded-lg border border-hairline bg-surface-1/70 p-3 sm:grid-cols-2"
            >
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#34F5A1]">
                  Without fault ({latencySummary.withoutFaultStats?.count ?? 0} samples)
                </div>
                <div className="mt-1 font-mono text-xs text-ink-primary tabular-nums">
                  {latencySummary.withoutFaultStats
                    ? `p50 ${latencySummary.withoutFaultStats.p50.toFixed(2)} · p99 ${latencySummary.withoutFaultStats.p99.toFixed(2)} · max ${latencySummary.withoutFaultStats.max.toFixed(2)} µs`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#FFC24B]">
                  With fault active ({latencySummary.withFaultStats?.count ?? 0} samples)
                </div>
                <div className="mt-1 font-mono text-xs text-ink-primary tabular-nums">
                  {latencySummary.withFaultStats
                    ? `p50 ${latencySummary.withFaultStats.p50.toFixed(2)} · p99 ${latencySummary.withFaultStats.p99.toFixed(2)} · max ${latencySummary.withFaultStats.max.toFixed(2)} µs`
                    : '— (trigger a fault in Chaos Lab to compare)'}
                </div>
              </div>
            </div>
          )}

          <div ref={histContainerRef} className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={latencySummary.bins} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid stroke="rgba(120,200,255,0.08)" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#8FA4BD', fontSize: 11 }} />
                <YAxis tick={{ fill: '#8FA4BD', fontSize: 11 }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#101824',
                    borderColor: 'rgba(120,200,255,0.24)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                {compareFaults ? (
                  <>
                    <Bar dataKey="withoutFault" name="Without fault" fill="#34F5A1" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="withFault" name="With fault" fill="#FFC24B" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </>
                ) : (
                  <Bar dataKey="all" name="Decisions" fill="#2DE2E6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </ErrorBoundary>

      {/* 6. Verdict + Reason Breakdown, Restarts Timeline, and Evidence Chain Growth */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <ErrorBoundary name="Reason Breakdown">
            <Panel
              title="6a. Verdict & Reason Breakdown"
              subtitle="Stacked decision outcomes by policy reason"
              actions={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (reasonContainerRef.current) {
                        void exportSvgContainerPng(reasonContainerRef.current, 'tickguard-reasons.png');
                      }
                    }}
                    aria-label="Export Reason Breakdown PNG"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
                  >
                    <ImageIcon className="h-3 w-3 text-qnx" aria-hidden="true" />
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        'tickguard-reasons.csv',
                        ['reason', 'allow', 'clamp', 'reject', 'total'],
                        reasonRows.map((r) => [r.reason, r.allow, r.clamp, r.reject, r.total]),
                      )
                    }
                    aria-label="Export Reason Breakdown CSV"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
                  >
                    <Download className="h-3 w-3 text-ai" aria-hidden="true" />
                    <span>CSV</span>
                  </button>
                </div>
              }
            >
              <div ref={reasonContainerRef} className="h-60 w-full">
                {reasonRows.length === 0 ? (
                  <div className="flex h-full items-center justify-center font-mono text-xs text-ink-secondary">
                    — awaiting decision events
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={reasonRows} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 4 }}>
                      <CartesianGrid stroke="rgba(120,200,255,0.08)" horizontal={false} />
                      <XAxis type="number" tick={{ fill: '#8FA4BD', fontSize: 11 }} />
                      <YAxis
                        type="category"
                        dataKey="reason"
                        width={165}
                        tick={{ fill: '#E6F1FF', fontSize: 10 }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#101824',
                          borderColor: 'rgba(120,200,255,0.24)',
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="allow" stackId="v" fill="#34F5A1" isAnimationActive={false} />
                      <Bar dataKey="clamp" stackId="v" fill="#FFC24B" isAnimationActive={false} />
                      <Bar dataKey="reject" stackId="v" fill="#FF3B5C" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Panel>
          </ErrorBoundary>
        </div>

        <div className="lg:col-span-4">
          <ErrorBoundary name="Chain Growth">
            <Panel
              title="6b. Evidence Chain Growth"
              subtitle="Hash-chained records over target time (t_ms)"
              actions={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (chainContainerRef.current) {
                        void exportSvgContainerPng(chainContainerRef.current, 'tickguard-chain-growth.png');
                      }
                    }}
                    aria-label="Export Chain Growth PNG"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
                  >
                    <ImageIcon className="h-3 w-3 text-qnx" aria-hidden="true" />
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportCsv(
                        'tickguard-chain-growth.csv',
                        ['t_ms', 'count', 'head'],
                        chainHistory.map((c) => [c.t_ms.toFixed(1), c.count, c.head]),
                      )
                    }
                    aria-label="Export Chain Growth CSV"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
                  >
                    <Download className="h-3 w-3 text-ai" aria-hidden="true" />
                    <span>CSV</span>
                  </button>
                </div>
              }
            >
              <div ref={chainContainerRef} className="h-60 w-full">
                {decimatedChain.length === 0 ? (
                  <div className="flex h-full items-center justify-center font-mono text-xs text-ink-secondary">
                    — awaiting chain updates
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={decimatedChain} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                      <CartesianGrid stroke="rgba(120,200,255,0.08)" />
                      <XAxis
                        dataKey="t_ms"
                        tickFormatter={(v: number) => `${(v / MS_PER_SECOND).toFixed(0)}s`}
                        tick={{ fill: '#8FA4BD', fontSize: 10 }}
                      />
                      <YAxis tick={{ fill: '#8FA4BD', fontSize: 10 }} />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#101824',
                          borderColor: 'rgba(120,200,255,0.24)',
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="count"
                        stroke="#2DE2E6"
                        fill="#2DE2E6"
                        fillOpacity={0.2}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Panel>
          </ErrorBoundary>
        </div>

        <div className="lg:col-span-2">
          <Panel
            title="6c. Restarts"
            subtitle="Supervisor watchdog events"
            actions={
              <button
                type="button"
                onClick={() =>
                  exportCsv(
                    'tickguard-restarts.csv',
                    ['t_ms', 'kind', 'summary'],
                    restarts.map((r) => [r.t_ms.toFixed(1), r.kind, r.summary]),
                  )
                }
                aria-label="Export Restarts CSV"
                className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-secondary hover:text-ink-primary"
              >
                <Download className="h-3 w-3 text-ai" aria-hidden="true" />
                <span>CSV</span>
              </button>
            }
          >
            <div className="h-60 overflow-y-auto pr-1">
              {restarts.length === 0 ? (
                <div className="flex h-full items-center justify-center font-mono text-xs text-ink-secondary">
                  0 restarts
                </div>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {restarts.map((r) => (
                    <li
                      key={r.id}
                      className="rounded border border-[#FFC24B]/35 bg-[#FFC24B]/10 px-2 py-1.5"
                    >
                      <div className="font-mono text-[11px] font-semibold text-[#FFC24B]">{r.summary}</div>
                      <div className="font-mono text-[10px] text-ink-secondary tabular-nums">
                        t = {r.t_ms.toFixed(1)} ms
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
