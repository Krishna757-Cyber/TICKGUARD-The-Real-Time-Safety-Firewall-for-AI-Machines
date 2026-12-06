import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  FileCheck2,
  Flame,
  HelpCircle,
  History,
  Home,
  Palette,
  ShieldCheck,
} from 'lucide-react';
import { useTickguardStore } from '../store/useTickguardStore.js';
import { HelpModal } from './HelpModal.js';
import { StatusBar } from './StatusBar.js';
import {
  EarthHorizonBackdrop,
  Kbd,
  TelemetrySphereGraphic,
  ToastViewport,
} from './ui/index.js';

export const NAV_ITEMS = [
  { to: '/mission', label: 'Mission Control', shortcut: '1', Icon: Home },
  { to: '/analytics', label: 'Analytics', shortcut: '2', Icon: Activity },
  { to: '/chaos', label: 'Chaos Lab', shortcut: '3', Icon: Flame },
  { to: '/replay', label: 'Incident Replay', shortcut: '4', Icon: History },
  { to: '/evidence', label: 'Evidence', shortcut: '5', Icon: FileCheck2 },
  { to: '/proof', label: 'Proof', shortcut: '6', Icon: ShieldCheck },
] as const;

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function isInteractiveButtonTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest('button, a, input, select, textarea, [role="button"], [role="switch"]'));
}

