import type { DecisionEvent, Mode, Reason, Verdict } from '@tickguard/protocol';
import { computeLatencyStats, type LatencyStats } from '../store/selectors.js';
import type { FaultTimelinePoint } from '../store/useTickguardStore.js';

/**
 * Min-max bucket decimation for rendering 30-min (36k+) series smoothly without dropping peaks/breaches.
 */
export function decimateMinMax<T>(
  items: readonly T[],
  maxPoints: number,
  getY: (item: T) => number,
): T[] {
  const len = items.length;
  if (len <= maxPoints || maxPoints < 4) {
    return [...items];
  }

  const bucketCount = Math.floor((maxPoints - 2) / 2);
  const innerLen = len - 2;
  const bucketSize = innerLen / bucketCount;
  const out: T[] = [items[0]!];

  for (let b = 0; b < bucketCount; b++) {
    const start = 1 + Math.floor(b * bucketSize);
    const end = Math.min(len - 1, 1 + Math.floor((b + 1) * bucketSize));
    if (start >= end) continue;

    let minIdx = start;
    let maxIdx = start;
    let minVal = getY(items[start]!);
    let maxVal = minVal;

    for (let i = start + 1; i < end; i++) {
      const y = getY(items[i]!);
      if (y < minVal) {
        minVal = y;
        minIdx = i;
      }
      if (y > maxVal) {
        maxVal = y;
        maxIdx = i;
      }
    }

    if (minIdx === maxIdx) {
      out.push(items[minIdx]!);
    } else if (minIdx < maxIdx) {
      out.push(items[minIdx]!, items[maxIdx]!);
    } else {
      out.push(items[maxIdx]!, items[minIdx]!);
    }
  }

  out.push(items[len - 1]!);
  return out;
}

export function findNearestByTime<T>(
  items: readonly T[],
  targetTMs: number,
  getT: (item: T) => number,
): T | null {
  if (items.length === 0) return null;
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (getT(items[mid]!) < targetTMs) lo = mid + 1;
    else hi = mid;
  }
  const cand = items[lo]!;
  if (lo > 0) {
    const prev = items[lo - 1]!;
    if (Math.abs(getT(prev) - targetTMs) < Math.abs(getT(cand) - targetTMs)) {
      return prev;
    }
  }
  return cand;
}

export function faultFlagsAtTime(timeline: readonly FaultTimelinePoint[], tMs: number): number {
  if (timeline.length === 0) return 0;
  let lo = 0;
  let hi = timeline.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (timeline[mid]!.t_ms <= tMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? timeline[ans]!.flags : 0;
}

export interface LatencyHistogramBin {
  label: string;
  minUs: number;
  maxUs: number;
  all: number;
  withoutFault: number;
  withFault: number;
}

export interface LatencyComparisonSummary {
  bins: LatencyHistogramBin[];
  allStats: LatencyStats | null;
  withoutFaultStats: LatencyStats | null;
  withFaultStats: LatencyStats | null;
}

const LOG_BINS: ReadonlyArray<{ label: string; minUs: number; maxUs: number }> = [
  { label: '<0.1', minUs: 0, maxUs: 0.1 },
  { label: '0.1–0.3', minUs: 0.1, maxUs: 0.3 },
  { label: '0.3–1', minUs: 0.3, maxUs: 1 },
  { label: '1–3', minUs: 1, maxUs: 3 },
  { label: '3–10', minUs: 3, maxUs: 10 },
  { label: '10–30', minUs: 10, maxUs: 30 },
  { label: '30–100', minUs: 30, maxUs: 100 },
  { label: '100–300', minUs: 100, maxUs: 300 },
  { label: '>300', minUs: 300, maxUs: Infinity },
];

export function buildLogLatencyComparison(
  decisions: readonly DecisionEvent[],
  faultTimeline: readonly FaultTimelinePoint[],
): LatencyComparisonSummary {
  const bins: LatencyHistogramBin[] = LOG_BINS.map((b) => ({
    ...b,
    all: 0,
    withoutFault: 0,
    withFault: 0,
  }));

  const withFaultEvents: DecisionEvent[] = [];
  const withoutFaultEvents: DecisionEvent[] = [];

  for (const d of decisions) {
    const active = faultFlagsAtTime(faultTimeline, d.t_ms) !== 0;
    if (active) withFaultEvents.push(d);
    else withoutFaultEvents.push(d);

    const us = Math.max(0, d.decision_us);
    for (const bin of bins) {
      if (us >= bin.minUs && us < bin.maxUs) {
        bin.all += 1;
        if (active) bin.withFault += 1;
        else bin.withoutFault += 1;
        break;
      }
    }
  }

  return {
    bins,
    allStats: computeLatencyStats(decisions),
    withoutFaultStats: computeLatencyStats(withoutFaultEvents),
    withFaultStats: computeLatencyStats(withFaultEvents),
  };
}

export interface ReasonBreakdownRow {
  reason: Reason;
  allow: number;
  clamp: number;
  reject: number;
  total: number;
}

export function buildReasonBreakdown(decisions: readonly DecisionEvent[]): ReasonBreakdownRow[] {
  const map = new Map<Reason, ReasonBreakdownRow>();
  for (const d of decisions) {
    let row = map.get(d.reason);
    if (!row) {
      row = { reason: d.reason, allow: 0, clamp: 0, reject: 0, total: 0 };
      map.set(d.reason, row);
    }
    row[d.verdict as Verdict] += 1;
    row.total += 1;
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

export interface ModeBand {
  fromTMs: number;
  toTMs: number;
  mode: Mode;
}
