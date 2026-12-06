import { beforeEach, describe, expect, it } from 'vitest';
import type { DecisionEvent, State } from '@tickguard/protocol';
import { loadStoredSession, resetPersistenceDbForTests } from '../src/store/persistence.js';
import { useTickguardStore } from '../src/store/useTickguardStore.js';

function makeState(tMs: number, speedMps = 1.0): State {
  return {
    type: 'state',
    t_ms: tMs,
    robot: { pos_m: 1, speed_mps: speedMps, target_mps: 1.2, cap_mps: 1.5, lease_left_ms: 200, governor_alive: 1 },
    gov: {
      mode: 'NORMAL',
      sensor_age_ms: 10,
      obstacle_m: 8,
      allowed: 1,
      clamped: 0,
      rejected: 0,
      last_decision_us: 1.5,
      max_decision_us: 2.0,
      ticks: 10,
    },
    ped: { active: 0, pos_m: 0 },
    faults: 0,
    ai_restarts: 0,
    gov_restarts: 0,
    hog_active: 0,
  };
}

function makeDecision(n: number, tMs: number): DecisionEvent {
  return {
    type: 'event',
    ev: 'decision',
    n,
    t_ms: tMs,
    cmd: n,
    verdict: 'allow',
    reason: 'fresh_and_clear',
    req: 1.2,
    granted: 1.2,
    basis_age_ms: 10,
    sensor_age_ms: 10,
    obstacle_m: 8,
    stopping_m: 1.32,
    mode: 'NORMAL',
    decision_us: 2.1,
  };
}

describe('Tickguard Zustand store & IndexedDB persistence', () => {
  beforeEach(() => {
    resetPersistenceDbForTests();
    useTickguardStore.getState().resetStore();
  });

  it('freezes display snapshot while continuing to record incoming telemetry', () => {
    const store = useTickguardStore.getState();
    store.ingestMessage(makeState(1000, 0.5));
    store.ingestMessage(makeDecision(1, 1005));

    store.toggleFreeze();
    expect(useTickguardStore.getState().viewFrozen).toBe(true);
    expect(useTickguardStore.getState().frozenSnapshot?.latestState?.robot.speed_mps).toBe(0.5);

    // New updates arrive while view is frozen
    store.ingestMessage(makeState(1100, 1.4));
    store.ingestMessage(makeDecision(2, 1105));

    const mid = useTickguardStore.getState();
    expect(mid.stateRing.length).toBe(2);
    expect(mid.eventRing.length).toBe(2);
    expect(mid.frozenSnapshot?.latestState?.robot.speed_mps).toBe(0.5);

    // Resuming reveals the latest recorded values
    store.toggleFreeze();
    const after = useTickguardStore.getState();
    expect(after.viewFrozen).toBe(false);
    expect(after.latestState?.robot.speed_mps).toBe(1.4);
  });

  it('tracks lost event sequence gaps and persists chunks to IndexedDB', async () => {
    const store = useTickguardStore.getState();
    store.ingestMessage(makeState(1000));
    store.ingestMessage(makeDecision(1, 1010));
    store.ingestMessage(makeDecision(4, 1040)); // skipped 2, 3 -> +2 lost
    store.ingestMessage({ type: 'lost' }); // +1 lost

    expect(useTickguardStore.getState().lostCount).toBe(3);

    const sessionId = useTickguardStore.getState().sessionId;
    await store.flushSessionChunk();

    // Add second chunk
    store.ingestMessage(makeState(1100));
    await store.flushSessionChunk();

    const loaded = await loadStoredSession(sessionId);
    expect(loaded).not.toBeNull();
    expect(loaded!.states).toHaveLength(2);
    expect(loaded!.events).toHaveLength(2);
  });
});
