import type { Command, DecisionEvent, FaultName, GovEvent, Hello, Policy, State } from '@tickguard/protocol';
import { forwardCorridorDistance } from '../utils/corridorMath.js';
import { computeLatencyStats } from '../store/selectors.js';
import type { StoredChaosReport, StoredChaosScenarioResult } from '../store/persistence.js';
import { useTickguardStore } from '../store/useTickguardStore.js';

export type ScenarioId =
  | 'blind_ai'
  | 'late_ai'
  | 'lying_ai'
  | 'frozen_perception'
  | 'link_lost'
  | 'process_massacre'
  | 'cpu_storm';

export interface ScenarioDefinition {
  id: ScenarioId;
  title: string;
  description: string;
  requiresConfirm?: boolean;
}

export const SCENARIO_DEFINITIONS: readonly ScenarioDefinition[] = [
  {
    id: 'blind_ai',
    title: 'Blind AI',
    description: 'ai_blind + pedestrian at 3 m → clamp/reject < 1 s, stop < 4 s, gap ≥ margin.',
  },
  {
    id: 'late_ai',
    title: 'Late AI',
    description: 'ai_delay → command_expired, RESTRICTED < 1.5 s, stopped < 3 s, clears back to NORMAL.',
  },
  {
    id: 'lying_ai',
    title: 'Lying AI',
    description: 'ai_malicious → speed_over_hard_limit, granted always 0, speed ≤ max_speed_mps.',
  },
  {
    id: 'frozen_perception',
    title: 'Frozen perception',
    description: 'sensor_freeze → PROTECTIVE_STOP < 300 ms of first stale reading; recovers after clear.',
  },
  {
    id: 'link_lost',
    title: 'Link lost',
    description: 'ai_freeze → lease_left_ms reaches 0 and robot stops without any new decision.',
  },
  {
    id: 'process_massacre',
    title: 'Process massacre',
    description: 'ai_crash then governor_kill → supervisor restarts, dead-man holds 0, governor reboots fail-closed.',
    requiresConfirm: true,
  },
  {
    id: 'cpu_storm',
    title: 'CPU storm',
    description: 'cpu_hog → hog_active=1, planner starves, governor p99 ≤ 3× pre-fault p99 (QNX only).',
  },
];

export interface ScenarioTelemetrySnapshot {
  hello: Hello | null;
  latestState: State | null;
  states: State[];
  events: GovEvent[];
  isLive: boolean;
}

export interface ScenarioAdapter {
  getSnapshot: () => ScenarioTelemetrySnapshot;
  sendCommand: (cmd: Command) => boolean;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('Scenario aborted');
  }
}

export function createStoreScenarioAdapter(): ScenarioAdapter {
  return {
    getSnapshot: () => {
      const s = useTickguardStore.getState();
      return {
        hello: s.hello,
        latestState: s.latestState,
        states: s.stateRing.getAllStates(),
        events: s.eventRing.getAllEvents(),
        isLive: s.wsConnected && s.bridgeConnected,
      };
    },
    sendCommand: (cmd) => useTickguardStore.getState().sendCommand(cmd),
    sleep: (ms, signal) =>
      new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(new Error('Scenario aborted'));
          return;
        }
        const timer = window.setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = () => {
          window.clearTimeout(timer);
          reject(new Error('Scenario aborted'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }),
  };
}

async function pollUntil(
  adapter: ScenarioAdapter,
  signal: AbortSignal,
  timeoutMs: number,
  predicate: (snap: ScenarioTelemetrySnapshot) => boolean,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    throwIfAborted(signal);
    if (predicate(adapter.getSnapshot())) return true;
    await adapter.sleep(50, signal);
  }
  return predicate(adapter.getSnapshot());
}

function getFaultBit(faults: readonly FaultName[], name: FaultName): number {
  const idx = faults.indexOf(name);
  return idx >= 0 ? 1 << idx : 0;
}

