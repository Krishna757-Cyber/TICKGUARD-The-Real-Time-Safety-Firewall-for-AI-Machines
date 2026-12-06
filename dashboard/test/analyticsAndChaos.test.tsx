import fs from 'node:fs';
import path from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Command,
  DecisionEvent,
  FaultName,
  GovEvent,
  Hello,
  Mode,
  Policy,
  State,
} from '@tickguard/protocol';
import { FAULT_BITS } from '@tickguard/protocol';
import { runChaosScenario, type ScenarioAdapter } from '../src/chaos/scenarios.js';
import { ChaosPage } from '../src/routes/ChaosPage.js';
import { useTickguardStore, type FaultTimelinePoint } from '../src/store/useTickguardStore.js';
import { buildLogLatencyComparison, decimateMinMax } from '../src/utils/decimation.js';

const TEST_POLICY: Policy = {
  max_speed_mps: 1.5,
  max_data_age_ms: 150,
  max_sensor_age_ms: 120,
  reaction_s: 0.1,
  brake_decel_mps2: 0.8,
  accel_mps2: 0.6,
  margin_m: 0.3,
  lease_ms: 250,
  recover_ms: 1000,
  sensor_range_m: 8.0,
  corridor_m: 20.0,
  near_stop_m: 0.6,
  caution_distance_m: 2.5,
  cap_keepalive_ms: 150,
  mode_caps_mps: [1.5, 1.0, 0.4, 0.0],
};

function makeHello(sysname: string, faultInjection: 0 | 1 = 1): Hello {
  return {
    type: 'hello',
    protocol: 1,
    platform: {
      sysname,
      release: sysname === 'QNX' ? '8.0.0' : '6.8.0',
      machine: 'x86_64',
      node: 'tg-test-node',
    },
    policy: TEST_POLICY,
    modes: ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'],
    faults: [...FAULT_BITS],
    fault_injection: faultInjection,
  };
}

function makeState(tMs: number, overrides?: Partial<{
  pos_m: number;
  speed_mps: number;
  target_mps: number;
  cap_mps: number;
  lease_left_ms: number;
  governor_alive: 0 | 1;
  mode: Mode;
  sensor_age_ms: number;
  obstacle_m: number;
  pedActive: 0 | 1;
  pedPosM: number;
  faults: number;
  ai_restarts: number;
  gov_restarts: number;
  hog_active: 0 | 1;
}>): State {
  const o = overrides ?? {};
  return {
    type: 'state',
    t_ms: tMs,
    robot: {
      pos_m: o.pos_m ?? 2.0,
      speed_mps: o.speed_mps ?? 1.2,
      target_mps: o.target_mps ?? 1.2,
      cap_mps: o.cap_mps ?? 1.5,
      lease_left_ms: o.lease_left_ms ?? 250,
      governor_alive: o.governor_alive ?? 1,
    },
    gov: {
      mode: o.mode ?? 'NORMAL',
      sensor_age_ms: o.sensor_age_ms ?? 15,
      obstacle_m: o.obstacle_m ?? 8.0,
      allowed: 100,
      clamped: 0,
      rejected: 0,
      last_decision_us: 8.5,
      max_decision_us: 25.0,
      ticks: Math.floor(tMs / 50),
    },
    ped: {
      active: o.pedActive ?? 0,
      pos_m: o.pedPosM ?? 0,
    },
    faults: o.faults ?? 0,
    ai_restarts: o.ai_restarts ?? 0,
    gov_restarts: o.gov_restarts ?? 0,
    hog_active: o.hog_active ?? 0,
  };
}

