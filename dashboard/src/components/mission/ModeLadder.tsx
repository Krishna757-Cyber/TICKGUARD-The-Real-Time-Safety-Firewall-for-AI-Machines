import { AlertTriangle, CheckCircle2, Clock, Gauge, OctagonAlert, ShieldAlert, ShieldCheck, Timer } from 'lucide-react';
import type { Mode } from '@tickguard/protocol';
import { computeDisplayStoppingDistance, getModeCeilingFromPolicy } from '../../utils/corridorMath.js';
import { MODE_ORDER } from '../../store/ringBuffers.js';
import { formatMsAsSeconds, formatReactionTimeMs } from '../../store/selectors.js';
import { useLiveDisplaySnapshot } from '../../store/useTickguardStore.js';
import { Panel } from '../ui/index.js';

const MODE_META: Record<
  Mode,
  {
    label: string;
    heroCaption: string;
    colorClass: string;
    heroClass: string;
    Icon: typeof CheckCircle2;
  }
> = {
  NORMAL: {
    label: 'NORMAL',
    heroCaption: 'Full authority',
    colorClass:
      'border-[#00F5A0]/60 bg-[#00F5A0]/14 text-[#00F5A0] shadow-[0_0_20px_-6px_rgba(0,245,160,0.45)]',
    heroClass:
      'border-[#00F5A0]/55 bg-gradient-to-r from-[#00F5A0]/18 to-[#00D9FF]/10 text-[#00F5A0] shadow-[0_0_26px_-8px_rgba(0,245,160,0.5)]',
    Icon: CheckCircle2,
  },
  CAUTION: {
    label: 'CAUTION',
    heroCaption: 'Caution speed cap',
    colorClass: 'border-[#FFC24B]/60 bg-[#FFC24B]/14 text-[#FFC24B]',
    heroClass:
      'border-[#FFC24B]/55 bg-gradient-to-r from-[#FFC24B]/18 to-[#FF8A3D]/10 text-[#FFC24B]',
    Icon: AlertTriangle,
  },
  RESTRICTED: {
    label: 'RESTRICTED',
    heroCaption: 'Restricted envelope',
    colorClass: 'border-[#FF8A3D]/60 bg-[#FF8A3D]/14 text-[#FF8A3D]',
    heroClass:
      'border-[#FF8A3D]/60 bg-gradient-to-r from-[#FF8A3D]/20 to-[#FF3B5C]/12 text-[#FF8A3D]',
    Icon: ShieldAlert,
  },
  PROTECTIVE_STOP: {
    label: 'PROTECTIVE_STOP',
    heroCaption: 'Movement halted',
    colorClass:
      'border-[#FF3B5C]/65 bg-[#FF3B5C]/18 text-[#FF6B85] shadow-[0_0_20px_-6px_rgba(255,59,92,0.5)]',
    heroClass:
      'border-[#FF3B5C]/65 bg-gradient-to-r from-[#FF3B5C]/22 to-[#FF8A3D]/12 text-[#FF6B85] shadow-[0_0_26px_-8px_rgba(255,59,92,0.55)]',
    Icon: OctagonAlert,
  },
};

