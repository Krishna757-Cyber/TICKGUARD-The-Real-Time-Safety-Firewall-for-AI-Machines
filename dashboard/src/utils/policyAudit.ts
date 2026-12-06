import type { DecisionEvent, Policy, Reason, Verdict } from '@tickguard/protocol';
import { getModeCeilingFromPolicy } from './corridorMath.js';

/** Internal governor floor (TG_MIN_USEFUL_SPEED_MPS from tg_policy.h) not present in `hello.policy`. */
const MIN_USEFUL_SPEED_MPS = 0.05;

/** Allowed granted-speed rounding delta because logged distances use 1 cm precision. */
export const AUDIT_GRANTED_TOLERANCE_MPS = 0.03;

export interface DerivedDecision {
  verdict: Verdict;
  reason: Reason;
  granted: number;
  maxSafeSpeedMps: number;
  modeCapMps: number;
}

export interface AuditMismatch {
  seq: number;
  t_ms: number;
  cmd: number;
  actual: { verdict: Verdict; reason: Reason; granted: number };
  expected: DerivedDecision;
  note: string;
}

export interface AuditSummary {
  total: number;
  matches: number;
  mismatches: number;
  details: AuditMismatch[];
}

export function computeMaxSafeSpeedFromPolicy(obstacleDistanceM: number, policy: Policy): number {
  if (!Number.isFinite(obstacleDistanceM)) return 0;
  const avail = obstacleDistanceM - policy.margin_m;
  if (avail <= 0) return 0;
  const a = policy.brake_decel_mps2;
  const tr = policy.reaction_s;
  const v = a * (-tr + Math.sqrt(tr * tr + (2 * avail) / a));
  return v > 0 ? v : 0;
}

/**
 * Re-derives a single logged DecisionEvent independently using the exact rule order of
 * runtime/qnx/tg_policy.c:tg_evaluate() with thresholds from `hello.policy`.
 */
export function evaluateDecisionPolicy(decision: DecisionEvent, policy: Policy): DerivedDecision {
  const v = decision.req;
  const maxSafeSpeedMps = computeMaxSafeSpeedFromPolicy(decision.obstacle_m, policy);
  const modeCapMps = getModeCeilingFromPolicy(decision.mode, policy);

  const reject = (reason: Reason): DerivedDecision => ({
    verdict: 'reject',
    reason,
    granted: 0,
    maxSafeSpeedMps,
    modeCapMps,
  });

  // 1. Malformed or over-limit requests are always rejected.
  if (!Number.isFinite(v) || v < 0) return reject('invalid_command');
  if (v > policy.max_speed_mps) return reject('speed_over_hard_limit');

  // 2. Fail-safe asymmetry: a request to STOP is always honoured, even in a protective stop.
  if (v === 0) {
    return {
      verdict: 'allow',
      reason: 'stop_accepted',
      granted: 0,
      maxSafeSpeedMps,
      modeCapMps,
    };
  }

  // 3. Movement is not permitted at all in protective stop.
  if (decision.mode === 'PROTECTIVE_STOP') return reject('protective_stop_active');

  // 4. Temporal checks.
  if (decision.reason === 'sensor_basis_unknown') return reject('sensor_basis_unknown');
  if (decision.basis_age_ms > policy.max_data_age_ms) return reject('command_expired');
  if (decision.sensor_age_ms > policy.max_sensor_age_ms) return reject('sensor_data_stale');

  // 5. Spatial check: stopping envelope and operating-mode ceiling.
  const cap = Math.min(maxSafeSpeedMps, modeCapMps);
  if (cap < MIN_USEFUL_SPEED_MPS) return reject('obstacle_inside_stopping_envelope');

  if (v <= cap + 1e-9) {
    return {
      verdict: 'allow',
      reason: 'fresh_and_clear',
      granted: v,
      maxSafeSpeedMps,
      modeCapMps,
    };
  }

  return {
    verdict: 'clamp',
    reason: maxSafeSpeedMps < modeCapMps ? 'clamped_by_stopping_envelope' : 'clamped_by_operating_mode',
    granted: cap,
    maxSafeSpeedMps,
    modeCapMps,
  };
}

export function auditDecisions(
  decisions: readonly DecisionEvent[],
  policy: Policy,
  toleranceMps = AUDIT_GRANTED_TOLERANCE_MPS,
): AuditSummary {
  const details: AuditMismatch[] = [];
  let matches = 0;

  for (const d of decisions) {
    const expected = evaluateDecisionPolicy(d, policy);
    const sameVerdict = expected.verdict === d.verdict;
    const sameReason = expected.reason === d.reason;
    const grantedDiff = Math.abs(expected.granted - d.granted);
    const sameGranted = grantedDiff <= toleranceMps;

    if (sameVerdict && sameReason && sameGranted) {
      matches += 1;
    } else {
      const reasons: string[] = [];
      if (!sameVerdict) reasons.push(`verdict expected ${expected.verdict} got ${d.verdict}`);
      if (!sameReason) reasons.push(`reason expected ${expected.reason} got ${d.reason}`);
      if (!sameGranted) {
        reasons.push(
          `granted expected ${expected.granted.toFixed(3)} got ${d.granted.toFixed(3)} (Δ ${grantedDiff.toFixed(3)} > ${toleranceMps})`,
        );
      }
      details.push({
        seq: d.n,
        t_ms: d.t_ms,
        cmd: d.cmd,
        actual: { verdict: d.verdict, reason: d.reason, granted: d.granted },
        expected,
        note: reasons.join('; '),
      });
    }
  }

  return {
    total: decisions.length,
    matches,
    mismatches: details.length,
    details,
  };
}