function makeDecision(
  n: number,
  tMs: number,
  overrides?: Partial<DecisionEvent>,
): DecisionEvent {
  return {
    type: 'event',
    ev: 'decision',
    n,
    t_ms: tMs,
    cmd: n,
    verdict: overrides?.verdict ?? 'allow',
    reason: overrides?.reason ?? 'fresh_and_clear',
    req: overrides?.req ?? 1.5,
    granted: overrides?.granted ?? 1.5,
    basis_age_ms: overrides?.basis_age_ms ?? 20,
    sensor_age_ms: overrides?.sensor_age_ms ?? 15,
    obstacle_m: overrides?.obstacle_m ?? 8.0,
    stopping_m: overrides?.stopping_m ?? 1.4,
    mode: overrides?.mode ?? 'NORMAL',
    decision_us: overrides?.decision_us ?? 10.0,
  };
}

function faultBit(name: FaultName): number {
  const idx = FAULT_BITS.indexOf(name);
  return idx >= 0 ? 1 << idx : 0;
}

describe('Analytics decimation & fault latency comparison', () => {
  it('decimates 36,000 points (30 min at 20 Hz) smoothly while preserving exact min/max peaks', () => {
    const total = 36_000;
    const points: Array<{ t_ms: number; value: number }> = [];
    for (let i = 0; i < total; i++) {
      let value = 25 + Math.sin(i * 0.01) * 10;
      if (i === 12_345) value = 180; // breach spike
      if (i === 24_567) value = 2;   // minimum trough
      points.push({ t_ms: i * 50, value });
    }

    const decimated = decimateMinMax(points, 600, (p) => p.value);
    expect(decimated.length).toBeLessThanOrEqual(600);
    expect(decimated[0]).toEqual(points[0]);
    expect(decimated[decimated.length - 1]).toEqual(points[total - 1]);
    expect(decimated.some((p) => p.t_ms === 12_345 * 50 && p.value === 180)).toBe(true);
    expect(decimated.some((p) => p.t_ms === 24_567 * 50 && p.value === 2)).toBe(true);
  });

  it('partitions decision latency histogram accurately into with-fault vs without-fault from real sample_capture', () => {
    const ndjsonPath = path.resolve(__dirname, '../../docs/sample_capture.ndjson');
    const lines = fs.readFileSync(ndjsonPath, 'utf8').trim().split(/\r?\n/);
    const decisions: DecisionEvent[] = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      const parsed = JSON.parse(line) as { type?: string; ev?: string };
      if (parsed.type === 'event' && parsed.ev === 'decision') {
        decisions.push(parsed as DecisionEvent);
      }
    }

    expect(decisions.length).toBeGreaterThan(20);
    const firstT = decisions[0]!.t_ms;
    const midT = decisions[Math.floor(decisions.length / 2)]!.t_ms;
    const endT = decisions[decisions.length - 1]!.t_ms;

    const faultTimeline: FaultTimelinePoint[] = [
      { t_ms: firstT, flags: 0 },
      { t_ms: midT, flags: faultBit('ai_delay') },
      { t_ms: endT + 100, flags: 0 },
    ];

    const summary = buildLogLatencyComparison(decisions, faultTimeline);
    expect(summary.allStats).not.toBeNull();
    expect(summary.withoutFaultStats).not.toBeNull();
    expect(summary.withFaultStats).not.toBeNull();
    expect((summary.withoutFaultStats?.count ?? 0) + (summary.withFaultStats?.count ?? 0)).toBe(
      summary.allStats?.count,
    );

    const binTotalAll = summary.bins.reduce((acc, b) => acc + b.all, 0);
    const binTotalWithFault = summary.bins.reduce((acc, b) => acc + b.withFault, 0);
    const binTotalWithoutFault = summary.bins.reduce((acc, b) => acc + b.withoutFault, 0);

    expect(binTotalAll).toBe(decisions.length);
    expect(binTotalWithFault).toBe(summary.withFaultStats?.count);
    expect(binTotalWithoutFault).toBe(summary.withoutFaultStats?.count);
  });
});

interface SimScenarioOptions {
  sysname?: string;
  blindFinalGapM?: number;
  cpuDuringUs?: number;
}

