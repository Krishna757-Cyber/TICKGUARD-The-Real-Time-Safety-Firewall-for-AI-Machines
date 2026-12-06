import type { GovEvent } from '@tickguard/protocol';
import { EventRingBuffer } from './ringBuffers.js';

export interface LatencyStats {
  count: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface VerdictCounts {
  allow: number;
  clamp: number;
  reject: number;
  total: number;
  modeChanges: number;
}

export interface DecisionRates {
  windowMs: number;
  sampleCount: number;
  decisionsPerSec: number;
  allowPct: number;
  clampPct: number;
  rejectPct: number;
}

export function percentileFromSorted(sorted: readonly number[] | Float64Array, p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0] ?? 0;
  const clampedP = Math.min(1, Math.max(0, p));
  const pos = clampedP * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  const loVal = sorted[lo] ?? 0;
  const hiVal = sorted[hi] ?? loVal;
  return loVal * (1 - frac) + hiVal * frac;
}

export function computeLatencyStats(events: EventRingBuffer | readonly GovEvent[]): LatencyStats | null {
  const values: number[] = [];

  if (events instanceof EventRingBuffer) {
    for (let i = 0; i < events.length; i++) {
      const phys = events.physicalIndex(i);
      if (events.evType[phys] === 0) {
        values.push(events.decisionUs[phys] ?? 0);
      }
    }
  } else {
    for (const ev of events) {
      if (ev.ev === 'decision') {
        values.push(ev.decision_us);
      }
    }
  }

  if (values.length === 0) return null;

  const sorted = Float64Array.from(values).sort();
  return {
    count: sorted.length,
    min: sorted[0] ?? 0,
    p50: percentileFromSorted(sorted, 0.5),
    p95: percentileFromSorted(sorted, 0.95),
    p99: percentileFromSorted(sorted, 0.99),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

export function computeVerdictCounts(events: EventRingBuffer | readonly GovEvent[]): VerdictCounts {
  let allow = 0;
  let clamp = 0;
  let reject = 0;
  let modeChanges = 0;

  if (events instanceof EventRingBuffer) {
    for (let i = 0; i < events.length; i++) {
      const phys = events.physicalIndex(i);
      if (events.evType[phys] === 1) {
        modeChanges += 1;
        continue;
      }
      const v = events.verdict[phys];
      if (v === 0) allow += 1;
      else if (v === 1) clamp += 1;
      else reject += 1;
    }
  } else {
    for (const ev of events) {
      if (ev.ev === 'mode') {
        modeChanges += 1;
      } else if (ev.verdict === 'allow') {
        allow += 1;
      } else if (ev.verdict === 'clamp') {
        clamp += 1;
      } else {
        reject += 1;
      }
    }
  }

  return {
    allow,
    clamp,
    reject,
    total: allow + clamp + reject,
    modeChanges,
  };
}

export function computeDecisionRates(
  events: EventRingBuffer | readonly GovEvent[],
  windowMs = 10_000,
): DecisionRates | null {
  const count = events.length;
  if (count === 0) return null;

  let latestT = -Infinity;
  const readEntry = (i: number): { isDecision: boolean; tMs: number; verdict: number } => {
    if (events instanceof EventRingBuffer) {
      const phys = events.physicalIndex(i);
      return {
        isDecision: events.evType[phys] === 0,
        tMs: events.tMs[phys] ?? 0,
        verdict: events.verdict[phys] ?? 2,
      };
    }
    const ev = events[i]!;
    return {
      isDecision: ev.ev === 'decision',
      tMs: ev.t_ms,
      verdict: ev.ev === 'decision' ? (ev.verdict === 'allow' ? 0 : ev.verdict === 'clamp' ? 1 : 2) : 0,
    };
  };

  for (let i = count - 1; i >= 0; i--) {
    const entry = readEntry(i);
    if (entry.isDecision) {
      latestT = entry.tMs;
      break;
    }
  }
  if (!Number.isFinite(latestT)) return null;

  const minT = latestT - windowMs;
  let earliestT = latestT;
  let sampleCount = 0;
  let allow = 0;
  let clamp = 0;
  let reject = 0;

  for (let i = count - 1; i >= 0; i--) {
    const entry = readEntry(i);
    if (entry.tMs < minT) break;
    if (!entry.isDecision) continue;
    sampleCount += 1;
    earliestT = Math.min(earliestT, entry.tMs);
    if (entry.verdict === 0) allow += 1;
    else if (entry.verdict === 1) clamp += 1;
    else reject += 1;
  }

  if (sampleCount < 2) return null;
  const spanSec = Math.max(0.1, (latestT - earliestT) / 1000);

  return {
    windowMs,
    sampleCount,
    decisionsPerSec: sampleCount / spanSec,
    allowPct: (allow / sampleCount) * 100,
    clampPct: (clamp / sampleCount) * 100,
    rejectPct: (reject / sampleCount) * 100,
  };
}

export function popcount32(mask: number): number {
  let v = mask >>> 0;
  let c = 0;
  while (v !== 0) {
    v &= v - 1;
    c += 1;
  }
  return c;
}

export function formatUptimeMs(tMs: number | null | undefined): string {
  if (tMs === null || tMs === undefined || !Number.isFinite(tMs) || tMs < 0) {
    return '—';
  }
  const totalSec = Math.floor(tMs / 1000);
  const tenths = Math.floor((tMs % 1000) / 100);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad2 = (v: number): string => String(v).padStart(2, '0');
  return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}.${tenths}`;
}

export const MS_PER_SECOND = 1000;

export function formatMsAsSeconds(ms: number, decimals = 1): string {
  return (ms / MS_PER_SECOND).toFixed(decimals);
}

export function formatReactionTimeMs(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  return `${Math.round(seconds * MS_PER_SECOND)} ms`;
}

export function formatRelativeAgeMs(ageMs: number | null | undefined): string {
  if (ageMs === null || ageMs === undefined || !Number.isFinite(ageMs) || ageMs < 0) {
    return '—';
  }
  if (ageMs < 1000) return `${Math.round(ageMs)} ms`;
  if (ageMs < 60_000) return `${(ageMs / 1000).toFixed(1)} s`;
  const mins = Math.floor(ageMs / 60_000);
  const secs = Math.floor((ageMs % 60_000) / 1000);
  return `${mins}m ${secs}s`;
}
