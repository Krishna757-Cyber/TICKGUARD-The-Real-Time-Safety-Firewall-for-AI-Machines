import type {
  ChainMsg,
  DecisionEvent,
  FaultMsg,
  GovEvent,
  Hello,
  Mode,
  ModeEvent,
  RestartMsg,
  State,
} from '@tickguard/protocol';
import type { FaultLogEntry } from '../store/useTickguardStore.js';
import { findNearestByTime } from './decimation.js';

const MODE_ORDER: Record<Mode, number> = {
  NORMAL: 0,
  CAUTION: 1,
  RESTRICTED: 2,
  PROTECTIVE_STOP: 3,
};

export interface ReplaySessionData {
  sessionId: string;
  label: string;
  source: 'live' | 'indexeddb' | 'bridge' | 'file';
  hello: Hello | null;
  states: State[];
  events: GovEvent[];
  decisions: DecisionEvent[];
  faultEvents: FaultLogEntry[];
  chain: ChainMsg | null;
}

export type IncidentKind = 'mode_escalation' | 'reject_burst' | 'restart' | 'fault_change';

export interface IncidentSummary {
  id: string;
  kind: IncidentKind;
  t_ms: number;
  title: string;
  summary: string;
  decisionSeq?: number;
}

export interface CausalChainStep {
  label: string;
  detail: string;
  t_ms: number;
  relMs: number;
  category: 'fault' | 'decision' | 'mode' | 'actuator';
}

export interface WhatHappenedNext {
  leaseRevoked: boolean;
  nextModeChange: ModeEvent | null;
  speedAfter500ms: number | null;
  stoppedAtTMs: number | null;
}

export interface WhyDecisionContext {
  decision: DecisionEvent;
  stateAtDecision: State | null;
  whatHappenedNext: WhatHappenedNext;
  causalChain: CausalChainStep[];
}

export function buildReplaySessionFromParts(
  sessionId: string,
  label: string,
  source: ReplaySessionData['source'],
  hello: Hello | null,
  states: readonly State[],
  events: readonly GovEvent[],
  faultEvents: readonly FaultLogEntry[] = [],
  chain: ChainMsg | null = null,
): ReplaySessionData {
  const sortedStates = [...states].sort((a, b) => a.t_ms - b.t_ms);
  const sortedEvents = [...events].sort((a, b) => a.t_ms - b.t_ms || a.n - b.n);
  const decisions = sortedEvents.filter((e): e is DecisionEvent => e.ev === 'decision');
  const sortedFaults = [...faultEvents].sort((a, b) => a.t_ms - b.t_ms);

  return {
    sessionId,
    label,
    source,
    hello,
    states: sortedStates,
    events: sortedEvents,
    decisions,
    faultEvents: sortedFaults,
    chain,
  };
}

export function parseNdjsonSessionText(
  sessionId: string,
  label: string,
  source: ReplaySessionData['source'],
  ndjsonText: string,
): ReplaySessionData {
  let hello: Hello | null = null;
  let chain: ChainMsg | null = null;
  const states: State[] = [];
  const events: GovEvent[] = [];
  const faultEvents: FaultLogEntry[] = [];
  let faultId = 1;

  const lines = ndjsonText.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue;
    }

    const type = obj['type'];
    if (type === 'hello') {
      hello = obj as unknown as Hello;
    } else if (type === 'state') {
      states.push(obj as unknown as State);
    } else if (type === 'event' || (type === undefined && (obj['ev'] === 'decision' || obj['ev'] === 'mode'))) {
      events.push({ type: 'event', ...obj } as unknown as GovEvent);
    } else if (type === 'chain') {
      chain = obj as unknown as ChainMsg;
    } else if (type === 'fault' || (type === undefined && obj['ev'] === 'fault')) {
      const f = obj as unknown as FaultMsg;
      const active = Array.isArray(f.active) ? f.active : [];
      faultEvents.push({
        id: faultId++,
        kind: 'fault',
        t_ms: typeof f.t_ms === 'number' ? f.t_ms : 0,
        summary: active.length > 0 ? `Faults active: ${active.join(', ')}` : 'All faults cleared',
        msg: f,
      });
    } else if (type === 'ai_restart' || type === 'governor_restart' || obj['ev'] === 'ai_restart' || obj['ev'] === 'governor_restart') {
      const kind = (type ?? obj['ev']) as 'ai_restart' | 'governor_restart';
      const r = { ...obj, type: kind } as unknown as RestartMsg;
      const labelStr = kind === 'ai_restart' ? 'AI planner restarted' : 'Governor restarted';
      faultEvents.push({
        id: faultId++,
        kind,
        t_ms: typeof obj['t_ms'] === 'number' ? (obj['t_ms'] as number) : 0,
        summary: `${labelStr} (#${typeof obj['count'] === 'number' ? obj['count'] : 1})`,
        msg: r,
      });
    }
  }

  return buildReplaySessionFromParts(sessionId, label, source, hello, states, events, faultEvents, chain);
}