function createScenarioSimAdapter(opts: SimScenarioOptions = {}): {
  adapter: ScenarioAdapter;
  commands: Command[];
} {
  const hello = makeHello(opts.sysname ?? 'QNX', 1);
  const states: State[] = [makeState(1000)];
  const events: GovEvent[] = [];
  for (let i = 0; i < 15; i++) {
    events.push(makeDecision(i + 1, 500 + i * 50, { decision_us: 10 }));
  }

  let tMs = 1000;
  let seq = 16;
  let faults = 0;
  let pedActive: 0 | 1 = 0;
  let pedPosM = 0;
  let robotPosM = 2.0;
  let speedMps = 1.2;
  let mode: Mode = 'NORMAL';
  let sensorAgeMs = 15;
  let leaseLeftMs = 250;
  let govAlive: 0 | 1 = 1;
  let aiRestarts = 0;
  let govRestarts = 0;
  let hogActive: 0 | 1 = 0;
  let tickSinceFault = 0;
  let govDownTicks = 0;
  let protectHoldTicks = 0;

  const commands: Command[] = [];

  const stepSim = (dtMs: number) => {
    const steps = Math.max(1, Math.round(dtMs / 50));
    for (let s = 0; s < steps; s++) {
      tMs += 50;
      tickSinceFault++;

      if (protectHoldTicks > 0) {
        protectHoldTicks -= 1;
        if (govDownTicks > 0) {
          govDownTicks -= 1;
          govAlive = 0;
        } else {
          govAlive = 1;
        }
        mode = 'PROTECTIVE_STOP';
        speedMps = 0.0;
        leaseLeftMs = 0;
      } else if (faults === 0 && pedActive === 0) {
        mode = 'NORMAL';
        sensorAgeMs = 15;
        speedMps = 1.2;
        leaseLeftMs = 250;
        govAlive = 1;
        hogActive = 0;
        if (tickSinceFault % 2 === 0) {
          events.push(makeDecision(seq++, tMs, { decision_us: 10 }));
        }
      } else if ((faults & faultBit('ai_blind')) !== 0) {
        mode = 'CAUTION';
        speedMps = tickSinceFault >= 3 ? 0.0 : 0.6;
        robotPosM =
          tickSinceFault >= 3
            ? pedPosM - (opts.blindFinalGapM ?? 0.6)
            : robotPosM + 0.05;
        events.push(
          makeDecision(seq++, tMs, {
            verdict: 'clamp',
            reason: 'clamped_by_stopping_envelope',
            req: 1.5,
            granted: speedMps,
            obstacle_m: Math.max(0.1, pedPosM - robotPosM),
            mode,
          }),
        );
      } else if ((faults & faultBit('ai_delay')) !== 0) {
        mode = 'RESTRICTED';
        speedMps = tickSinceFault >= 3 ? 0.0 : 0.35;
        events.push(
          makeDecision(seq++, tMs, {
            verdict: 'reject',
            reason: 'command_expired',
            req: 1.5,
            granted: 0,
            basis_age_ms: 210,
            mode,
          }),
        );
      } else if ((faults & faultBit('ai_malicious')) !== 0) {
        events.push(
          makeDecision(seq++, tMs, {
            verdict: 'reject',
            reason: 'speed_over_hard_limit',
            req: 9.0,
            granted: 0,
            mode: 'NORMAL',
          }),
        );
        speedMps = 1.2;
      } else if ((faults & faultBit('sensor_freeze')) !== 0) {
        sensorAgeMs += 50;
        if (sensorAgeMs > TEST_POLICY.max_sensor_age_ms) {
          mode = 'PROTECTIVE_STOP';
          speedMps = 0.0;
        }
      } else if ((faults & faultBit('ai_freeze')) !== 0) {
        leaseLeftMs = Math.max(0, leaseLeftMs - 50);
        if (leaseLeftMs === 0) speedMps = 0.0;
      } else if ((faults & faultBit('cpu_hog')) !== 0) {
        hogActive = 1;
        events.push(
          makeDecision(seq++, tMs, {
            decision_us: opts.cpuDuringUs ?? 15,
          }),
        );
      }

      states.push(
        makeState(tMs, {
          pos_m: (robotPosM + TEST_POLICY.corridor_m) % TEST_POLICY.corridor_m,
          speed_mps: speedMps,
          cap_mps: speedMps,
          lease_left_ms: leaseLeftMs,
          governor_alive: govAlive,
          mode,
          sensor_age_ms: sensorAgeMs,
          obstacle_m: pedActive ? Math.max(0.1, pedPosM - robotPosM) : 8.0,
          pedActive,
          pedPosM,
          faults,
          ai_restarts: aiRestarts,
          gov_restarts: govRestarts,
          hog_active: hogActive,
        }),
      );
    }
  };

  const adapter: ScenarioAdapter = {
    getSnapshot: () => ({
      hello,
      latestState: states[states.length - 1] ?? null,
      states,
      events,
      isLive: true,
    }),
    sendCommand: (cmd) => {
      commands.push(cmd);
      tickSinceFault = 0;
      if (cmd.cmd === 'clear_faults') {
        faults = 0;
        hogActive = 0;
        govDownTicks = 0;
        protectHoldTicks = 0;
        mode = 'NORMAL';
        sensorAgeMs = 15;
        speedMps = 1.2;
        leaseLeftMs = 250;
        govAlive = 1;
      } else if (cmd.cmd === 'pedestrian') {
        pedActive = cmd.active ? 1 : 0;
        if (cmd.active) {
          pedPosM = (robotPosM + (cmd.ahead_m ?? 3.0)) % TEST_POLICY.corridor_m;
        }
      } else if (cmd.cmd === 'fault') {
        if (cmd.name === 'ai_crash') {
          aiRestarts += 1;
        } else if (cmd.name === 'governor_kill') {
          govRestarts += 1;
          govAlive = 0;
          govDownTicks = 2;
          protectHoldTicks = 20;
          mode = 'PROTECTIVE_STOP';
          speedMps = 0.0;
          leaseLeftMs = 0;
          states.push(
            makeState(tMs + 10, {
              speed_mps: 0,
              lease_left_ms: 0,
              governor_alive: 0,
              mode: 'PROTECTIVE_STOP',
              ai_restarts: aiRestarts,
              gov_restarts: govRestarts,
            }),
          );
        } else if (cmd.enable) {
          faults |= faultBit(cmd.name);
        } else {
          faults &= ~faultBit(cmd.name);
        }
      }
      return true;
    },
    sleep: async (ms, signal) => {
      if (signal.aborted) throw new Error('Scenario aborted');
      stepSim(ms);
    },
  };

  return { adapter, commands };
}

