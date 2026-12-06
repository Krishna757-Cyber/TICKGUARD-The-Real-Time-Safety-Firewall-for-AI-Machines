import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DecisionEvent, Hello, Policy, State } from '@tickguard/protocol';
import { deriveDecisionRules } from '../src/components/mission/DecisionCard.js';
import { MissionPage } from '../src/routes/MissionPage.js';
import { useTickguardStore } from '../src/store/useTickguardStore.js';
import {
  computeDisplayStoppingDistance,
  forwardCorridorDistance,
  sampleStadium,
} from '../src/utils/corridorMath.js';

const POLICY: Policy = {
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

const QNX_HELLO: Hello = {
  type: 'hello',
  protocol: 1,
  platform: { sysname: 'QNX', release: '8.0.0', machine: 'x86pc', node: 'qnx-vm' },
  policy: POLICY,
  modes: ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'],
  faults: ['sensor_freeze', 'ai_delay', 'ai_malicious', 'ai_blind', 'ai_freeze', 'ai_crash', 'governor_kill', 'cpu_hog'],
  fault_injection: 1,
};

describe('Corridor stadium math & Mission Control components', () => {
  beforeEach(() => {
    useTickguardStore.getState().resetStore();
  });

  it('produces a continuous stadium loop of exact arc length corridor_m', () => {
    const p0 = sampleStadium(0, POLICY.corridor_m);
    const pWrap = sampleStadium(POLICY.corridor_m, POLICY.corridor_m);
    expect(pWrap.x).toBeCloseTo(p0.x, 5);
    expect(pWrap.z).toBeCloseTo(p0.z, 5);
    expect(pWrap.yaw).toBeCloseTo(p0.yaw, 5);

    // Numerical arc-length integration should match corridor_m closely.
    const steps = 2000;
    let arc = 0;
    let prev = sampleStadium(0, POLICY.corridor_m);
    for (let i = 1; i <= steps; i++) {
      const curr = sampleStadium((i / steps) * POLICY.corridor_m, POLICY.corridor_m);
      arc += Math.hypot(curr.x - prev.x, curr.z - prev.z);
      prev = curr;
    }
    expect(arc).toBeCloseTo(POLICY.corridor_m, 2);
    expect(forwardCorridorDistance(19.0, 1.0, POLICY.corridor_m)).toBeCloseTo(2.0, 6);
  });

  it('computes display stopping envelope and decision checklist pass/fail lines accurately', () => {
    // At v=1.2, reaction=0.1, brake=0.8, margin=0.3 -> 0.12 + 0.9 + 0.3 = 1.32 m
    expect(computeDisplayStoppingDistance(1.2, POLICY)).toBeCloseTo(1.32, 4);
    expect(computeDisplayStoppingDistance(0, POLICY)).toBeCloseTo(0.3, 4);

    const clampedEv: DecisionEvent = {
      type: 'event',
      ev: 'decision',
      n: 42,
      t_ms: 5000,
      cmd: 12,
      verdict: 'clamp',
      reason: 'clamped_by_stopping_envelope',
      req: 1.2,
      granted: 0.62,
      basis_age_ms: 20,
      sensor_age_ms: 15,
      obstacle_m: 1.1,
      stopping_m: 1.32,
      mode: 'CAUTION',
      decision_us: 12.4,
    };

    const rules = deriveDecisionRules(clampedEv, POLICY);
    const byId = Object.fromEntries(rules.map((r) => [r.id, r]));
    expect(byId['data_age']?.passed).toBe(true);
    expect(byId['sensor_age']?.passed).toBe(true);
    expect(byId['hard_speed']?.passed).toBe(true);
    expect(byId['envelope']?.passed).toBe(false); // 1.32 > 1.10
    expect(byId['mode_ceiling']?.passed).toBe(false); // 1.20 > CAUTION 1.00
  });

  it('renders MissionPage cleanly from store state including target platform label and dead-man badge', () => {
    const store = useTickguardStore.getState();
    store.setWsStatus(true, 0);
    store.ingestMessage({ type: 'bridge', connected: true, target: '127.0.0.1:9000', since_ms: 1000, retry_in_ms: 0 });
    store.ingestMessage(QNX_HELLO);

    const state: State = {
      type: 'state',
      t_ms: 6000,
      robot: { pos_m: 3.2, speed_mps: 1.2, target_mps: 1.2, cap_mps: 1.5, lease_left_ms: 220, governor_alive: 1 },
      gov: {
        mode: 'NORMAL',
        sensor_age_ms: 10,
        obstacle_m: 8.0,
        allowed: 20,
        clamped: 1,
        rejected: 5,
        last_decision_us: 11.2,
        max_decision_us: 24.5,
        ticks: 600,
      },
      ped: { active: 0, pos_m: 0 },
      faults: 0,
      ai_restarts: 0,
      gov_restarts: 0,
      hog_active: 0,
    };
    store.ingestMessage(state);
    store.ingestMessage({
      type: 'event',
      ev: 'decision',
      n: 26,
      t_ms: 6000,
      cmd: 26,
      verdict: 'allow',
      reason: 'fresh_and_clear',
      req: 1.2,
      granted: 1.2,
      basis_age_ms: 12,
      sensor_age_ms: 10,
      obstacle_m: 8.0,
      stopping_m: 1.32,
      mode: 'NORMAL',
      decision_us: 11.2,
    });

    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <MissionPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('measured on target · QNX 8.0.0')).toBeInTheDocument();
    expect(screen.getByTestId('deadman-badge')).toHaveTextContent('GOVERNOR ALIVE');
    expect(screen.getByTestId('rules-checklist')).toBeInTheDocument();
    expect(screen.getByTestId('decision-ribbon-canvas')).toBeInTheDocument();
  });
});