export function detectIncidents(session: ReplaySessionData): IncidentSummary[] {
  const incidents: IncidentSummary[] = [];
  let idSeq = 1;

  // 1. Mode escalations
  for (const ev of session.events) {
    if (ev.ev === 'mode' && MODE_ORDER[ev.to] > MODE_ORDER[ev.from]) {
      incidents.push({
        id: `inc-${idSeq++}`,
        kind: 'mode_escalation',
        t_ms: ev.t_ms,
        title: `Escalated ${ev.from} → ${ev.to}`,
        summary: `Mode escalated to ${ev.to} (obstacle ${ev.obstacle_m.toFixed(2)} m, sensor age ${ev.sensor_age_ms.toFixed(1)} ms)`,
      });
    }
  }

  // 2. Reject bursts (>= 3 consecutive rejections)
  let runStart: DecisionEvent | null = null;
  let runCount = 0;
  const flushRun = () => {
    if (runStart && runCount >= 3) {
      incidents.push({
        id: `inc-${idSeq++}`,
        kind: 'reject_burst',
        t_ms: runStart.t_ms,
        title: `Reject burst (${runCount}×)`,
        summary: `${runCount} consecutive rejects starting with ${runStart.reason} (mode ${runStart.mode})`,
        decisionSeq: runStart.n,
      });
    }
    runStart = null;
    runCount = 0;
  };
  for (const d of session.decisions) {
    if (d.verdict === 'reject') {
      if (!runStart) runStart = d;
      runCount += 1;
    } else {
      flushRun();
    }
  }
  flushRun();

  // 3. Restarts & explicit fault log entries
  for (const fl of session.faultEvents) {
    if (fl.kind === 'ai_restart' || fl.kind === 'governor_restart') {
      incidents.push({
        id: `inc-${idSeq++}`,
        kind: 'restart',
        t_ms: fl.t_ms,
        title: fl.kind === 'governor_restart' ? 'Governor restart' : 'AI restart',
        summary: fl.summary,
      });
    } else {
      const hasFaults = fl.msg.type === 'fault' && fl.msg.flags !== 0;
      incidents.push({
        id: `inc-${idSeq++}`,
        kind: 'fault_change',
        t_ms: fl.t_ms,
        title: hasFaults ? 'Fault injected' : 'Faults cleared',
        summary: fl.summary,
      });
    }
  }

  // 4. Fallback fault bit transitions from 20 Hz state frames if no explicit `fault` msgs were captured
  if (session.faultEvents.length === 0 && session.states.length > 0) {
    let prevMask = session.states[0]!.faults;
    if (prevMask !== 0) {
      incidents.push({
        id: `inc-${idSeq++}`,
        kind: 'fault_change',
        t_ms: session.states[0]!.t_ms,
        title: 'Fault active',
        summary: `Fault mask 0x${prevMask.toString(16)} active`,
      });
    }
    for (let i = 1; i < session.states.length; i++) {
      const st = session.states[i]!;
      if (st.faults !== prevMask) {
        incidents.push({
          id: `inc-${idSeq++}`,
          kind: 'fault_change',
          t_ms: st.t_ms,
          title: st.faults !== 0 ? 'Faults changed' : 'Faults cleared',
          summary:
            st.faults !== 0
              ? `Fault bitmask changed 0x${prevMask.toString(16)} → 0x${st.faults.toString(16)}`
              : 'All fault bits cleared (mask 0x0)',
        });
        prevMask = st.faults;
      }
    }
  }

  incidents.sort((a, b) => a.t_ms - b.t_ms);
  return incidents;
}

export function getReplayBounds(session: ReplaySessionData): { minTMs: number; maxTMs: number } {
  let minT = Infinity;
  let maxT = -Infinity;
  for (const s of session.states) {
    if (s.t_ms < minT) minT = s.t_ms;
    if (s.t_ms > maxT) maxT = s.t_ms;
  }
  for (const e of session.events) {
    if (e.t_ms < minT) minT = e.t_ms;
    if (e.t_ms > maxT) maxT = e.t_ms;
  }
  if (!Number.isFinite(minT) || !Number.isFinite(maxT)) {
    return { minTMs: 0, maxTMs: 0 };
  }
  return { minTMs: minT, maxTMs: maxT };
}

