import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FastForward,
  FileUp,
  History,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type { SessionInfo } from '@tickguard/protocol';
import { ReplayWhyPanel } from '../components/replay/ReplayWhyPanel.js';
import { TwinViewport } from '../components/mission/TwinViewport.js';
import { EmptyState, ErrorBoundary, ModePill, Panel } from '../components/ui/index.js';
import { listStoredSessions, loadStoredSession, type SessionMetaRecord } from '../store/persistence.js';
import { MS_PER_SECOND } from '../store/selectors.js';
import { useTickguardStore } from '../store/useTickguardStore.js';
import { exportHtml } from '../utils/exportUtils.js';
import {
  buildReplaySessionFromParts,
  buildWhyDecisionContext,
  detectIncidents,
  getReplayBounds,
  getReplayFrameAtTime,
  parseNdjsonSessionText,
  type ReplaySessionData,
} from '../utils/incidentEngine.js';
import { auditDecisions } from '../utils/policyAudit.js';
import { buildIncidentReportHtml } from '../utils/reportExports.js';

const PLAYBACK_RATES = [0.25, 0.5, 1, 2, 4] as const;
const LIVE_SOURCE_KEY = '__live__';

export function ReplayPage() {
  const [searchParams] = useSearchParams();
  const stateRing = useTickguardStore((s) => s.stateRing);
  const eventRing = useTickguardStore((s) => s.eventRing);
  const stateVersion = useTickguardStore((s) => s.stateVersion);
  const eventVersion = useTickguardStore((s) => s.eventVersion);
  const hello = useTickguardStore((s) => s.hello);
  const faultLog = useTickguardStore((s) => s.faultLog);
  const latestChain = useTickguardStore((s) => s.latestChain);

  const [selectedSourceKey, setSelectedSourceKey] = useState<string>(LIVE_SOURCE_KEY);
  const [loadedExternal, setLoadedExternal] = useState<ReplaySessionData | null>(null);
  const [idbSessions, setIdbSessions] = useState<SessionMetaRecord[]>([]);
  const [bridgeSessions, setBridgeSessions] = useState<SessionInfo[]>([]);
  const [loadingSource, setLoadingSource] = useState(false);

  const [cursorTMs, setCursorTMs] = useState<number>(0);
  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const initialQueryAppliedRef = useRef(false);

  // Discover IndexedDB + Bridge /api/sessions catalogs cleanly on mount.
  useEffect(() => {
    let active = true;
    void listStoredSessions().then((list) => {
      if (active) setIdbSessions(list);
    });
    void fetch('/api/sessions')
      .then((res) => (res.ok ? (res.json() as Promise<{ sessions?: SessionInfo[] }>) : null))
      .then((data) => {
        if (active && data?.sessions) setBridgeSessions(data.sessions);
      })
      .catch(() => {
        // Bridge optional if viewing local IndexedDB/uploaded recordings offline.
      });
    return () => {
      active = false;
    };
  }, []);

  const liveSession = useMemo(() => {
    void stateVersion;
    void eventVersion;
    return buildReplaySessionFromParts(
      'live-buffer',
      'Current Session Buffer',
      'live',
      hello,
      stateRing.getAllStates(),
      eventRing.getAllEvents(),
      faultLog,
      latestChain,
    );
  }, [stateVersion, eventVersion, hello, stateRing, eventRing, faultLog, latestChain]);

  const activeSession: ReplaySessionData =
    selectedSourceKey === LIVE_SOURCE_KEY ? liveSession : loadedExternal ?? liveSession;

  const bounds = useMemo(() => getReplayBounds(activeSession), [activeSession]);
  const incidents = useMemo(() => detectIncidents(activeSession), [activeSession]);

  const auditSummary = useMemo(() => {
    if (!activeSession.hello) {
      return { total: 0, matches: 0, mismatches: 0, details: [] };
    }
    return auditDecisions(activeSession.decisions, activeSession.hello.policy);
  }, [activeSession]);

  // Initialize cursor from ?t_ms=... query param once, or clamp to session bounds.
  useEffect(() => {
    if (bounds.maxTMs <= bounds.minTMs) {
      setCursorTMs(bounds.minTMs);
      return;
    }
    if (!initialQueryAppliedRef.current) {
      const qT = searchParams.get('t_ms');
      if (qT !== null && qT.trim() !== '') {
        const parsed = Number(qT);
        if (Number.isFinite(parsed)) {
          initialQueryAppliedRef.current = true;
          setCursorTMs(Math.min(bounds.maxTMs, Math.max(bounds.minTMs, parsed)));
          return;
        }
      }
      initialQueryAppliedRef.current = true;
      setCursorTMs(bounds.minTMs);
      return;
    }
    setCursorTMs((prev) => {
      if (prev < bounds.minTMs) return bounds.minTMs;
      if (prev > bounds.maxTMs) return bounds.maxTMs;
      return prev;
    });
  }, [bounds.minTMs, bounds.maxTMs, searchParams]);

  // 60 fps requestAnimationFrame playback loop
  useEffect(() => {
    if (!playing || bounds.maxTMs <= bounds.minTMs) return;
    let rafId = 0;
    let lastWall = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastWall));
      lastWall = now;
      let hitEnd = false;
      setCursorTMs((prev) => {
        const next = prev + dt * playbackRate;
        if (next >= bounds.maxTMs) {
          hitEnd = true;
          return bounds.maxTMs;
        }
        return next;
      });
      if (hitEnd) {
        setPlaying(false);
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, playbackRate, bounds.minTMs, bounds.maxTMs]);

  const frame = useMemo(
    () => getReplayFrameAtTime(activeSession, cursorTMs),
    [activeSession, cursorTMs],
  );

  const effectiveMode =
    frame.modeEvent && (!frame.state || frame.modeEvent.t_ms >= frame.state.t_ms)
      ? frame.modeEvent.to
      : frame.decision?.mode ?? frame.state?.gov.mode ?? null;

  const whyContext = useMemo(() => {
    if (!frame.decision) return null;
    return buildWhyDecisionContext(frame.decision, activeSession);
  }, [frame.decision, activeSession]);

  const handleSelectSource = async (key: string) => {
    setPlaying(false);
    setSelectedSourceKey(key);
    if (key === LIVE_SOURCE_KEY) {
      setLoadedExternal(null);
      return;
    }
    setLoadingSource(true);
    try {
      if (key.startsWith('idb:')) {
        const id = key.slice('idb:'.length);
        const rec = await loadStoredSession(id);
        if (rec) {
          const built = buildReplaySessionFromParts(
            id,
            `IndexedDB · ${id}`,
            'indexeddb',
            rec.meta.hello,
            rec.states,
            rec.events,
            [],
            rec.meta.chain,
          );
          setLoadedExternal(built);
          const b = getReplayBounds(built);
          setCursorTMs(b.minTMs);
        }
      } else if (key.startsWith('bridge:')) {
        const id = key.slice('bridge:'.length);
        const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`);
        if (res.ok) {
          const text = await res.text();
          const parsed = parseNdjsonSessionText(id, `Bridge · ${id}`, 'bridge', text);
          setLoadedExternal(parsed);
          const b = getReplayBounds(parsed);
          setCursorTMs(b.minTMs);
        }
      }
    } finally {
      setLoadingSource(false);
    }
  };

  const handleUploadFile = async (file: File | null) => {
    if (!file) return;
    setPlaying(false);
    const text = await file.text();
    const parsed = parseNdjsonSessionText(file.name, `File · ${file.name}`, 'file', text);
    if (!parsed.hello && hello) {
      parsed.hello = hello;
    }
    setLoadedExternal(parsed);
    setSelectedSourceKey(`file:${file.name}`);
    const b = getReplayBounds(parsed);
    setCursorTMs(b.minTMs);
  };

  const stepDecision = (delta: -1 | 1) => {
    const decs = activeSession.decisions;
    if (decs.length === 0) return;
    setPlaying(false);
    const currentIdx = frame.decision ? decs.findIndex((d) => d.n === frame.decision!.n) : -1;
    const base = currentIdx >= 0 ? currentIdx : 0;
    const nextIdx = Math.min(decs.length - 1, Math.max(0, base + delta));
    setCursorTMs(decs[nextIdx]!.t_ms);
  };

  const jumpIncident = (dir: -1 | 1) => {
    if (incidents.length === 0) return;
    setPlaying(false);
    const eps = 5;
    if (dir < 0) {
      for (let i = incidents.length - 1; i >= 0; i--) {
        if (incidents[i]!.t_ms < cursorTMs - eps) {
          setCursorTMs(incidents[i]!.t_ms);
          return;
        }
      }
      setCursorTMs(incidents[0]!.t_ms);
    } else {
      for (let i = 0; i < incidents.length; i++) {
        if (incidents[i]!.t_ms > cursorTMs + eps) {
          setCursorTMs(incidents[i]!.t_ms);
          return;
        }
      }
      setCursorTMs(incidents[incidents.length - 1]!.t_ms);
    }
  };

  const handleExportIncidentReport = () => {
    const html = buildIncidentReportHtml({
      sessionLabel: activeSession.label,
      hello: activeSession.hello,
      incidents,
      selectedWhy: whyContext,
      audit: auditSummary,
      chain: activeSession.chain,
      sampleDecisionCount: activeSession.decisions.length,
    });
    exportHtml(`tickguard-incident-report-${activeSession.sessionId}.html`, html);
  };

  const durationS = Math.max(0, (bounds.maxTMs - bounds.minTMs) / MS_PER_SECOND);
  const relS = Math.max(0, (cursorTMs - bounds.minTMs) / MS_PER_SECOND);

  return (
    <div className="flex flex-col gap-3">
      {/* Header & Session Loader */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-ink-primary">Incident Replay</h1>
          <p className="text-xs text-ink-secondary">
            Time-travel scrubber over recorded telemetry · independent policy audit · causal Why? inspector.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Replay recording source"
            data-testid="replay-source-select"
            value={selectedSourceKey}
            onChange={(e) => void handleSelectSource(e.target.value)}
            className="rounded-md border border-hairline bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-ink-primary"
          >
            <option value={LIVE_SOURCE_KEY}>
              Live buffer ({liveSession.states.length} states · {liveSession.decisions.length} decisions)
            </option>
            {idbSessions.map((s) => (
              <option key={s.sessionId} value={`idb:${s.sessionId}`}>
                IndexedDB: {s.sessionId} ({s.stateCount} st / {s.eventCount} ev)
              </option>
            ))}
            {bridgeSessions.map((s) => (
              <option key={s.id} value={`bridge:${s.id}`}>
                Bridge .ndjson: {s.id} ({Math.round(s.size_bytes / 1024)} KB)
              </option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-hairline bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:border-qnx">
            <FileUp className="h-3.5 w-3.5 text-ai" aria-hidden="true" />
            <span>Load NDJSON</span>
            <input
              type="file"
              accept=".ndjson,.jsonl,.json"
              className="sr-only"
              data-testid="replay-file-input"
              onChange={(e) => void handleUploadFile(e.target.files?.[0] ?? null)}
            />
          </label>

          <button
            type="button"
            disabled={activeSession.decisions.length === 0}
            onClick={handleExportIncidentReport}
            data-testid="export-incident-report-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-qnx/50 bg-qnx/12 px-3 py-1.5 text-xs font-semibold text-qnx hover:bg-qnx/20 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Incident Report</span>
          </button>
        </div>
      </div>

      {/* Audit Verification Banner */}
      <div
        data-testid="replay-audit-banner"
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
          auditSummary.mismatches === 0
            ? 'border-[#34F5A1]/45 bg-[#34F5A1]/10 text-[#34F5A1]'
            : 'border-[#FF3B5C]/60 bg-[#FF3B5C]/15 text-[#FF8599]'
        }`}
      >
        <div className="flex items-center gap-2 font-mono font-semibold">
          {auditSummary.mismatches === 0 ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {auditSummary.total} decisions re-derived · {auditSummary.mismatches} mismatches
          </span>
        </div>
        <span className="font-mono text-[11px] text-ink-secondary">
          Rule order: runtime/qnx/tg_policy.c:tg_evaluate · policy from target hello · tol 0.03 m/s
        </span>
      </div>

      {auditSummary.mismatches > 0 && (
        <Panel title="AUDIT MISMATCHES DETECTED" glow="alert">
          <div className="max-h-48 overflow-y-auto" data-testid="audit-mismatch-list">
            <table className="w-full text-left font-mono text-xs">
              <thead>
                <tr className="border-b border-hairline text-ink-secondary">
                  <th className="py-1 pr-3">ev #</th>
                  <th className="py-1 pr-3">t_ms</th>
                  <th className="py-1 pr-3">Mismatch</th>
                </tr>
              </thead>
              <tbody>
                {auditSummary.details.slice(0, 50).map((m) => (
                  <tr key={m.seq} className="border-b border-hairline/50 text-[#FF8599]">
                    <td className="py-1 pr-3">#{m.seq}</td>
                    <td className="py-1 pr-3">{m.t_ms.toFixed(1)}</td>
                    <td className="py-1 pr-3">{m.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {loadingSource ? (
        <Panel title="Loading recording...">
          <div className="py-8 text-center font-mono text-xs text-ink-secondary">Parsing session timeline...</div>
        </Panel>
      ) : activeSession.states.length === 0 && activeSession.events.length === 0 ? (
        <Panel title="Time-Travel Incident Recorder">
          <EmptyState
            icon={History}
            title="No recorded telemetry loaded"
            description="Connect to a target to record live frames automatically, pick a Bridge/IndexedDB session, or load docs/sample_capture.ndjson."
          />
        </Panel>
      ) : (
        <>
          {/* Scrubber + Controls */}
          <Panel
            title="Timeline Scrubber"
            subtitle={`Offset +${relS.toFixed(2)} s / ${durationS.toFixed(2)} s · target t_ms = ${cursorTMs.toFixed(1)}`}
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                {effectiveMode && <ModePill mode={effectiveMode} size="sm" />}
                <span className="rounded border border-ai/45 bg-ai/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-ai">
                  REPLAY
                </span>
              </div>
            }
          >
            <div className="space-y-2.5">
              {/* Incident marker strip above range slider */}
              <div className="relative h-4 w-full rounded bg-surface-1/80 border border-hairline">
                {bounds.maxTMs > bounds.minTMs &&
                  incidents.map((inc) => {
                    const pct = ((inc.t_ms - bounds.minTMs) / (bounds.maxTMs - bounds.minTMs)) * 100;
                    const color =
                      inc.kind === 'mode_escalation'
                        ? 'bg-[#FFC24B]'
                        : inc.kind === 'reject_burst'
                          ? 'bg-[#FF3B5C]'
                          : inc.kind === 'restart'
                            ? 'bg-qnx'
                            : 'bg-[#FF8A3D]';
                    return (
                      <button
                        key={inc.id}
                        type="button"
                        title={`${inc.title} (${inc.t_ms.toFixed(1)} ms)`}
                        onClick={() => {
                          setPlaying(false);
                          setCursorTMs(inc.t_ms);
                        }}
                        style={{ left: `${Math.min(99, Math.max(0, pct))}%` }}
                        className={`absolute top-0.5 h-3 w-1.5 -translate-x-1/2 rounded-sm ${color} opacity-85 hover:opacity-100`}
                      />
                    );
                  })}
              </div>

              <input
                type="range"
                aria-label="Replay timeline scrubber"
                data-testid="replay-scrubber"
                min={bounds.minTMs}
                max={bounds.maxTMs > bounds.minTMs ? bounds.maxTMs : bounds.minTMs + 1}
                step={1}
                value={cursorTMs}
                onChange={(e) => {
                  setPlaying(false);
                  setCursorTMs(Number(e.target.value));
                }}
                className="w-full accent-qnx"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => jumpIncident(-1)}
                    data-testid="prev-incident-btn"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2.5 py-1 text-xs text-ink-primary hover:border-qnx"
                  >
                    <SkipBack className="h-3.5 w-3.5 text-[#FF8A3D]" aria-hidden="true" />
                    <span>Prev incident</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => stepDecision(-1)}
                    data-testid="prev-decision-btn"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-1 text-xs text-ink-primary hover:border-qnx"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>-1 decision</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (cursorTMs >= bounds.maxTMs) setCursorTMs(bounds.minTMs);
                      setPlaying((p) => !p);
                    }}
                    data-testid="replay-play-btn"
                    className="inline-flex items-center gap-1.5 rounded border border-qnx/60 bg-qnx/15 px-3 py-1 text-xs font-semibold text-qnx hover:bg-qnx/25"
                  >
                    {playing ? (
                      <>
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Play</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => stepDecision(1)}
                    data-testid="next-decision-btn"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2 py-1 text-xs text-ink-primary hover:border-qnx"
                  >
                    <span>+1 decision</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpIncident(1)}
                    data-testid="next-incident-btn"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-2.5 py-1 text-xs text-ink-primary hover:border-qnx"
                  >
                    <span>Next incident</span>
                    <SkipForward className="h-3.5 w-3.5 text-[#FF8A3D]" aria-hidden="true" />
                  </button>
                </div>

                <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
                  <FastForward className="mr-1 h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
                  {PLAYBACK_RATES.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => setPlaybackRate(rate)}
                      className={`rounded px-2 py-0.5 font-mono text-xs ${
                        playbackRate === rate
                          ? 'bg-qnx/20 text-qnx font-semibold'
                          : 'bg-surface-2 text-ink-secondary hover:text-ink-primary'
                      }`}
                    >
                      {rate}×
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Panel>

          {/* Main Replay Grid: 3D Twin + Why? Inspector */}
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-12">
            <div className="xl:col-span-6">
              <ErrorBoundary name="Replay 3D Twin">
                <TwinViewport
                  overrideState={frame.state}
                  overridePrevState={frame.prevState}
                  overridePolicy={activeSession.hello?.policy ?? null}
                  overrideDecision={frame.decision}
                  isReplay
                />
              </ErrorBoundary>
            </div>

            <div className="xl:col-span-6">
              <ErrorBoundary name="Why Inspector">
                <ReplayWhyPanel context={whyContext} policy={activeSession.hello?.policy ?? null} />
              </ErrorBoundary>
            </div>
          </div>

          {/* Auto-detected Incidents list */}
          <ErrorBoundary name="Detected Incidents">
            <Panel
              title="Auto-Detected Incidents"
              subtitle={`${incidents.length} incident markers (mode escalation, reject burst, restart, fault transition)`}
            >
              {incidents.length === 0 ? (
                <div className="font-mono text-xs text-ink-secondary">
                  No escalations, reject bursts, faults, or restarts detected in this session.
                </div>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1" data-testid="incident-list">
                  {incidents.map((inc) => (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        setCursorTMs(inc.t_ms);
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-md border border-hairline bg-surface-1/70 px-3 py-2 text-left text-xs hover:border-qnx"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-ink-primary">{inc.title}</span>
                          <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                            {inc.kind}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-ink-secondary">{inc.summary}</div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-qnx tabular-nums">
                        {inc.t_ms.toFixed(1)} ms
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Panel>
          </ErrorBoundary>
        </>
      )}
    </div>
  );
}