export function Shell({ disableWsConnect = false }: { disableWsConnect?: boolean }) {
  const navigate = useNavigate();
  const [helpOpen, setHelpOpen] = useState(false);
  const toggleFreeze = useTickguardStore((s) => s.toggleFreeze);
  const connectWebSocket = useTickguardStore((s) => s.connectWebSocket);

  useEffect(() => {
    if (disableWsConnect) return;
    return connectWebSocket();
  }, [connectWebSocket, disableWsConnect]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;

      if (e.key >= '1' && e.key <= '6') {
        const idx = Number(e.key) - 1;
        const item = NAV_ITEMS[idx];
        if (item) {
          e.preventDefault();
          navigate(item.to);
        }
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setHelpOpen((prev) => !prev);
        return;
      }

      if (e.code === 'Space' && !isInteractiveButtonTarget(e.target)) {
        e.preventDefault();
        toggleFreeze();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate, toggleFreeze]);

  return (
    <div className="mission-grid relative flex min-h-screen w-full flex-col bg-void text-ink-primary">
      <EarthHorizonBackdrop />
      <div className="film-grain fixed inset-0 z-0" aria-hidden="true" />

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface-2 focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-qnx"
      >
        Skip to main content
      </a>

      {/* Full-width top header */}
      <StatusBar />

      {/* Responsive body: single responsive rail + main content (no duplicated nav links in DOM) */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1920px] flex-1 flex-col md:flex-row">
        <aside
          aria-label="Sidebar"
          className="flex w-full shrink-0 flex-row items-center justify-between gap-2 overflow-x-auto border-b border-hairline bg-surface-1/75 px-3 py-2 backdrop-blur-xl md:w-52 md:flex-col md:items-stretch md:justify-between md:gap-0 md:self-stretch md:overflow-visible md:border-b-0 md:border-r md:p-0"
        >
          <div className="flex flex-row items-center gap-2 md:block md:p-2.5">
            <div className="mb-1.5 hidden px-2 font-mono text-[10px] font-semibold uppercase tracking-widest text-ink-muted md:block">
              Command Modules
            </div>
            <nav aria-label="Primary navigation" className="flex flex-row items-center gap-1 md:flex-col md:items-stretch md:space-y-1">
              {NAV_ITEMS.map(({ to, label, shortcut, Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `group relative flex shrink-0 items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition-all duration-200 md:px-2.5 md:py-2 ${
                      isActive
                        ? 'nav-active-pill text-ink-primary'
                        : 'border border-transparent text-ink-secondary hover:border-hairline hover:bg-surface-2/80 hover:text-ink-primary'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute bottom-0 left-2 right-2 h-0.5 rounded-t-full bg-qnx shadow-[0_0_12px_#00D9FF] md:bottom-2 md:left-0 md:right-auto md:top-2 md:h-auto md:w-1 md:rounded-r-full"
                        />
                      )}
                      <span className="flex items-center gap-2.5">
                        <span
                          className={`flex h-6 w-6 items-center justify-center rounded-lg transition-colors ${
                            isActive
                              ? 'bg-qnx/20 text-qnx shadow-[0_0_14px_-2px_rgba(0,217,255,0.65)]'
                              : 'bg-surface-2/80 text-qnx/80 group-hover:text-qnx'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </span>
                        <span className={isActive ? 'font-semibold tracking-tight' : ''}>{label}</span>
                      </span>
                      <span className="hidden md:inline">
                        <Kbd>{shortcut}</Kbd>
                      </span>
                    </>
                  )}
                </NavLink>
              ))}
            </nav>

            <div className="my-2 hidden border-t border-hairline md:block" />

            <div className="flex flex-row items-center gap-1 md:block md:space-y-1">
              <NavLink
                to="/styleguide"
                className={({ isActive }) =>
                  `flex shrink-0 items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition-all ${
                    isActive
                      ? 'nav-active-pill text-ink-primary'
                      : 'border border-transparent text-ink-secondary hover:border-hairline hover:bg-surface-2/80 hover:text-ink-primary'
                  }`
                }
              >
                <span className="flex items-center gap-2">
                  <Palette className="h-3.5 w-3.5 text-ai" aria-hidden="true" />
                  <span>Styleguide</span>
                </span>
              </NavLink>

              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="flex shrink-0 items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-surface-2/80 hover:text-ink-primary md:w-full"
              >
                <span className="flex items-center gap-2">
                  <HelpCircle className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
                  <span className="hidden md:inline">Shortcuts</span>
                </span>
                <Kbd>?</Kbd>
              </button>
            </div>

            {/* Bottom sidebar telemetry badges stacked cleanly right below links with zero scroll */}
            <div className="mt-3 hidden space-y-2 border-t border-hairline pt-2.5 md:block">
              <div className="glass-card-inset p-2 text-[11px] leading-relaxed">
                <div className="flex items-center gap-2 text-ink-secondary">
                  <span className="inline-block h-2 w-2 rounded-full bg-ai shadow-[0_0_8px_#A78BFA]" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold text-ai">Violet</strong> = AI proposed
                  </span>
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-ink-secondary">
                  <span className="inline-block h-2 w-2 rounded-full bg-qnx shadow-[0_0_8px_#00D9FF]" aria-hidden="true" />
                  <span>
                    <strong className="font-semibold text-qnx">Cyan</strong> = QNX decided
                  </span>
                </div>
              </div>

              <div className="relative overflow-hidden rounded-xl border border-qnx/30 bg-gradient-to-b from-[#07142B]/95 via-[#040B1A]/95 to-[#061830]/95 shadow-[0_0_24px_-8px_rgba(0,217,255,0.4),inset_0_1px_0_rgba(125,232,255,0.28)]">
                <TelemetrySphereGraphic />
                <div className="relative z-10 -mt-[70px] px-3 pb-3.5 text-left">
                  <div className="font-display text-[22px] font-bold leading-none tracking-tight text-ok drop-shadow-[0_0_12px_rgba(0,245,160,0.45)]">
                    275M+
                  </div>
                  <div className="mt-1 text-[11px] font-medium leading-tight text-ink-primary/95">
                    Vehicles Powered
                    <br />
                    by QNX
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* Main workspace content */}
        <main id="main-content" className="min-w-0 flex-1 p-3.5 lg:p-4">
          <Outlet />
        </main>
      </div>

      <ToastViewport />
      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
