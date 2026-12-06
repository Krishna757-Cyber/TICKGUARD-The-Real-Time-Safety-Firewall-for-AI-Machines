import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  EyeOff,
  Flame,
  Gauge,
  Lock,
  Play,
  ShieldOff,
  Skull,
  Snowflake,
  Square,
  Trash2,
  UserRound,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { COMMAND_LIMITS, type FaultName } from '@tickguard/protocol';
import { FAULT_CATALOG } from '../chaos/faultCatalog.js';
import { exportHtml } from '../utils/exportUtils.js';
import {
  createStoreScenarioAdapter,
  runAllChaosScenarios,
  runChaosScenario,
  SCENARIO_DEFINITIONS,
  type ScenarioId,
} from '../chaos/scenarios.js';
import type { StoredChaosReport, StoredChaosScenarioResult } from '../store/persistence.js';
import { useLiveDisplaySnapshot, useTickguardStore } from '../store/useTickguardStore.js';
import { ErrorBoundary, Panel } from '../components/ui/index.js';

const FAULT_ICONS: Record<FaultName, typeof Snowflake> = {
  sensor_freeze: Snowflake,
  ai_delay: Clock,
  ai_malicious: Gauge,
  ai_blind: EyeOff,
  ai_freeze: WifiOff,
  ai_crash: Skull,
  governor_kill: ShieldOff,
  cpu_hog: Cpu,
};

function statusBadgeClasses(status: StoredChaosScenarioResult['status']): string {
  switch (status) {
    case 'pass':
      return 'border-[#34F5A1]/45 bg-[#34F5A1]/12 text-[#34F5A1]';
    case 'fail':
      return 'border-[#FF3B5C]/55 bg-[#FF3B5C]/15 text-[#FF6B85]';
    case 'not_meaningful':
      return 'border-[#FFC24B]/50 bg-[#FFC24B]/12 text-[#FFC24B]';
    case 'aborted':
      return 'border-hairline bg-surface-2 text-ink-secondary';
  }
}

function statusLabel(status: StoredChaosScenarioResult['status']): string {
  switch (status) {
    case 'pass':
      return 'PASS';
    case 'fail':
      return 'FAIL';
    case 'not_meaningful':
      return 'NOT MEANINGFUL ON HOST SIM';
    case 'aborted':
      return 'ABORTED';
  }
}

