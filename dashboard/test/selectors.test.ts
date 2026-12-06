import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ServerMsg, State } from '@tickguard/protocol';
import { StateRingBuffer } from '../src/store/ringBuffers.js';
import {
  computeDecisionRates,
  computeLatencyStats,
  computeVerdictCounts,
  formatUptimeMs,
  popcount32,
} from '../src/store/selectors.js';
import { useTickguardStore } from '../src/store/useTickguardStore.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');

function loadSampleCapture(): ServerMsg[] {
  const raw = fs.readFileSync(path.join(REPO_ROOT, 'docs/sample_capture.ndjson'), 'utf8');
  return raw
    .split('\n')
    .filter((l) => l.length > 0)
    .map((l) => JSON.parse(l) as ServerMsg);
}

describe('store selectors against docs/sample_capture.ndjson', () => {
  beforeEach(() => {
    useTickguardStore.getState().resetStore();
  });

  it('computes exact verdict counts and decision latency percentiles from sample_capture.ndjson', () => {
    const msgs = loadSampleCapture();
    const store = useTickguardStore.getState();

    for (const msg of msgs) {
      if (msg.type === 'log' || msg.type === 'log_end') continue;
      store.ingestMessage(msg, 1_700_000_000_000);
    }

    const updated = useTickguardStore.getState();
    expect(updated.hello?.platform.sysname).toBe('Linux');
    expect(updated.stateRing.length).toBe(243);
    expect(updated.eventRing.length).toBe(613);

    const verdicts = computeVerdictCounts(updated.eventRing);
    expect(verdicts).toEqual({
      allow: 283,
      clamp: 154,
      reject: 151,
      total: 588,
      modeChanges: 25,
    });

    const stats = computeLatencyStats(updated.eventRing);
    expect(stats).not.toBeNull();
    expect(stats!.count).toBe(588);
    expect(stats!.min).toBeCloseTo(0.07, 4);
    expect(stats!.p50).toBeCloseTo(0.28, 4);
    expect(stats!.max).toBeCloseTo(1.1, 4);
    expect(stats!.p95).toBeGreaterThanOrEqual(stats!.p50);
    expect(stats!.p99).toBeGreaterThanOrEqual(stats!.p95);
    expect(stats!.max).toBeGreaterThanOrEqual(stats!.p99);

    const rates = computeDecisionRates(updated.eventRing, 10_000);
    expect(rates).not.toBeNull();
    expect(rates!.decisionsPerSec).toBeGreaterThan(5);
    expect(rates!.decisionsPerSec).toBeLessThan(15);
    expect(rates!.allowPct + rates!.clampPct + rates!.rejectPct).toBeCloseTo(100, 5);
  });

  it('wraps StateRingBuffer cleanly past capacity', () => {
    const ring = new StateRingBuffer(4);
    for (let i = 1; i <= 6; i++) {
      const st: State = {
        type: 'state',
        t_ms: i * 100,
        robot: { pos_m: i, speed_mps: 1, target_mps: 1, cap_mps: 1.5, lease_left_ms: 200, governor_alive: 1 },
        gov: {
          mode: 'NORMAL',
          sensor_age_ms: 10,
          obstacle_m: 8,
          allowed: i,
          clamped: 0,
          rejected: 0,
          last_decision_us: 1,
          max_decision_us: 2,
          ticks: i,
        },
        ped: { active: 0, pos_m: 0 },
        faults: 0,
        ai_restarts: 0,
        gov_restarts: 0,
        hog_active: 0,
      };
      ring.push(st);
    }

    expect(ring.length).toBe(4);
    expect(ring.totalAdded).toBe(6);
    expect(ring.getAllStates().map((s) => s.t_ms)).toEqual([300, 400, 500, 600]);
  });

  it('formats uptime and popcount accurately', () => {
    expect(formatUptimeMs(null)).toBe('—');
    expect(formatUptimeMs(858_085)).toBe('00:14:18.0');
    expect(popcount32(0)).toBe(0);
    expect(popcount32(0b101010)).toBe(3);
    expect(popcount32(0xff)).toBe(8);
  });
});