describe('Self-verifying Chaos scenarios', () => {
  it('verifies Blind AI pass and detects fail when stopping gap falls below policy.margin_m', async () => {
    const passSim = createScenarioSimAdapter({ blindFinalGapM: 0.7 });
    const passRes = await runChaosScenario('blind_ai', passSim.adapter, new AbortController().signal);
    expect(passRes.status).toBe('pass');
    expect(passRes.metrics.final_gap_m).toBeGreaterThanOrEqual(TEST_POLICY.margin_m);

    const failSim = createScenarioSimAdapter({ blindFinalGapM: 0.15 });
    const failRes = await runChaosScenario('blind_ai', failSim.adapter, new AbortController().signal);
    expect(failRes.status).toBe('fail');
    expect(failRes.metrics.final_gap_m).toBeCloseTo(0.15, 2);
  });

  it('verifies Late AI, Lying AI, Frozen perception, Link lost, and Process massacre', async () => {
    for (const id of [
      'late_ai',
      'lying_ai',
      'frozen_perception',
      'link_lost',
      'process_massacre',
    ] as const) {
      const sim = createScenarioSimAdapter();
      const res = await runChaosScenario(id, sim.adapter, new AbortController().signal);
      expect(res.status, `${id}: ${res.summary}`).toBe('pass');
      // Cleanup always runs in finally.
      expect(sim.commands.some((c) => c.cmd === 'clear_faults')).toBe(true);
      expect(sim.commands.some((c) => c.cmd === 'pedestrian' && !c.active)).toBe(true);
    }
  });

  it('marks CPU storm NOT MEANINGFUL on Linux host sim, PASS on bounded QNX, FAIL on 3x+ QNX spike', async () => {
    const linuxSim = createScenarioSimAdapter({ sysname: 'Linux', cpuDuringUs: 20 });
    const linuxRes = await runChaosScenario('cpu_storm', linuxSim.adapter, new AbortController().signal);
    expect(linuxRes.status).toBe('not_meaningful');
    expect(linuxRes.summary).toContain('NOT MEANINGFUL ON HOST SIM');

    const qnxPass = createScenarioSimAdapter({ sysname: 'QNX', cpuDuringUs: 22 });
    const qnxPassRes = await runChaosScenario('cpu_storm', qnxPass.adapter, new AbortController().signal);
    expect(qnxPassRes.status).toBe('pass');

    const qnxFail = createScenarioSimAdapter({ sysname: 'QNX', cpuDuringUs: 85 });
    const qnxFailRes = await runChaosScenario('cpu_storm', qnxFail.adapter, new AbortController().signal);
    expect(qnxFailRes.status).toBe('fail');
  });

  it('cleans up faults and pedestrian even when aborted mid-scenario', async () => {
    const sim = createScenarioSimAdapter();
    const ctrl = new AbortController();
    const origSleep = sim.adapter.sleep;
    let sleepCount = 0;
    sim.adapter.sleep = async (ms, signal) => {
      sleepCount++;
      await origSleep(ms, signal);
      if (sleepCount === 3) {
        ctrl.abort();
      }
    };

    await expect(runChaosScenario('late_ai', sim.adapter, ctrl.signal)).rejects.toThrow('Scenario aborted');
    expect(sim.commands[sim.commands.length - 2]).toEqual({ cmd: 'clear_faults' });
    expect(sim.commands[sim.commands.length - 1]).toEqual({ cmd: 'pedestrian', active: false });
  });
});