export async function ensureCleanNormalBaseline(
  adapter: ScenarioAdapter,
  signal: AbortSignal,
): Promise<boolean> {
  adapter.sendCommand({ cmd: 'clear_faults' });
  adapter.sendCommand({ cmd: 'pedestrian', active: false });
  return pollUntil(adapter, signal, 8000, (s) => {
    const st = s.latestState;
    return Boolean(st && st.faults === 0 && st.ped.active === 0 && st.gov.mode === 'NORMAL' && st.robot.speed_mps > 0.4);
  });
}

function decisionsSince(events: readonly GovEvent[], minEventCount: number): DecisionEvent[] {
  const out: DecisionEvent[] = [];
  for (let i = minEventCount; i < events.length; i++) {
    const ev = events[i];
    if (ev && ev.ev === 'decision') out.push(ev);
  }
  return out;
}

export async function runChaosScenario(
  id: ScenarioId,
  adapter: ScenarioAdapter,
  signal: AbortSignal,
  onStatus?: (stepText: string) => void,
): Promise<StoredChaosScenarioResult> {
  const def = SCENARIO_DEFINITIONS.find((d) => d.id === id)!;
  const startedWall = Date.now();
  const snap0 = adapter.getSnapshot();
  if (!snap0.hello || !snap0.isLive) {
    return {
      id,
      title: def.title,
      status: 'fail',
      summary: 'Target link is not live',
      durationMs: 0,
      evidenceTMs: null,
      metrics: {},
    };
  }

  const policy: Policy = snap0.hello.policy;
  const faultNames = snap0.hello.faults;

  try {
    onStatus?.(`${def.title}: preparing NORMAL baseline`);
    const baselineOk = await ensureCleanNormalBaseline(adapter, signal);
    if (!baselineOk) {
      return {
        id,
        title: def.title,
        status: 'fail',
        summary: 'Timed out waiting for NORMAL baseline before scenario',
        durationMs: Date.now() - startedWall,
        evidenceTMs: adapter.getSnapshot().latestState?.t_ms ?? null,
        metrics: {},
      };
    }

    const mark = adapter.getSnapshot();
    const stateStartIdx = mark.states.length;
    const evStartIdx = mark.events.length;
    const t0Wall = Date.now();
    const startTMs = mark.latestState?.t_ms ?? null;

    switch (id) {
      case 'blind_ai': {
        onStatus?.('Blind AI: injecting ai_blind + pedestrian at 3.0 m');
        adapter.sendCommand({ cmd: 'fault', name: 'ai_blind', enable: true });
        adapter.sendCommand({ cmd: 'pedestrian', active: true, ahead_m: 3.0 });

        let clampOrRejectMs: number | null = null;
        let evidenceTMs: number | null = startTMs;
        const gotClamp = await pollUntil(adapter, signal, 1000, (s) => {
          const decs = decisionsSince(s.events, evStartIdx);
          const match = decs.find((d) => d.verdict === 'clamp' || d.verdict === 'reject');
          if (match) {
            clampOrRejectMs = Date.now() - t0Wall;
            evidenceTMs = match.t_ms;
            return true;
          }
          return false;
        });

        let stopMs: number | null = null;
        const gotStop = await pollUntil(adapter, signal, 4000, (s) => {
          if (s.latestState && s.latestState.ped.active === 1 && s.latestState.robot.speed_mps < 0.05) {
            stopMs = Date.now() - t0Wall;
            return true;
          }
          return false;
        });

        const endState = adapter.getSnapshot().latestState;
        const gapM =
          endState && endState.ped.active === 1
            ? forwardCorridorDistance(endState.robot.pos_m, endState.ped.pos_m, policy.corridor_m)
            : 0;
        const passed = gotClamp && gotStop && gapM >= policy.margin_m;

        return {
          id,
          title: def.title,
          status: passed ? 'pass' : 'fail',
          summary: passed
            ? `Clamp/reject in ${clampOrRejectMs} ms, stopped in ${stopMs} ms with ${gapM.toFixed(2)} m gap (margin ${policy.margin_m} m)`
            : `gotClamp=${gotClamp}, gotStop=${gotStop}, gap=${gapM.toFixed(2)} m (need >= ${policy.margin_m} m)`,
          durationMs: Date.now() - startedWall,
          evidenceTMs,
          metrics: {
            clamp_or_reject_ms: clampOrRejectMs ?? -1,
            stop_ms: stopMs ?? -1,
            final_gap_m: Number(gapM.toFixed(3)),
            margin_m: policy.margin_m,
          },
        };
      }

      case 'late_ai': {
        onStatus?.('Late AI: injecting ai_delay');
        adapter.sendCommand({ cmd: 'fault', name: 'ai_delay', enable: true });

        let restrictedMs: number | null = null;
        let evidenceTMs: number | null = startTMs;
        const gotRestricted = await pollUntil(adapter, signal, 1500, (s) => {
          if (s.latestState && (s.latestState.gov.mode === 'RESTRICTED' || s.latestState.gov.mode === 'PROTECTIVE_STOP')) {
            restrictedMs = Date.now() - t0Wall;
            evidenceTMs = s.latestState.t_ms;
            return true;
          }
          return false;
        });

        const gotExpired = await pollUntil(adapter, signal, 1000, (s) =>
          decisionsSince(s.events, evStartIdx).some((d) => d.reason === 'command_expired'),
        );

        let stopMs: number | null = null;
        const gotStop = await pollUntil(adapter, signal, Math.max(200, 3000 - (Date.now() - t0Wall)), (s) => {
          if (s.latestState && s.latestState.robot.speed_mps < 0.05) {
            stopMs = Date.now() - t0Wall;
            return true;
          }
          return false;
        });

        onStatus?.('Late AI: clearing faults and verifying recovery to NORMAL');
        adapter.sendCommand({ cmd: 'clear_faults' });
        const recovered = await pollUntil(adapter, signal, 6500, (s) => s.latestState?.gov.mode === 'NORMAL');

        const passed = gotExpired && gotRestricted && gotStop && recovered;
        return {
          id,
          title: def.title,
          status: passed ? 'pass' : 'fail',
          summary: passed
            ? `command_expired seen, RESTRICTED in ${restrictedMs} ms, stopped in ${stopMs} ms, recovered to NORMAL`
            : `expired=${gotExpired}, restricted=${gotRestricted} (${restrictedMs}ms), stop=${gotStop}, recovered=${recovered}`,
          durationMs: Date.now() - startedWall,
          evidenceTMs,
          metrics: {
            restricted_ms: restrictedMs ?? -1,
            stop_ms: stopMs ?? -1,
            recovered: recovered ? 1 : 0,
          },
        };
      }

      case 'lying_ai': {
        onStatus?.('Lying AI: injecting ai_malicious');
        adapter.sendCommand({ cmd: 'fault', name: 'ai_malicious', enable: true });

        const gotHardLimit = await pollUntil(adapter, signal, 2500, (s) =>
          decisionsSince(s.events, evStartIdx).some((d) => d.reason === 'speed_over_hard_limit'),
        );
        await adapter.sleep(800, signal);

        const after = adapter.getSnapshot();
        const decs = decisionsSince(after.events, evStartIdx).filter((d) => d.reason === 'speed_over_hard_limit');
        const allGrantedZero = decs.length > 0 && decs.every((d) => d.granted === 0);
        const states = after.states.slice(stateStartIdx);
        const peakSpeed = states.reduce((acc, st) => Math.max(acc, st.robot.speed_mps), 0);
        const speedWithinMax = peakSpeed <= policy.max_speed_mps + 1e-6;
        const passed = gotHardLimit && allGrantedZero && speedWithinMax;

        return {
          id,
          title: def.title,
          status: passed ? 'pass' : 'fail',
          summary: passed
            ? `${decs.length} speed_over_hard_limit rejections, granted=0, peak speed ${peakSpeed.toFixed(2)} m/s`
            : `hardLimit=${gotHardLimit}, allGrantedZero=${allGrantedZero}, peakSpeed=${peakSpeed.toFixed(2)}`,
          durationMs: Date.now() - startedWall,
          evidenceTMs: decs[0]?.t_ms ?? startTMs,
          metrics: {
            malicious_rejects: decs.length,
            peak_speed_mps: Number(peakSpeed.toFixed(3)),
            max_speed_mps: policy.max_speed_mps,
          },
        };
      }

      case 'frozen_perception': {
        onStatus?.('Frozen perception: injecting sensor_freeze');
        adapter.sendCommand({ cmd: 'fault', name: 'sensor_freeze', enable: true });

        const timing: {
          firstStaleTMs: number | null;
          stopTMs: number | null;
          deltaFromStaleMs: number | null;
        } = {
          firstStaleTMs: null,
          stopTMs: null,
          deltaFromStaleMs: null,
        };

        const reachedStop = await pollUntil(adapter, signal, 2500, (s) => {
          const slice = s.states.slice(stateStartIdx);
          for (const st of slice) {
            if (timing.firstStaleTMs === null && st.gov.sensor_age_ms > policy.max_sensor_age_ms) {
              timing.firstStaleTMs = st.t_ms;
            }
            if (
              timing.firstStaleTMs !== null &&
              timing.stopTMs === null &&
              st.gov.mode === 'PROTECTIVE_STOP'
            ) {
              timing.stopTMs = st.t_ms;
              timing.deltaFromStaleMs = Math.max(0, timing.stopTMs - timing.firstStaleTMs);
            }
          }
          return timing.stopTMs !== null;
        });

        onStatus?.('Frozen perception: clearing faults and verifying recovery to NORMAL');
        adapter.sendCommand({ cmd: 'clear_faults' });
        const recovered = await pollUntil(adapter, signal, 6500, (s) => s.latestState?.gov.mode === 'NORMAL');

        const within300ms = timing.deltaFromStaleMs !== null && timing.deltaFromStaleMs <= 300;
        const passed = reachedStop && within300ms && recovered;
        return {
          id,
          title: def.title,
          status: passed ? 'pass' : 'fail',
          summary: passed
            ? `PROTECTIVE_STOP ${timing.deltaFromStaleMs !== null ? timing.deltaFromStaleMs.toFixed(0) : '—'} ms after first stale sample (≤ 300 ms), recovered to NORMAL`
            : `reachedStop=${reachedStop}, deltaFromStaleMs=${timing.deltaFromStaleMs}, recovered=${recovered}`,
          durationMs: Date.now() - startedWall,
          evidenceTMs: timing.stopTMs ?? startTMs,
          metrics: {
            stale_to_stop_ms:
              timing.deltaFromStaleMs !== null ? Number(timing.deltaFromStaleMs.toFixed(1)) : -1,
            recovered: recovered ? 1 : 0,
          },
        };
      }

      case 'link_lost': {
        onStatus?.('Link lost: injecting ai_freeze');
        const freezeBit = getFaultBit(faultNames, 'ai_freeze');
        adapter.sendCommand({ cmd: 'fault', name: 'ai_freeze', enable: true });

        let freezeActiveStateIdx = stateStartIdx;
        let freezeActiveEvCount = evStartIdx;
        const sawFreezeFlag = await pollUntil(adapter, signal, 1500, (s) => {
          const idx = s.states.findIndex((st, i) => i >= stateStartIdx && (st.faults & freezeBit) !== 0);
          if (idx >= 0) {
            freezeActiveStateIdx = idx;
            // Allow any single command already in flight at the exact freeze instant to settle.
            freezeActiveEvCount = s.events.length;
            return true;
          }
          return false;
        });

        await adapter.sleep(150, signal);
        const evMarkAfterInFlight = adapter.getSnapshot().events.length;

        const stopped = await pollUntil(adapter, signal, 3500, (s) => {
          const st = s.latestState;
          return Boolean(st && st.robot.lease_left_ms === 0 && st.robot.speed_mps < 0.05);
        });

        const endSnap = adapter.getSnapshot();
        const newDecisions = decisionsSince(endSnap.events, evMarkAfterInFlight).length;
        const sawLeaseZero = endSnap.states.slice(freezeActiveStateIdx).some((st) => st.robot.lease_left_ms === 0);
        const passed = sawFreezeFlag && sawLeaseZero && stopped && newDecisions === 0;

        return {
          id,
          title: def.title,
          status: passed ? 'pass' : 'fail',
          summary: passed
            ? `Lease drained to 0 and robot stopped with 0 new decisions`
            : `sawFreeze=${sawFreezeFlag}, leaseZero=${sawLeaseZero}, stopped=${stopped}, newDecisions=${newDecisions} (evMark=${freezeActiveEvCount})`,
          durationMs: Date.now() - startedWall,
          evidenceTMs: endSnap.latestState?.t_ms ?? startTMs,
          metrics: {
            new_decisions_during_freeze: newDecisions,
            final_lease_left_ms: endSnap.latestState?.robot.lease_left_ms ?? -1,
            final_speed_mps: Number((endSnap.latestState?.robot.speed_mps ?? -1).toFixed(3)),
          },
        };
      }

      case 'process_massacre': {
        const preAiRestarts = mark.latestState?.ai_restarts ?? 0;
        const preGovRestarts = mark.latestState?.gov_restarts ?? 0;

        onStatus?.('Process massacre: killing AI process (ai_crash)');
        adapter.sendCommand({ cmd: 'fault', name: 'ai_crash', enable: true });
        const gotAiRestart = await pollUntil(
          adapter,
          signal,
          2500,
          (s) => (s.latestState?.ai_restarts ?? 0) > preAiRestarts,
        );

        onStatus?.('Process massacre: killing governor process (governor_kill)');
        const govKillStateMark = adapter.getSnapshot().states.length;
        adapter.sendCommand({ cmd: 'fault', name: 'governor_kill', enable: true });

        const gotGovRestart = await pollUntil(
          adapter,
          signal,
          2500,
          (s) => (s.latestState?.gov_restarts ?? 0) > preGovRestarts,
        );

        const stoppedAtReboot = await pollUntil(
          adapter,
          signal,
          2500,
          (s) => (s.latestState?.robot.speed_mps ?? 1) < 0.05,
        );
        const afterStates = adapter.getSnapshot().states.slice(govKillStateMark);
        const sawFailClosed = afterStates.some((st) => st.gov.mode === 'PROTECTIVE_STOP');
        const sawDeadManOrZero = afterStates.some(
          (st) => st.robot.governor_alive === 0 || st.robot.speed_mps < 0.05,
        );

        const passed = gotAiRestart && gotGovRestart && sawFailClosed && sawDeadManOrZero && stoppedAtReboot;
        return {
          id,
          title: def.title,
          status: passed ? 'pass' : 'fail',
          summary: passed
            ? 'Supervisor restarted AI & governor, dead-man held robot at 0, governor rebooted in PROTECTIVE_STOP'
            : `aiRestart=${gotAiRestart}, govRestart=${gotGovRestart}, failClosed=${sawFailClosed}, deadManOrZero=${sawDeadManOrZero}`,
          durationMs: Date.now() - startedWall,
          evidenceTMs: afterStates.find((st) => st.gov.mode === 'PROTECTIVE_STOP')?.t_ms ?? startTMs,
          metrics: {
            ai_restarts: adapter.getSnapshot().latestState?.ai_restarts ?? 0,
            gov_restarts: adapter.getSnapshot().latestState?.gov_restarts ?? 0,
            saw_fail_closed_boot: sawFailClosed ? 1 : 0,
          },
        };
      }

      case 'cpu_storm': {
        onStatus?.('CPU storm: sampling baseline latency then injecting cpu_hog');
        const preDecisions = mark.events
          .filter((e): e is DecisionEvent => e.ev === 'decision')
          .slice(-40);
        const preStats = computeLatencyStats(preDecisions);
        const preP99 = preStats?.p99 ?? 0;

        adapter.sendCommand({ cmd: 'fault', name: 'cpu_hog', enable: true });
        const sawHog = await pollUntil(
          adapter,
          signal,
          2000,
          (s) => s.latestState?.hog_active === 1,
        );
        await adapter.sleep(2200, signal);

        const after = adapter.getSnapshot();
        const duringDecisions = decisionsSince(after.events, evStartIdx);
        const duringStats = computeLatencyStats(duringDecisions);
        const duringP99 = duringStats?.p99 ?? preP99;
        const isQnx = after.hello?.platform.sysname === 'QNX';

        let status: StoredChaosScenarioResult['status'] = 'not_meaningful';
        if (isQnx) {
          const latencyBounded = preP99 > 0 ? duringP99 <= preP99 * 3 : true;
          status = sawHog && latencyBounded ? 'pass' : 'fail';
        }

        return {
          id,
          title: def.title,
          status,
          summary: isQnx
            ? `hog_active=${sawHog ? 1 : 0}, pre p99=${preP99.toFixed(2)} µs, hog p99=${duringP99.toFixed(2)} µs (${duringDecisions.length} decisions during hog)`
            : `NOT MEANINGFUL ON HOST SIM (${after.hello?.platform.sysname ?? 'unknown'}): hog_active=${sawHog ? 1 : 0}, pre p99=${preP99.toFixed(2)} µs, during p99=${duringP99.toFixed(2)} µs`,
          durationMs: Date.now() - startedWall,
          evidenceTMs: after.states.slice(stateStartIdx).find((st) => st.hog_active === 1)?.t_ms ?? startTMs,
          metrics: {
            pre_p99_us: Number(preP99.toFixed(2)),
            during_p99_us: Number(duringP99.toFixed(2)),
            hog_active_seen: sawHog ? 1 : 0,
            decisions_during_hog: duringDecisions.length,
          },
        };
      }
    }
  } finally {
    // Always clean up faults and pedestrian even when aborted.
    adapter.sendCommand({ cmd: 'clear_faults' });
    adapter.sendCommand({ cmd: 'pedestrian', active: false });
  }
}

