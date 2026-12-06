import { useMemo } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  HeartPulse,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
} from 'lucide-react';
import { REASON_TEXT, type DecisionEvent, type Policy, type State } from '@tickguard/protocol';
import { getModeCeilingFromPolicy } from '../../utils/corridorMath.js';
import { useLiveDisplaySnapshot } from '../../store/useTickguardStore.js';
import { Panel, ReasonChip, Stat, VerdictBadge } from '../ui/index.js';

export interface RuleCheckRow {
  id: 'data_age' | 'sensor_age' | 'hard_speed' | 'envelope' | 'mode_ceiling' | 'lease_valid';
  label: string;
  valueText: string;
  limitText: string;
  passed: boolean;
}

export function deriveDecisionRules(decision: DecisionEvent, policy: Policy): RuleCheckRow[] {
  const modeCeiling = getModeCeilingFromPolicy(decision.mode, policy);
  const basisKnown = decision.reason !== 'sensor_basis_unknown';
  const speedValid = Number.isFinite(decision.req) && decision.req >= 0 && decision.req <= policy.max_speed_mps;

  return [
    {
      id: 'data_age',
      label: 'Data age',
      valueText: basisKnown ? `${decision.basis_age_ms.toFixed(1)} ms` : 'unknown',
      limitText: `≤ ${policy.max_data_age_ms.toFixed(0)} ms`,
      passed: basisKnown && decision.basis_age_ms <= policy.max_data_age_ms,
    },
    {
      id: 'sensor_age',
      label: 'Sensor age',
      valueText: `${decision.sensor_age_ms.toFixed(1)} ms`,
      limitText: `≤ ${policy.max_sensor_age_ms.toFixed(0)} ms`,
      passed: decision.sensor_age_ms <= policy.max_sensor_age_ms,
    },
    {
      id: 'hard_speed',
      label: 'Speed hard limit',
      valueText: `${decision.req.toFixed(2)} m/s`,
      limitText: `≤ ${policy.max_speed_mps.toFixed(2)} m/s`,
      passed: speedValid,
    },
    {
      id: 'envelope',
      label: 'Stopping envelope',
      valueText: `${decision.stopping_m.toFixed(2)} m`,
      limitText: `≤ ${decision.obstacle_m.toFixed(2)} m`,
      passed: decision.stopping_m <= decision.obstacle_m,
    },
    {
      id: 'mode_ceiling',
      label: `${decision.mode} ceiling`,
      valueText: `${decision.req.toFixed(2)} m/s`,
      limitText: `≤ ${modeCeiling.toFixed(2)} m/s`,
      passed: decision.req <= modeCeiling + 1e-6 && modeCeiling > 0,
    },
  ];
}

export function deriveLeaseRule(state: State | null, policy: Policy | null): RuleCheckRow | null {
  if (!state || !policy) return null;
  const alive = state.robot.governor_alive === 1;
  const activeLease = state.robot.lease_left_ms > 0;
  return {
    id: 'lease_valid',
    label: 'Safety lease',
    valueText: `${state.robot.lease_left_ms} ms`,
    limitText: alive ? `/ ${policy.lease_ms} ms` : 'dead-man stop',
    passed: alive && activeLease,
  };
}

export interface DecisionCardProps {
  overrideDecision?: DecisionEvent | null;
  overrideState?: State | null;
  overridePolicy?: Policy | null;
}