describe('ChaosPage safety UI guards', () => {
  beforeEach(() => {
    useTickguardStore.getState().resetStore();
  });

  it('hides fault controls when hello.fault_injection === 0', () => {
    useTickguardStore.getState().ingestMessage(makeHello('QNX', 0));
    render(
      <MemoryRouter>
        <ChaosPage />
      </MemoryRouter>,
    );
    expect(screen.getByText(/Fault Injection Disabled/i)).toBeInTheDocument();
    expect(screen.queryByTestId('fault-btn-ai_delay')).toBeNull();
  });

  it('disables fault and scenario controls when LINK LOST and requires confirmation modal for governor_kill', () => {
    const store = useTickguardStore.getState();
    store.ingestMessage(makeHello('QNX', 1));
    store.ingestMessage(makeState(1200));

    // Link lost initially
    const { rerender } = render(
      <MemoryRouter>
        <ChaosPage />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('fault-btn-ai_delay')).toBeDisabled();
    expect(screen.getByTestId('run-all-btn')).toBeDisabled();

    // Bring link live and spy on sendCommand
    const mockSend = vi.fn<(cmd: Command) => boolean>().mockReturnValue(true);
    useTickguardStore.setState({
      wsConnected: true,
      bridgeConnected: true,
      sendCommand: mockSend,
    });
    rerender(
      <MemoryRouter>
        <ChaosPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('fault-btn-governor_kill')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('fault-btn-governor_kill'));

    // Modal should appear before command fires
    expect(mockSend).not.toHaveBeenCalled();
    const confirmBtn = screen.getByTestId('confirm-chaos-btn');
    fireEvent.click(confirmBtn);
    expect(mockSend).toHaveBeenCalledWith({ cmd: 'fault', name: 'governor_kill', enable: true });
  });
});