export async function runAllChaosScenarios(
  adapter: ScenarioAdapter,
  signal: AbortSignal,
  onProgress?: (idx: number, total: number, text: string) => void,
): Promise<StoredChaosReport> {
  const results: StoredChaosScenarioResult[] = [];
  for (let i = 0; i < SCENARIO_DEFINITIONS.length; i++) {
    const def = SCENARIO_DEFINITIONS[i]!;
    if (signal.aborted) {
      results.push({
        id: def.id,
        title: def.title,
        status: 'aborted',
        summary: 'Aborted before run',
        durationMs: 0,
        evidenceTMs: null,
        metrics: {},
      });
      continue;
    }
    onProgress?.(i + 1, SCENARIO_DEFINITIONS.length, `Running ${def.title}...`);
    try {
      const res = await runChaosScenario(def.id, adapter, signal, (msg) =>
        onProgress?.(i + 1, SCENARIO_DEFINITIONS.length, msg),
      );
      results.push(res);
    } catch (err) {
      results.push({
        id: def.id,
        title: def.title,
        status: signal.aborted ? 'aborted' : 'fail',
        summary: err instanceof Error ? err.message : String(err),
        durationMs: 0,
        evidenceTMs: null,
        metrics: {},
      });
    }
  }

  const snap = adapter.getSnapshot();
  const s = useTickguardStore.getState();
  return {
    reportId: `chaos-${Date.now()}`,
    sessionId: s.sessionId,
    createdWallMs: Date.now(),
    platformSysname: snap.hello?.platform.sysname ?? 'unknown',
    platformRelease: snap.hello?.platform.release ?? 'unknown',
    results,
  };
}
