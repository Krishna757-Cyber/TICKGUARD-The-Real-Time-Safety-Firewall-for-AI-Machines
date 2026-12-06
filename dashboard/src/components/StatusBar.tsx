import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  Award,
  Link2,
  PauseCircle,
  Play,
  Radio,
  ShieldAlert,
  UserCheck,
  WifiOff,
} from 'lucide-react';
import { formatMsAsSeconds, formatRelativeAgeMs, formatUptimeMs, popcount32 } from '../store/selectors.js';
import { useLiveDisplaySnapshot, useTickguardStore } from '../store/useTickguardStore.js';
import { Kbd, ModePill, TickguardShieldLogo } from './ui/index.js';

export function StatusBar() {
  const wsConnected = useTickguardStore((s) => s.wsConnected);
  const wsRetryInMs = useTickguardStore((s) => s.wsRetryInMs);
  const bridgeConnected = useTickguardStore((s) => s.bridgeConnected);
  const bridgeRetryInMs = useTickguardStore((s) => s.bridgeRetryInMs);
  const lastLiveRxWallMs = useTickguardStore((s) => s.lastLiveRxWallMs);
  const malformedCount = useTickguardStore((s) => s.malformedCount);
  const lostCount = useTickguardStore((s) => s.lostCount);
  const toggleFreeze = useTickguardStore((s) => s.toggleFreeze);

  const { isLive, stale, viewFrozen, hello, state, chain } = useLiveDisplaySnapshot();
  const [nowWallMs, setNowWallMs] = useState(() => Date.now());

  useEffect(() => {
    if (isLive) return;
    setNowWallMs(Date.now());
    const id = window.setInterval(() => setNowWallMs(Date.now()), 200);
    return () => window.clearInterval(id);
  }, [isLive]);

  const showNonQnxBanner = hello !== null && hello.platform.sysname !== 'QNX';
  const isRealQnx = hello !== null && hello.platform.sysname === 'QNX';
  const platformLabel = hello
    ? `${hello.platform.sysname} ${hello.platform.release} · ${hello.platform.machine} · ${hello.platform.node}`
    : '—';

  const hasState = state !== null;
  const hasChain = chain !== null;
  const activeFaults = hasState ? popcount32(state.faults) : null;
  const retryMs = !wsConnected ? wsRetryInMs : bridgeRetryInMs;
  const lastAgeMs = lastLiveRxWallMs !== null ? Math.max(0, nowWallMs - lastLiveRxWallMs) : null;

  const qnxVer = isRealQnx ? hello.platform.release.split('.').slice(0, 2).join('.') : '';
  const provenanceLabel = !hello
    ? isLive
      ? 'AWAITING HELLO'
      : bridgeConnected
        ? 'TARGET HANDSHAKE'
        : 'TARGET OFFLINE'
    : isRealQnx
      ? isLive
        ? `QNX ${qnxVer} CONNECTED`
        : `QNX ${qnxVer} DISCONNECTED`
      : `HOST SIMULATION • ${hello.platform.sysname.toUpperCase()}`;

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-hairline bg-[#030916]/85 backdrop-blur-xl">
      {showNonQnxBanner && (
        <div
          role="status"
          aria-live="polite"
          data-testid="host-sim-banner"
          className="flex items-center justify-center gap-2.5 border-b border-[#FF3B5C]/45 bg-gradient-to-r from-[#FF3B5C]/15 via-[#FF3B5C]/22 to-[#FF3B5C]/15 px-4 py-1 text-xs font-semibold tracking-wide text-[#FF92A5]"
        >
          <AlertOctagon className="h-3.5 w-3.5 shrink-0 text-[#FF3B5C]" aria-hidden="true" />
          <span>NOT RUNNING ON QNX — HOST SIMULATION</span>
          <span className="hidden font-mono text-[11px] text-[#FFB8C5] sm:inline">
            (platform sysname: {hello.platform.sysname})
          </span>
        </div>
      )}

      <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-2 px-3 py-2 xl:flex-nowrap">
        {/* Left: Shield Logo + Stylized Sci-Fi Wordmark + Subtitle */}
        <div className="flex shrink-0 items-center gap-2.5">
          <TickguardShieldLogo size={38} />
          <div className="min-w-0">
            <div className="font-scifi text-xl font-bold leading-none drop-shadow-[0_0_16px_rgba(0,217,255,0.45)]">
              <span className="text-white">TICK</span>
              <span className="brand-gradient">GUARD</span>
            </div>
            <div className="mt-1 hidden text-[10px] font-medium tracking-wide text-ink-secondary xl:block">
              Real-Time Safety Firewall for AI Machines
            </div>
          </div>
        </div>

        {/* Center: Floating sapphire status capsule */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-hairline bg-surface-2/85 px-2 py-1 shadow-[inset_0_1px_0_rgba(244,248,255,0.08),0_10px_30px_-14px_rgba(0,140,255,0.35)]">
          {/* Connectivity pill */}
          {isLive ? (
            <div
              data-testid="link-pill"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#00F5A0]/45 bg-[#00F5A0]/12 px-2 py-0.5 text-[11px] font-semibold text-[#00F5A0]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#00F5A0] shadow-[0_0_8px_#00F5A0]" aria-hidden="true" />
              <Radio className="h-3 w-3" aria-hidden="true" />
              <span className="font-mono">LIVE</span>
            </div>
          ) : (
            <div
              data-testid="link-pill"
              role="status"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#FF3B5C]/55 bg-[#FF3B5C]/15 px-2 py-0.5 text-[11px] font-semibold text-[#FF8599] glow-alert"
            >
              <WifiOff className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="font-mono">LINK LOST</span>
              <span className="font-mono text-[10px] text-[#FFB3C0] tabular-nums">
                {retryMs > 0 ? `retry ${formatMsAsSeconds(retryMs)}s` : 'reconnecting'}
              </span>
              {lastAgeMs !== null && (
                <span className="hidden border-l border-[#FF3B5C]/35 pl-1.5 font-mono text-[10px] text-[#FFB3C0] tabular-nums 2xl:inline">
                  stale {formatRelativeAgeMs(lastAgeMs)} ago
                </span>
              )}
            </div>
          )}

          {/* Honest Runtime Provenance Pill */}
          <div
            data-testid="provenance-pill"
            className={`hidden items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[10px] font-semibold 2xl:inline-flex ${
              isRealQnx && isLive
                ? 'border-[#00F5A0]/40 bg-[#00F5A0]/10 text-[#00F5A0]'
                : hello !== null && !isRealQnx
                  ? 'border-[#FFC24B]/45 bg-[#FFC24B]/10 text-[#FFC24B]'
                  : 'border-hairline bg-surface-1/80 text-ink-secondary'
            }`}
          >
            <span>{provenanceLabel}</span>
          </div>

          {/* Detailed Target Platform Badge */}
          <div
            title={platformLabel}
            className="flex max-w-[190px] items-center gap-1 rounded-lg border border-hairline bg-surface-1/75 px-2 py-0.5 text-[11px] 2xl:max-w-[235px]"
          >
            <span className="shrink-0 text-ink-secondary">Target</span>
            <span
              data-testid="platform-badge"
              className={`truncate font-mono font-medium ${isRealQnx ? 'text-qnx' : 'text-ink-primary'}`}
            >
              {platformLabel}
            </span>
          </div>

          {/* Uptime */}
          <div className="flex items-center gap-1 border-l border-hairline pl-2 text-[11px]">
            <span className="text-ink-secondary">Uptime</span>
            <span
              data-testid="uptime-value"
              className={`font-mono font-semibold tabular-nums ${
                stale && hasState ? 'stale-value' : 'text-ink-primary'
              }`}
            >
              {formatUptimeMs(state?.t_ms)}
            </span>
          </div>

          {/* Mode */}
          <div className="flex items-center gap-1 border-l border-hairline pl-2 text-[11px]">
            <ModePill mode={state?.gov.mode} stale={stale && hasState} size="sm" />
          </div>

          {/* Active faults */}
          <div className="flex items-center gap-1 border-l border-hairline pl-2 text-[11px]">
            <ShieldAlert className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
            <span className="hidden text-ink-secondary lg:inline">Faults</span>
            <span
              data-testid="fault-count"
              className={`font-mono font-semibold tabular-nums ${
                stale && hasState
                  ? 'stale-value'
                  : activeFaults !== null && activeFaults > 0
                    ? 'text-[#FF6B85]'
                    : 'text-[#00F5A0]'
              }`}
            >
              {activeFaults !== null ? activeFaults : '—'}
            </span>
          </div>

          {/* Chain status */}
          <div className="hidden items-center gap-1 border-l border-hairline pl-2 text-[11px] lg:flex">
            <Link2 className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span className="text-ink-secondary">Chain</span>
            <span
              data-testid="chain-status"
              className={`font-mono font-medium tabular-nums ${
                stale && hasChain ? 'stale-value' : 'text-ink-primary'
              }`}
            >
              {hasChain ? `${chain.count} · ${chain.head.slice(0, 8)}…` : '—'}
            </span>
          </div>

          {viewFrozen && (
            <button
              type="button"
              onClick={toggleFreeze}
              data-testid="frozen-badge"
              className="inline-flex items-center gap-1.5 rounded-lg border border-qnx/55 bg-qnx/14 px-2 py-0.5 text-[11px] font-semibold text-qnx hover:bg-qnx/22"
            >
              <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="font-mono">FROZEN VIEW</span>
              <Play className="h-3 w-3" aria-hidden="true" />
              <span className="sr-only">Resume live view</span>
            </button>
          )}
        </div>

        {/* Right: Freeze shortcut + Global Hackathon Context + Operator Indicator */}
        <div className="hidden shrink-0 items-center gap-2 xl:flex">
          {(lostCount > 0 || malformedCount > 0) && (
            <div className="flex items-center gap-1.5 rounded-lg border border-[#FFC24B]/45 bg-[#FFC24B]/10 px-2 py-0.5 font-mono text-[10px] text-[#FFC24B] tabular-nums">
              {lostCount > 0 && <span>lost:{lostCount}</span>}
              {malformedCount > 0 && <span>malformed:{malformedCount}</span>}
            </div>
          )}

          <button
            type="button"
            onClick={toggleFreeze}
            title="Pause/resume live view freeze (Space)"
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface-2/85 px-2 py-1 text-[11px] text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink-primary"
          >
            <span>{viewFrozen ? 'Resume' : 'Freeze'}</span>
            <Kbd>Space</Kbd>
          </button>

          <div className="flex items-center gap-2 rounded-xl border border-hairline bg-surface-2/70 px-2.5 py-1">
            <div className="hidden text-right leading-tight 2xl:block">
              <div className="flex items-center justify-end gap-1 text-[11px] font-semibold text-ink-primary">
                <Award className="h-3 w-3 text-qnx" aria-hidden="true" />
                <span>Global Hackathon</span>
              </div>
              <div className="text-[10px] text-ink-secondary">QNX SDP 8.0</div>
            </div>
            <Award className="h-3.5 w-3.5 text-qnx 2xl:hidden" aria-hidden="true" />
            <div
              className="flex h-7 w-7 items-center justify-center rounded-full border border-qnx/40 bg-qnx/12 text-qnx shadow-[0_0_14px_-4px_rgba(0,217,255,0.5)]"
              aria-hidden="true"
            >
              <UserCheck className="h-3.5 w-3.5" />
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
