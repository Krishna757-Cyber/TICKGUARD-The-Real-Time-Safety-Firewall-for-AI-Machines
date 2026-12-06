import { AlertCircle, ArrowRight, Clock, Cpu, ShieldAlert, Zap } from 'lucide-react';
import { REASON_TEXT, type Policy } from '@tickguard/protocol';
import { deriveDecisionRules } from '../mission/DecisionCard.js';
import { ModePill, Panel, ReasonChip, Stat, VerdictBadge } from '../ui/index.js';
import type { CausalChainStep, WhyDecisionContext } from '../../utils/incidentEngine.js';

export interface ReplayWhyPanelProps {
  context: WhyDecisionContext | null;
  policy: Policy | null;
}

const STEP_COLORS: Record<CausalChainStep['category'], string> = {
  fault: 'border-[#FF8A3D]/45 bg-[#FF8A3D]/12 text-[#FFAD70]',
  decision: 'border-ai/45 bg-ai/12 text-ai',
  mode: 'border-[#FFC24B]/45 bg-[#FFC24B]/12 text-[#FFC24B]',
  actuator: 'border-qnx/45 bg-qnx/12 text-qnx',
};

export function ReplayWhyPanel({ context, policy }: ReplayWhyPanelProps) {
  if (!context) {
    return (
      <Panel title="Why? Decision Inspector" subtitle="Select or scrub to a decision event">
        <div className="py-6 text-center font-mono text-xs text-ink-secondary">
          — No decision available at this timestamp
        </div>
      </Panel>
    );
  }

  const { decision, whatHappenedNext, causalChain } = context;
  const rules = policy ? deriveDecisionRules(decision, policy) : null;

  return (
    <Panel
      title="Why? Decision Inspector"
      subtitle={`cmd #${decision.cmd} · ev #${decision.n} · t = ${decision.t_ms.toFixed(1)} ms`}
      glow={decision.verdict === 'reject' ? 'alert' : 'none'}
      actions={
        <div className="flex items-center gap-2">
          <ModePill mode={decision.mode} size="sm" />
          <VerdictBadge verdict={decision.verdict} />
        </div>
      }
    >
      <div className="space-y-3" data-testid="replay-why-panel">
        {/* Core decision numbers */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <Stat label="AI Asked" value={decision.req} unit="m/s" decimals={3} accent="ai" size="sm" instant />
          <Stat label="QNX Granted" value={decision.granted} unit="m/s" decimals={3} accent="qnx" size="sm" instant />
          <Stat label="Decision Latency" value={decision.decision_us} unit="µs" decimals={2} size="sm" instant />
          <Stat label="Obstacle Distance" value={decision.obstacle_m} unit="m" decimals={2} size="sm" instant />
          <Stat label="Stopping Envelope" value={decision.stopping_m} unit="m" decimals={2} size="sm" instant />
          <Stat
            label="Information Age"
            value={decision.basis_age_ms}
            unit="ms"
            decimals={1}
            accent={policy && decision.basis_age_ms > policy.max_data_age_ms ? 'danger' : 'default'}
            size="sm"
            instant
          />
        </div>

        {/* Sensor freshness + Reason explanation */}
        <div className="rounded-lg border border-hairline bg-surface-1/70 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ReasonChip reason={decision.reason} />
              <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                sensor age: {decision.sensor_age_ms.toFixed(1)} ms
              </span>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-ink-primary" data-testid="why-reason-text">
            {REASON_TEXT[decision.reason]}
          </p>
        </div>

        {/* Rules checklist */}
        {rules && (
          <div className="space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wider text-ink-secondary">
              Policy Rule Checks at Event Time
            </div>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {rules.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded border border-hairline bg-surface-1/50 px-2 py-1 text-xs"
                >
                  <span className={r.passed ? 'text-[#34F5A1]' : 'text-[#FF8599]'}>
                    {r.passed ? 'PASS' : 'FAIL'} · {r.label}
                  </span>
                  <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                    {r.valueText} ({r.limitText})
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* What happened next */}
        <div className="rounded-lg border border-hairline bg-surface-2/60 p-2.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-secondary">
            <Zap className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span>What Happened Next</span>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div>
              <dt className="text-ink-secondary">Lease revoked</dt>
              <dd
                className={`font-mono font-semibold ${
                  whatHappenedNext.leaseRevoked ? 'text-[#FF8599]' : 'text-[#34F5A1]'
                }`}
              >
                {whatHappenedNext.leaseRevoked ? 'YES' : 'NO'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-secondary">Next mode transition</dt>
              <dd className="font-mono text-ink-primary">
                {whatHappenedNext.nextModeChange
                  ? `${whatHappenedNext.nextModeChange.from} → ${whatHappenedNext.nextModeChange.to}`
                  : 'None within window'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-secondary">Speed ~500 ms later</dt>
              <dd className="font-mono text-ink-primary tabular-nums">
                {whatHappenedNext.speedAfter500ms !== null
                  ? `${whatHappenedNext.speedAfter500ms.toFixed(2)} m/s`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-secondary">Stopped at</dt>
              <dd className="font-mono text-ink-primary tabular-nums">
                {whatHappenedNext.stoppedAtTMs !== null ? `${whatHappenedNext.stoppedAtTMs.toFixed(1)} ms` : 'Moving'}
              </dd>
            </div>
          </dl>
        </div>

        {/* Causal chain timeline */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-ink-secondary">
            <Clock className="h-3.5 w-3.5 text-ai" aria-hidden="true" />
            <span>Causal Chain (relative to first cause)</span>
          </div>
          <ol className="space-y-1.5" data-testid="causal-chain-list">
            {causalChain.map((step, i) => (
              <li
                key={`${step.category}-${step.t_ms}-${i}`}
                className="flex items-start gap-2.5 rounded-md border border-hairline bg-surface-1/70 p-2 text-xs"
              >
                <span
                  className={`mt-0.5 shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${STEP_COLORS[step.category]}`}
                >
                  +{step.relMs.toFixed(0)} ms
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 font-medium text-ink-primary">
                    {step.category === 'fault' && <ShieldAlert className="h-3.5 w-3.5 text-[#FF8A3D]" aria-hidden="true" />}
                    {step.category === 'decision' && <Cpu className="h-3.5 w-3.5 text-ai" aria-hidden="true" />}
                    {step.category === 'mode' && <AlertCircle className="h-3.5 w-3.5 text-[#FFC24B]" aria-hidden="true" />}
                    {step.category === 'actuator' && <ArrowRight className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />}
                    <span>{step.label}</span>
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-secondary">{step.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </Panel>
  );
}
