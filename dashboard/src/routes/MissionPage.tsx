import { Activity, CheckCircle2, Clock, OctagonAlert, ShieldAlert, ShieldCheck } from 'lucide-react';
import earthHorizonUrl from '../assets/earth-horizon.jpg';
import { DecisionCard } from '../components/mission/DecisionCard.js';
import { DecisionRibbon } from '../components/mission/DecisionRibbon.js';
import { GovernorStatsPanel } from '../components/mission/GovernorStatsPanel.js';
import { ModeLadder } from '../components/mission/ModeLadder.js';
import { RulesChecklistPanel } from '../components/mission/RulesChecklistPanel.js';
import { TwinViewport } from '../components/mission/TwinViewport.js';
import { ErrorBoundary, ModePill, TickguardShieldLogo } from '../components/ui/index.js';
import { formatMsAsSeconds, popcount32 } from '../store/selectors.js';
import { useLiveDisplaySnapshot } from '../store/useTickguardStore.js';

export function MissionPage() {
  const { isLive, stale, hello, state, latestModeEvent } = useLiveDisplaySnapshot();
  const hasState = state !== null;
  const policy = hello?.policy ?? null;
  const activeFaults = state ? popcount32(state.faults) : 0;
  const isRealQnx = hello !== null && hello.platform.sysname === 'QNX';

  // Honest System Health status derived strictly from runtime state & platform
  let healthTitle = 'Awaiting Target';
  let healthSubtitle = 'Waiting for target stream';
  let healthToneClass = 'border-hairline bg-surface-2/80 text-ink-secondary';
  let HealthIcon = ShieldCheck;

  if (!isLive) {
    healthTitle = 'Link Lost';
    healthSubtitle = 'Telemetry stream interrupted';
    healthToneClass = 'border-[#FF3B5C]/55 bg-[#FF3B5C]/14 text-[#FF6B85] glow-alert';
    HealthIcon = OctagonAlert;
  } else if (!hello || !state) {
    healthTitle = 'Initializing';
    healthSubtitle = 'Awaiting policy handshake';
    healthToneClass = 'border-qnx/45 bg-qnx/10 text-qnx';
    HealthIcon = Activity;
  } else if (state.robot.governor_alive === 0) {
    healthTitle = 'Dead-Man Braking';
    healthSubtitle = 'Governor liveness lost';
    healthToneClass = 'border-[#FF3B5C]/60 bg-[#FF3B5C]/16 text-[#FF6B85] glow-alert';
    HealthIcon = OctagonAlert;
  } else if (state.gov.mode === 'PROTECTIVE_STOP') {
    healthTitle = 'Protective Stop';
    healthSubtitle = 'Movement halted by safety policy';
    healthToneClass = 'border-[#FF3B5C]/60 bg-[#FF3B5C]/16 text-[#FF6B85] glow-alert';
    HealthIcon = OctagonAlert;
  } else if (activeFaults > 0 || state.gov.mode !== 'NORMAL') {
    healthTitle = `${state.gov.mode} · Mitigating`;
    healthSubtitle = activeFaults > 0 ? `${activeFaults} active fault bit(s)` : 'Envelope ceiling active';
    healthToneClass = 'border-[#FFC24B]/55 bg-[#FFC24B]/14 text-[#FFC24B]';
    HealthIcon = ShieldAlert;
  } else if (isRealQnx) {
    healthTitle = 'System Healthy';
    healthSubtitle = 'All QNX safety systems operational';
    healthToneClass = 'border-[#00F5A0]/55 bg-[#00F5A0]/14 text-[#00F5A0] glow-ok';
    HealthIcon = CheckCircle2;
  } else {
    healthTitle = `Simulation Active (${hello.platform.sysname})`;
    healthSubtitle = 'Checks nominal · Host simulation';
    healthToneClass = 'border-[#FFC24B]/45 bg-[#FFC24B]/10 text-[#FFC24B]';
    HealthIcon = CheckCircle2;
  }

  // Honest Next Check / Lease Cadence readout
  let nextCheckValue = '—';
  let nextCheckCaption = 'Awaiting policy timer';
  if (state && policy && !stale) {
    if (state.gov.mode !== 'NORMAL' && latestModeEvent && policy.recover_ms > 0) {
      const elapsed = Math.max(0, state.t_ms - latestModeEvent.t_ms);
      const remainingMs = policy.recover_ms - (elapsed % policy.recover_ms);
      nextCheckValue = `in ${formatMsAsSeconds(remainingMs)}s`;
      nextCheckCaption = 'Next mode recovery check';
    } else {
      nextCheckValue = `${state.robot.lease_left_ms} ms`;
      nextCheckCaption = `Lease keepalive / ${policy.lease_ms} ms`;
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Top Mission Control Title & Honest Health / Next Check Cards */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-scifi text-[28px] font-bold leading-none text-ink-primary drop-shadow-[0_2px_18px_rgba(0,217,255,0.25)] sm:text-[32px]">
            Mission Control
          </h1>
          <p className="mt-1 text-xs font-medium tracking-wide text-ink-secondary">
            Monitor • Validate • Keep the World Safe
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* System Health Status Card */}
          <div
            data-testid="system-health-card"
            className={`flex items-center gap-3 rounded-xl border px-3.5 py-2 backdrop-blur-md transition-all ${healthToneClass}`}
          >
            <HealthIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-display text-xs font-bold leading-tight">{healthTitle}</div>
              <div className="text-[11px] opacity-85">{healthSubtitle}</div>
            </div>
          </div>

          {/* Next Check / Recovery Cadence Card */}
          <div
            data-testid="next-check-card"
            className="glass-panel flex items-center gap-3 rounded-xl px-3.5 py-2"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-qnx/35 bg-qnx/10 text-qnx">
              <Clock className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <div className="text-[11px] font-medium text-ink-secondary">
                Next Check <span className={`ml-1 font-mono font-bold text-ink-primary tabular-nums ${stale ? 'stale-value' : ''}`}>{nextCheckValue}</span>
              </div>
              <div className="font-mono text-[10px] text-ink-muted">{nextCheckCaption}</div>
            </div>
            <svg viewBox="0 0 42 20" className="hidden h-5 w-10 sm:block" aria-hidden="true">
              <path
                d="M1 11 H11 L15 4 L20 17 L25 7 L29 11 H41"
                fill="none"
                stroke="#00D9FF"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.85"
              />
            </svg>
          </div>

          <ModePill mode={state?.gov.mode} stale={stale && hasState} />
        </div>
      </div>

      {/* Main 3-Column Command Center Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(268px,24%)_1fr_minmax(268px,24%)] xl:grid-cols-[minmax(288px,23%)_1fr_minmax(288px,23%)]">
        <div className="min-w-0">
          <ErrorBoundary name="Decision Card">
            <DecisionCard />
          </ErrorBoundary>
        </div>

        <div className="min-w-0">
          <ErrorBoundary name="3D Digital Twin">
            <TwinViewport />
          </ErrorBoundary>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <ErrorBoundary name="Mode Ladder">
            <ModeLadder />
          </ErrorBoundary>
          <ErrorBoundary name="Governor Telemetry">
            <GovernorStatsPanel />
          </ErrorBoundary>
        </div>
      </div>

      {/* Bottom Row: Rules Checklist + Incident Timeline + TICKGUARD Safety Net Brand Card */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(290px,31%)_1fr] xl:grid-cols-[minmax(300px,28%)_1fr_minmax(250px,21%)]">
        <div className="min-w-0">
          <ErrorBoundary name="Rules Checklist">
            <RulesChecklistPanel />
          </ErrorBoundary>
        </div>

        <div className="min-w-0">
          <ErrorBoundary name="Decision Ribbon">
            <DecisionRibbon />
          </ErrorBoundary>
        </div>

        <div className="hidden min-w-0 xl:flex">
          <div className="glass-panel glow-live relative flex w-full flex-col justify-between overflow-hidden p-4">
            <img
              src={earthHorizonUrl}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover object-bottom opacity-65"
            />
            <div
              className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#040B1A]/92 via-[#061328]/78 to-[#040B1A]/45"
              aria-hidden="true"
            />
            <div className="relative z-10 flex items-start justify-between gap-2">
              <div>
                <div className="font-scifi text-2xl font-bold leading-none drop-shadow-[0_0_16px_rgba(0,217,255,0.5)]">
                  <span className="text-white">TICK</span>
                  <span className="brand-gradient">GUARD</span>
                </div>
                <div className="mt-1.5 text-sm font-semibold text-[#C8F3FF]">
                  AI with a Safety Net
                </div>
              </div>
              <TickguardShieldLogo size={46} />
            </div>
            <div className="relative z-10 mt-6 border-t border-hairline/70 pt-2.5 text-xs italic text-ink-secondary">
              Smarter Decisions. Safer World.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