export function getReplayFrameAtTime(
  session: ReplaySessionData,
  tMs: number,
): { state: State | null; prevState: State | null; decision: DecisionEvent | null; modeEvent: ModeEvent | null } {
  const states = session.states;
  let state: State | null = null;
  let prevState: State | null = null;

  if (states.length > 0) {
    let lo = 0;
    let hi = states.length - 1;
    let best = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (states[mid]!.t_ms <= tMs) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    state = states[best] ?? null;
    prevState = best > 0 ? states[best - 1]! : state;
  }

  let decision: DecisionEvent | null = null;
  if (session.decisions.length > 0) {
    let lo = 0;
    let hi = session.decisions.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (session.decisions[mid]!.t_ms <= tMs) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    decision = best >= 0 ? session.decisions[best]! : session.decisions[0]!;
  }

  let modeEvent: ModeEvent | null = null;
  for (let i = session.events.length - 1; i >= 0; i--) {
    const ev = session.events[i]!;
    if (ev.ev === 'mode' && ev.t_ms <= tMs) {
      modeEvent = ev;
      break;
    }
  }

  return { state, prevState, decision, modeEvent };
}

export function buildWhyDecisionContext(
  decision: DecisionEvent,
  session: ReplaySessionData,
): WhyDecisionContext {
  const stateAtDecision = findNearestByTime(session.states, decision.t_ms, (s) => s.t_ms);

  // What happened next (lease revocation, next mode change, actuator speed after 500 ms)
  const postStates = session.states.filter((s) => s.t_ms >= decision.t_ms && s.t_ms <= decision.t_ms + 4000);
  const leaseDropped = postStates.some((s) => s.t_ms <= decision.t_ms + 350 && s.robot.lease_left_ms === 0);
  const leaseRevoked = decision.verdict === 'reject' || leaseDropped;

  const nextModeChange =
    session.events.find(
      (e): e is ModeEvent => e.ev === 'mode' && e.t_ms >= decision.t_ms - 25 && e.t_ms <= decision.t_ms + 2500,
    ) ?? null;

  const stateAt500 =
    postStates.find((s) => s.t_ms >= decision.t_ms + 450) ?? postStates[postStates.length - 1] ?? null;
  const stopState = postStates.find((s) => s.robot.speed_mps < 0.05) ?? null;

  // Build causal chain: preceding trigger/fault -> reject/clamp -> mode escalation -> robot stop
  const rawSteps: Array<Omit<CausalChainStep, 'relMs'>> = [];

  const recentFault = [...session.faultEvents]
    .reverse()
    .find((f) => f.t_ms <= decision.t_ms && decision.t_ms - f.t_ms <= 6000);
  if (recentFault) {
    rawSteps.push({
      label: recentFault.kind === 'fault' ? 'Fault / Restart Trigger' : 'Supervisor Restart',
      detail: recentFault.summary,
      t_ms: recentFault.t_ms,
      category: 'fault',
    });
  } else if (stateAtDecision && stateAtDecision.faults !== 0) {
    rawSteps.push({
      label: 'Fault Mask Active',
      detail: `Active fault mask 0x${stateAtDecision.faults.toString(16)}`,
      t_ms: stateAtDecision.t_ms,
      category: 'fault',
    });
  } else if (stateAtDecision && stateAtDecision.ped.active === 1) {
    rawSteps.push({
      label: 'Obstacle / Pedestrian Present',
      detail: `Obstacle detected at ${decision.obstacle_m.toFixed(2)} m`,
      t_ms: decision.t_ms,
      category: 'fault',
    });
  }

  rawSteps.push({
    label: `Decision #${decision.cmd} (${decision.verdict.toUpperCase()})`,
    detail: `AI req ${decision.req.toFixed(2)} m/s → QNX ${decision.granted.toFixed(2)} m/s (${decision.reason})`,
    t_ms: decision.t_ms,
    category: 'decision',
  });

  if (nextModeChange && MODE_ORDER[nextModeChange.to] > MODE_ORDER[nextModeChange.from]) {
    rawSteps.push({
      label: `Mode Escalation → ${nextModeChange.to}`,
      detail: `${nextModeChange.from} → ${nextModeChange.to} at ${nextModeChange.obstacle_m.toFixed(2)} m`,
      t_ms: nextModeChange.t_ms,
      category: 'mode',
    });
  }

  if (stopState && (decision.verdict !== 'allow' || decision.mode !== 'NORMAL')) {
    rawSteps.push({
      label: 'Actuator Safe Stop',
      detail: `Robot decelerated to ${stopState.robot.speed_mps.toFixed(2)} m/s (lease ${stopState.robot.lease_left_ms} ms)`,
      t_ms: stopState.t_ms,
      category: 'actuator',
    });
  }

  rawSteps.sort((a, b) => a.t_ms - b.t_ms);
  const rootTMs = rawSteps[0]?.t_ms ?? decision.t_ms;
  const causalChain: CausalChainStep[] = rawSteps.map((s) => ({
    ...s,
    relMs: Math.max(0, s.t_ms - rootTMs),
  }));

  return {
    decision,
    stateAtDecision,
    whatHappenedNext: {
      leaseRevoked,
      nextModeChange,
      speedAfter500ms: stateAt500 ? stateAt500.robot.speed_mps : null,
      stoppedAtTMs: stopState ? stopState.t_ms : null,
    },
    causalChain,
  };
}