export function DecisionCard({ overrideDecision, overrideState, overridePolicy }: DecisionCardProps) {
  const live = useLiveDisplaySnapshot();
  const decision = overrideDecision !== undefined ? overrideDecision : live.latestDecision;
  const state = overrideState !== undefined ? overrideState : live.state;
  const policy = overridePolicy !== undefined ? overridePolicy : live.hello?.policy ?? null;
  const stale = live.stale && (decision !== null || state !== null);

  const bannerMeta = useMemo(() => {
    if (!decision) return null;
    if (decision.verdict === 'allow') {
      return {
        headline: 'ALLOW',
        caption: 'Command is safe to execute',
        classes:
          'border-[#00F5A0]/55 bg-gradient-to-r from-[#00F5A0]/18 via-[#00F5A0]/10 to-[#00D9FF]/12 text-[#00F5A0] shadow-[0_0_26px_-8px_rgba(0,245,160,0.6)]',
        Icon: CheckCircle2,
      };
    }
    if (decision.verdict === 'clamp') {
      return {
        headline: 'CLAMP',
        caption: 'Speed capped inside safety limit',
        classes:
          'border-[#FFC24B]/55 bg-gradient-to-r from-[#FFC24B]/18 via-[#FFC24B]/10 to-[#00D9FF]/10 text-[#FFC24B] shadow-[0_0_24px_-8px_rgba(255,194,75,0.45)]',
        Icon: SlidersHorizontal,
      };
    }
    return {
      headline: 'REJECT',
      caption: 'Unsafe command blocked',
      classes:
        'border-[#FF3B5C]/60 bg-gradient-to-r from-[#FF3B5C]/20 via-[#FF3B5C]/12 to-[#FF8A3D]/10 text-[#FF6B85] shadow-[0_0_26px_-8px_rgba(255,59,92,0.55)]',
      Icon: ShieldOff,
    };
  }, [decision]);

  const panelGlow =
    decision?.verdict === 'reject' && !stale
      ? 'alert'
      : decision?.verdict === 'allow' && !stale
        ? 'ok'
        : 'none';

  return (
    <div className="flex flex-col gap-3.5">
      <Panel
        title="AI Proposals vs QNX Decisions"
        subtitle={decision ? `cmd #${decision.cmd} · ev #${decision.n}` : 'Awaiting governor decision'}
        icon={<Cpu className="h-4 w-4" aria-hidden="true" />}
        glow={panelGlow}
      >
        {/* Dual proposal vs decision tiles */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="glass-card-inset border-ai/25 p-3">
            <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-ink-secondary">
              <span>AI Proposed</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-ai" aria-hidden="true" />
            </div>
            <Stat
              label="Requested velocity"
              value={decision?.req}
              unit="m/s"
              accent="ai"
              size="md"
              stale={stale && decision !== null}
            />
            <div className="mt-1.5 font-mono text-[10px] text-ink-secondary">
              {decision ? `AI command #${decision.cmd}` : '—'}
            </div>
          </div>

          <div className="glass-card-inset border-qnx/30 p-3">
            <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-ink-secondary">
              <span>QNX Decided</span>
              <ShieldCheck className="h-3.5 w-3.5 text-[#00F5A0]" aria-hidden="true" />
            </div>
            <Stat
              label="Granted velocity"
              value={decision?.granted}
              unit="m/s"
              accent={decision?.verdict === 'reject' ? 'danger' : 'ok'}
              size="md"
              stale={stale && decision !== null}
            />
            <div className="mt-1.5 font-mono text-[10px] text-ink-secondary">
              {decision ? `${decision.decision_us.toFixed(1)} µs · ${decision.mode}` : '—'}
            </div>
          </div>
        </div>

        {/* Illuminated Decision Banner */}
        <div className="mt-3">
          {decision && bannerMeta ? (
            <div
              className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-all ${
                stale ? 'border-hairline bg-surface-2 stale-value' : bannerMeta.classes
              }`}
            >
              <bannerMeta.Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-scifi text-base font-bold tracking-wide">
                    {bannerMeta.headline}
                  </span>
                  <VerdictBadge verdict={decision.verdict} stale={stale} size="sm" />
                </div>
                <div className="text-[11px] font-medium opacity-90">{bannerMeta.caption}</div>
              </div>
            </div>
          ) : (
            <div className="glass-card-inset px-3.5 py-2.5 text-xs text-ink-secondary">
              — No decision event received yet
            </div>
          )}
        </div>

        {/* Dedicated Safety Reason Panel */}
        <div className="glass-card-inset mt-3 p-3">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-qnx">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Safety Reason</span>
            </span>
            {decision && <ReasonChip reason={decision.reason} />}
          </div>
          {decision ? (
            <p
              data-testid="decision-reason-text"
              className={`text-xs leading-relaxed ${stale ? 'text-ink-muted' : 'text-ink-primary/90'}`}
            >
              {REASON_TEXT[decision.reason]}
            </p>
          ) : (
            <p data-testid="decision-reason-text" className="text-xs text-ink-secondary">
              — Awaiting governor verdict
            </p>
          )}
        </div>

        {/* Live Robot Actuator Telemetry Strip */}
        <div className="mt-3 border-t border-hairline pt-2.5">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-secondary">
            <HeartPulse className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span>Robot Telemetry Snapshot</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <Stat
              label="Actual speed"
              value={state?.robot.speed_mps}
              unit="m/s"
              accent="qnx"
              size="sm"
              stale={stale && state !== null}
            />
            <Stat
              label="Corridor pos"
              value={state?.robot.pos_m}
              unit="m"
              size="sm"
              stale={stale && state !== null}
            />
            <Stat
              label="Safety lease"
              value={state?.robot.lease_left_ms}
              unit={policy ? `/ ${policy.lease_ms} ms` : 'ms'}
              decimals={0}
              size="sm"
              stale={stale && state !== null}
            />
            <Stat
              label="Obstacle gap"
              value={state?.gov.obstacle_m}
              unit="m"
              size="sm"
              stale={stale && state !== null}
            />
          </div>
        </div>
      </Panel>
    </div>
  );
}