export function ModeLadder() {
  const { hello, state, latestModeEvent, stale } = useLiveDisplaySnapshot();
  const policy = hello?.policy ?? null;
  const currentMode = state?.gov.mode ?? null;
  const hasState = state !== null;
  const modes = hello?.modes ?? MODE_ORDER;

  let recoveryText = '—';
  let recoveryPct = 0;

  if (state && policy) {
    if (state.gov.mode === 'NORMAL') {
      recoveryText = 'Nominal authority';
      recoveryPct = 100;
    } else if (state.gov.sensor_age_ms > policy.max_sensor_age_ms) {
      recoveryText = 'Held — sensor stale';
    } else if (state.gov.obstacle_m < policy.near_stop_m) {
      recoveryText = 'Held — near-stop zone';
    } else if (state.gov.obstacle_m < policy.caution_distance_m && state.gov.mode === 'CAUTION') {
      recoveryText = 'Held — caution zone';
    } else if (latestModeEvent && policy.recover_ms > 0) {
      const elapsed = Math.max(0, state.t_ms - latestModeEvent.t_ms);
      const inStep = elapsed % policy.recover_ms;
      const remaining = policy.recover_ms - inStep;
      recoveryPct = Math.round((inStep / policy.recover_ms) * 100);
      recoveryText = `Step down in ${formatMsAsSeconds(remaining)}s`;
    } else {
      recoveryText = `${formatMsAsSeconds(policy.recover_ms)}s / level`;
    }
  }

  const activeMeta = currentMode ? MODE_META[currentMode] : null;
  const ActiveIcon = activeMeta?.Icon ?? ShieldCheck;
  const activeLimit = currentMode && policy ? `${getModeCeilingFromPolicy(currentMode, policy).toFixed(1)} m/s` : '—';
  const stopDist =
    state && policy ? `${computeDisplayStoppingDistance(state.robot.speed_mps, policy).toFixed(2)} m` : '—';
  const reactionText = policy ? formatReactionTimeMs(policy.reaction_s) : '—';

  return (
    <Panel
      title="Mode & Safety"
      subtitle="Fail-closed state ladder · 1 step recovery"
      icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
      glow={currentMode === 'NORMAL' && !stale ? 'ok' : currentMode === 'PROTECTIVE_STOP' && !stale ? 'alert' : 'none'}
    >
      {/* Active Hero Mode Card */}
      <div
        className={`mb-2.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-all ${
          activeMeta && !stale
            ? activeMeta.heroClass
            : activeMeta && stale
              ? 'border-hairline bg-surface-2 stale-value'
              : 'border-hairline bg-surface-2/70 text-ink-secondary'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <ActiveIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <div className="truncate font-scifi text-base font-bold tracking-wide">
              {activeMeta ? activeMeta.label : 'AWAITING MODE'}
            </div>
            <div className="truncate text-[11px] opacity-90">
              {activeMeta ? activeMeta.heroCaption : 'Waiting for target stream'}
            </div>
          </div>
        </div>
        <span className="shrink-0 font-mono text-xs font-bold tabular-nums">{activeLimit}</span>
      </div>

      {/* Mode ladder tiers */}
      <ol className="space-y-1.5" data-testid="mode-ladder">
        {modes.map((mode) => {
          const active = currentMode === mode;
          const meta = MODE_META[mode];
          const Icon = meta.Icon;
          const ceiling = policy ? `${getModeCeilingFromPolicy(mode, policy).toFixed(1)} m/s` : '—';

          return (
            <li
              key={mode}
              aria-current={active ? 'step' : undefined}
              className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs transition-all ${
                active && !stale
                  ? meta.colorClass
                  : active && stale
                    ? 'border-hairline bg-surface-2 stale-value'
                    : 'border-hairline/55 bg-surface-1/55 text-ink-secondary'
              }`}
            >
              <span className="flex items-center gap-2 font-mono font-semibold">
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{meta.label}</span>
              </span>
              <span className="font-mono text-[11px] tabular-nums">{ceiling}</span>
            </li>
          );
        })}
      </ol>

      {/* Safety Envelope Budget Metrics */}
      <div className="mt-3 space-y-2 border-t border-hairline pt-2.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-ink-secondary">
            <Gauge className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span>Speed Limit</span>
          </span>
          <span className={`font-mono font-semibold tabular-nums ${stale && hasState ? 'stale-value' : 'text-ink-primary'}`}>
            {activeLimit}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-ink-secondary">
            <ShieldAlert className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span>Stop Distance</span>
          </span>
          <span className={`font-mono font-semibold tabular-nums ${stale && hasState ? 'stale-value' : 'text-ink-primary'}`}>
            {stopDist}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-ink-secondary">
            <Timer className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span>Reaction Time</span>
          </span>
          <span className="font-mono font-semibold text-ink-primary tabular-nums">{reactionText}</span>
        </div>

        <div className="space-y-1 pt-0.5">
          <div className="flex items-center justify-between text-[11px] text-ink-secondary">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
              <span>Recovery Countdown</span>
            </span>
            <span className={`font-mono tabular-nums ${stale && hasState ? 'stale-value' : 'text-ink-primary'}`}>
              {recoveryText}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-1">
            <div
              className="h-full bg-gradient-to-r from-[#008CFF] via-[#00D9FF] to-[#00F5A0] transition-all duration-200"
              style={{ width: `${stale ? 0 : recoveryPct}%` }}
            />
          </div>
        </div>
      </div>
    </Panel>
  );
}