function downloadChaosReportHtml(report: StoredChaosReport): void {
  const rowsHtml = report.results
    .map(
      (r) => `<tr>
        <td>${r.title}</td>
        <td><strong>${statusLabel(r.status)}</strong></td>
        <td>${r.summary}</td>
        <td>${r.durationMs} ms</td>
      </tr>`,
    )
    .join('');

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>TICKGUARD Chaos Verification Report</title>
<style>body{font-family:system-ui,sans-serif;background:#04060a;color:#e6f1ff;padding:24px;}
table{width:100%;border-collapse:collapse;margin-top:16px;}
th,td{border:1px solid rgba(120,200,255,.2);padding:8px 10px;text-align:left;font-size:13px;}
th{background:#0a0f16;}
.note{margin-top:16px;color:#8fa4bd;font-size:12px;}</style></head>
<body>
<h1>TICKGUARD Chaos Verification Report</h1>
<p>Platform: ${report.platformSysname} ${report.platformRelease} · Session: ${report.sessionId} · Generated: ${new Date(report.createdWallMs).toISOString()}</p>
<table><thead><tr><th>Scenario</th><th>Result</th><th>Measured Outcome</th><th>Duration</th></tr></thead><tbody>${rowsHtml}</tbody></table>
<p class="note">Prototype verification telemetry. Not a safety certification.</p>
</body></html>`;

  exportHtml(`${report.reportId}.html`, html);
}

export function ChaosPage() {
  const sendCommand = useTickguardStore((s) => s.sendCommand);
  const saveChaosReport = useTickguardStore((s) => s.saveChaosReport);
  const commandHistory = useTickguardStore((s) => s.commandHistory);
  const chaosReports = useTickguardStore((s) => s.chaosReports);
  const { isLive, hello, state } = useLiveDisplaySnapshot();

  const [aheadM, setAheadM] = useState<number>(3);
  const [runningAll, setRunningAll] = useState(false);
  const [runningId, setRunningId] = useState<ScenarioId | null>(null);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [scenarioResults, setScenarioResults] = useState<Record<string, StoredChaosScenarioResult>>({});
  const [confirmAction, setConfirmAction] = useState<{ title: string; body: string; onConfirm: () => void } | null>(
    null,
  );
  const abortRef = useRef<AbortController | null>(null);

  if (hello?.fault_injection === 0) {
    return (
      <div className="grid grid-cols-12 gap-3">
        <div className="col-span-12">
          <h1 className="font-display text-lg font-bold text-ink-primary">Chaos Lab</h1>
        </div>
        <div className="col-span-12">
          <Panel title="Fault Injection Disabled">
            <div className="flex items-center gap-3 py-6 text-xs text-ink-secondary">
              <Lock className="h-5 w-5 text-qnx" aria-hidden="true" />
              <span>
                Target binary compiled with <code>-DTG_FAULT_INJECTION=0</code>; Chaos Lab is hidden.
              </span>
            </div>
          </Panel>
        </div>
      </div>
    );
  }

  const policy = hello?.policy ?? null;
  const faults = hello?.faults ?? [];
  const faultMask = state?.faults ?? 0;
  const busy = runningAll || runningId !== null;
  const controlsDisabled = !isLive || busy;

  const executeSingleScenario = async (id: ScenarioId) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunningId(id);
    setProgressText(`Starting ${id}...`);
    try {
      const res = await runChaosScenario(id, createStoreScenarioAdapter(), ctrl.signal, (txt) =>
        setProgressText(txt),
      );
      setScenarioResults((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setScenarioResults((prev) => ({
        ...prev,
        [id]: {
          id,
          title: id,
          status: ctrl.signal.aborted ? 'aborted' : 'fail',
          summary: err instanceof Error ? err.message : String(err),
          durationMs: 0,
          evidenceTMs: null,
          metrics: {},
        },
      }));
    } finally {
      setRunningId(null);
      setProgressText(null);
      abortRef.current = null;
    }
  };

  const executeRunAll = async () => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunningAll(true);
    setProgressText('Starting Run All suite...');
    try {
      const report = await runAllChaosScenarios(
        createStoreScenarioAdapter(),
        ctrl.signal,
        (idx, total, text) => setProgressText(`[${idx}/${total}] ${text}`),
      );
      const map: Record<string, StoredChaosScenarioResult> = {};
      for (const r of report.results) {
        map[r.id] = r;
      }
      setScenarioResults(map);
      await saveChaosReport(report);
    } finally {
      setRunningAll(false);
      setProgressText(null);
      abortRef.current = null;
    }
  };

  const handleAbort = () => {
    abortRef.current?.abort();
    sendCommand({ cmd: 'clear_faults' });
    sendCommand({ cmd: 'pedestrian', active: false });
  };

  const handleRunScenarioClick = (id: ScenarioId, requiresConfirm?: boolean) => {
    if (requiresConfirm) {
      setConfirmAction({
        title: 'Confirm governor_kill execution',
        body: 'This scenario kills the real-time governor process via SIGKILL to verify the actuator dead-man brake and fail-closed restart.',
        onConfirm: () => {
          setConfirmAction(null);
          void executeSingleScenario(id);
        },
      });
      return;
    }
    void executeSingleScenario(id);
  };

  const handleRunAllClick = () => {
    setConfirmAction({
      title: 'Confirm Run All Chaos Scenarios',
      body: 'Runs all 7 self-verifying fault scenarios sequentially, including governor_kill (SIGKILL). Faults and pedestrian state are cleared automatically afterward.',
      onConfirm: () => {
        setConfirmAction(null);
        void executeRunAll();
      },
    });
  };

  const latestReport = chaosReports[0] ?? null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-lg font-bold text-ink-primary">Chaos Lab</h1>
          <p className="text-xs text-ink-secondary">
            Real target fault injection & automated self-verifying scenarios against live telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isLive && (
            <span className="rounded border border-[#FF3B5C]/50 bg-[#FF3B5C]/15 px-2.5 py-1 font-mono text-xs text-[#FF8599]">
              Controls disabled — LINK LOST
            </span>
          )}
          <button
            type="button"
            disabled={!isLive}
            onClick={() => sendCommand({ cmd: 'clear_faults' })}
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline-strong bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink-primary hover:border-qnx disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Trash2 className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span>Clear faults</span>
          </button>

          {busy ? (
            <button
              type="button"
              onClick={handleAbort}
              data-testid="abort-scenario-btn"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#FF3B5C]/60 bg-[#FF3B5C]/18 px-3 py-1.5 text-xs font-semibold text-[#FF8599] hover:bg-[#FF3B5C]/25"
            >
              <Square className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Abort & clean up</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={handleRunAllClick}
              data-testid="run-all-btn"
              className="inline-flex items-center gap-1.5 rounded-md border border-qnx/60 bg-qnx/15 px-3 py-1.5 text-xs font-semibold text-qnx hover:bg-qnx/25 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run all (7 scenarios)</span>
            </button>
          )}
        </div>
      </div>

      {progressText && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-qnx/45 bg-qnx/10 px-3 py-2 font-mono text-xs text-qnx"
        >
          <Flame className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{progressText}</span>
        </div>
      )}

      {/* 1. Fault Injection Cards from hello.faults */}
      <ErrorBoundary name="Fault Matrix">
        <Panel title="Target Fault Matrix" subtitle="Toggles & one-shot process faults from hello.faults">
          {faults.length === 0 ? (
            <div className="font-mono text-xs text-ink-secondary">— awaiting target hello.faults</div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-4">
              {faults.map((faultName, idx) => {
                const entry = FAULT_CATALOG[faultName];
                const Icon = FAULT_ICONS[faultName];
                const active = (faultMask & (1 << idx)) !== 0;

                const onAction = () => {
                  if (entry.requiresConfirm) {
                    setConfirmAction({
                      title: 'Confirm governor_kill SIGKILL',
                      body: 'This will SIGKILL the live governor process. The actuator dead-man brakes the robot and the supervisor restarts the governor fail-closed.',
                      onConfirm: () => {
                        setConfirmAction(null);
                        sendCommand({ cmd: 'fault', name: faultName, enable: true });
                      },
                    });
                    return;
                  }
                  sendCommand({
                    cmd: 'fault',
                    name: faultName,
                    enable: entry.kind === 'oneshot' ? true : !active,
                  });
                };

                return (
                  <div
                    key={faultName}
                    data-testid={`fault-card-${faultName}`}
                    className={`flex flex-col justify-between rounded-lg border p-3 transition-colors ${
                      active
                        ? 'border-[#FFC24B]/60 bg-[#FFC24B]/10'
                        : 'border-hairline bg-surface-1/75'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-display text-xs font-semibold text-ink-primary">
                          <Icon className="h-4 w-4 text-qnx" aria-hidden="true" />
                          <span>{entry.title}</span>
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            active ? 'bg-[#FFC24B]/20 text-[#FFC24B]' : 'bg-surface-2 text-ink-secondary'
                          }`}
                        >
                          {active ? 'ACTIVE' : 'CLEAR'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-secondary">
                        {entry.whatHappens(policy)}
                      </p>
                      <p className="mt-1 font-mono text-[10px] leading-relaxed text-qnx">
                        Expected: {entry.expectedResponse(policy)}
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={controlsDisabled}
                      onClick={onAction}
                      data-testid={`fault-btn-${faultName}`}
                      className={`mt-3 w-full rounded border px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        entry.requiresConfirm
                          ? 'border-[#FF3B5C]/55 bg-[#FF3B5C]/15 text-[#FF8599] hover:bg-[#FF3B5C]/25'
                          : active
                            ? 'border-[#FFC24B]/60 bg-[#FFC24B]/20 text-[#FFC24B] hover:bg-[#FFC24B]/30'
                            : 'border-hairline-strong bg-surface-2 text-ink-primary hover:border-qnx'
                      }`}
                    >
                      {entry.kind === 'oneshot'
                        ? `Trigger ${faultName}`
                        : active
                          ? `Disable ${faultName}`
                          : `Enable ${faultName}`}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </ErrorBoundary>

      {/* 2. Pedestrian Controls + Command Ack/Error Feed */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <Panel title="Pedestrian Simulation Controls" subtitle="Placed strictly on target via `pedestrian` command">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="ped-ahead-slider" className="text-ink-secondary">
                  Distance ahead of robot
                </label>
                <span className="font-mono font-semibold text-qnx tabular-nums">{aheadM.toFixed(1)} m</span>
              </div>
              <input
                id="ped-ahead-slider"
                type="range"
                min={COMMAND_LIMITS.AHEAD_MIN_M}
                max={COMMAND_LIMITS.AHEAD_MAX_M}
                step={0.1}
                value={aheadM}
                disabled={controlsDisabled}
                onChange={(e) => setAheadM(Number(e.target.value))}
                className="w-full accent-[#2DE2E6]"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => sendCommand({ cmd: 'pedestrian', active: true, ahead_m: aheadM })}
                  data-testid="ped-place-btn"
                  className="inline-flex items-center gap-1.5 rounded border border-qnx/50 bg-qnx/12 px-3 py-1.5 text-xs font-semibold text-qnx hover:bg-qnx/20 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Place at {aheadM.toFixed(1)} m</span>
                </button>
                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() =>
                    sendCommand({
                      cmd: 'pedestrian',
                      active: true,
                      ahead_m: policy ? Math.min(policy.caution_distance_m, 2) : COMMAND_LIMITS.AHEAD_MIN_M,
                    })
                  }
                  data-testid="ped-sudden-btn"
                  className="inline-flex items-center gap-1.5 rounded border border-[#FF8A3D]/55 bg-[#FF8A3D]/15 px-3 py-1.5 text-xs font-semibold text-[#FF8A3D] hover:bg-[#FF8A3D]/25 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sudden crossing</span>
                </button>
                <button
                  type="button"
                  disabled={controlsDisabled}
                  onClick={() => sendCommand({ cmd: 'pedestrian', active: false })}
                  data-testid="ped-remove-btn"
                  className="rounded border border-hairline-strong bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink-primary hover:border-qnx disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Remove pedestrian
                </button>
              </div>
              <div className="font-mono text-xs text-ink-secondary tabular-nums">
                Target state: {state ? (state.ped.active ? `ACTIVE at ${state.ped.pos_m.toFixed(2)} m` : 'CLEAR') : '—'}
              </div>
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-6">
          <Panel title="Command Ack / Error Log" subtitle="Live upstream command verification">
            <div className="h-36 overflow-y-auto pr-1" data-testid="command-ack-log">
              {commandHistory.length === 0 ? (
                <div className="flex h-full items-center justify-center font-mono text-xs text-ink-secondary">
                  No commands dispatched in this session
                </div>
              ) : (
                <ul className="space-y-1 font-mono text-[11px]">
                  {commandHistory.slice(0, 25).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded border border-hairline bg-surface-1/70 px-2 py-1"
                    >
                      <span className="truncate text-ink-primary">{item.raw}</span>
                      <span
                        className={
                          item.status === 'ack'
                            ? 'text-[#34F5A1]'
                            : item.status === 'error'
                              ? 'text-[#FF6B85]'
                              : 'text-[#FFC24B]'
                        }
                      >
                        {item.status === 'ack'
                          ? 'ACK'
                          : item.status === 'error'
                            ? `ERR: ${item.detail ?? ''}`
                            : 'SENT'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Panel>
        </div>
      </div>

      {/* 3. Self-verifying Scenario Scripts */}
      <ErrorBoundary name="Scenario Scripts">
        <Panel
          title="Self-Verifying Scenario Scripts"
          subtitle="Orchestrated via bridge commands and verified against live telemetry"
        >
          <div className="space-y-2">
            {SCENARIO_DEFINITIONS.map((def) => {
              const res = scenarioResults[def.id];
              const isRunning = runningId === def.id;

              return (
                <div
                  key={def.id}
                  data-testid={`scenario-row-${def.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-hairline bg-surface-1/70 p-3"
                >
                  <div className="min-w-[240px] flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-sm font-semibold text-ink-primary">{def.title}</span>
                      {res && (
                        <span
                          data-testid={`scenario-badge-${def.id}`}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${statusBadgeClasses(res.status)}`}
                        >
                          {res.status === 'pass' ? (
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          ) : res.status === 'fail' ? (
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{statusLabel(res.status)}</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-ink-secondary">{def.description}</p>
                    {res && (
                      <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink-primary">
                        <span>{res.summary}</span>
                        {res.evidenceTMs !== null && (
                          <Link
                            to={`/replay?t_ms=${res.evidenceTMs}`}
                            className="text-qnx underline hover:text-ink-primary"
                          >
                            Inspect in Replay ({res.evidenceTMs.toFixed(0)} ms)
                          </Link>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={controlsDisabled}
                    onClick={() => handleRunScenarioClick(def.id, def.requiresConfirm)}
                    data-testid={`scenario-run-${def.id}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-qnx/45 bg-qnx/12 px-3 py-1.5 text-xs font-semibold text-qnx hover:bg-qnx/20 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isRunning ? 'Running…' : 'Run'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </Panel>
      </ErrorBoundary>

      {/* 4. One-Page Run-All Report */}
      {latestReport && (
        <Panel
          title="Chaos Verification Report"
          subtitle={`Platform: ${latestReport.platformSysname} ${latestReport.platformRelease} · Saved to session ${latestReport.sessionId}`}
          actions={
            <button
              type="button"
              onClick={() => downloadChaosReportHtml(latestReport)}
              className="inline-flex items-center gap-1.5 rounded border border-qnx/45 bg-qnx/12 px-2.5 py-1 font-mono text-xs text-qnx hover:bg-qnx/20"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export HTML Report</span>
            </button>
          }
        >
          <div className="overflow-x-auto" data-testid="chaos-runall-report">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-hairline text-ink-secondary">
                  <th className="py-2 pr-3 font-medium">Scenario</th>
                  <th className="py-2 pr-3 font-medium">Outcome</th>
                  <th className="py-2 pr-3 font-medium">Measured Evidence</th>
                  <th className="py-2 font-medium text-right">Duration</th>
                </tr>
              </thead>
              <tbody>
                {latestReport.results.map((r) => (
                  <tr key={r.id} className="border-b border-hairline/60">
                    <td className="py-2 pr-3 font-semibold text-ink-primary">{r.title}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${statusBadgeClasses(r.status)}`}
                      >
                        {statusLabel(r.status)}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[11px] text-ink-secondary">{r.summary}</td>
                    <td className="py-2 text-right font-mono text-[11px] text-ink-primary tabular-nums">
                      {r.durationMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* Safety Confirm Modal for governor_kill */}
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-chaos-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-void/80 p-4 backdrop-blur-sm"
        >
          <div className="glass-panel w-full max-w-md border-[#FF3B5C]/55 p-5 shadow-2xl">
            <div className="flex items-center gap-2 text-[#FF8599]">
              <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
              <h2 id="confirm-chaos-title" className="font-display text-base font-semibold">
                {confirmAction.title}
              </h2>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary">{confirmAction.body}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="rounded border border-hairline-strong bg-surface-2 px-3 py-1.5 text-xs text-ink-primary hover:border-qnx"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmAction.onConfirm}
                data-testid="confirm-chaos-btn"
                className="rounded border border-[#FF3B5C]/60 bg-[#FF3B5C]/20 px-3 py-1.5 text-xs font-semibold text-[#FF8599] hover:bg-[#FF3B5C]/30"
              >
                Confirm & Execute
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
