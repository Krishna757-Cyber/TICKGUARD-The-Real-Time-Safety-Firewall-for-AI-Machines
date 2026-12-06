import { useState } from 'react';
import { Bell, Bomb, Compass } from 'lucide-react';
import { REASON_TEXT, type Mode, type Reason, type Verdict } from '@tickguard/protocol';
import {
  EmptyState,
  ErrorBoundary,
  Gauge,
  Kbd,
  ModePill,
  Panel,
  ReasonChip,
  Skeleton,
  Sparkline,
  Stat,
  VerdictBadge,
} from '../components/ui/index.js';
import { useTickguardStore } from '../store/useTickguardStore.js';

function CrashableWidget({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Simulated widget render error');
  }
  return (
    <p className="text-xs text-ink-secondary">
      Widget is healthy and isolated inside an <code className="font-mono text-qnx">ErrorBoundary</code>.
    </p>
  );
}

const MODES: Mode[] = ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'];
const VERDICTS: Verdict[] = ['allow', 'clamp', 'reject'];
const SAMPLE_REASONS: Reason[] = [
  'fresh_and_clear',
  'clamped_by_stopping_envelope',
  'command_expired',
  'obstacle_inside_stopping_envelope',
];

export function StyleguidePage() {
  const pushToast = useTickguardStore((s) => s.pushToast);
  const [crash, setCrash] = useState(false);

  return (
    <div className="grid grid-cols-12 gap-3">
      <div className="col-span-12">
        <h1 className="font-display text-lg font-bold text-ink-primary">
          TICKGUARD Design System — Styleguide
        </h1>
        <p className="text-xs text-ink-secondary">
          OLED mission control tokens, typography, authority color rule, and UI primitives. (Static component specimens.)
        </p>
      </div>

      {/* Tokens & Color Authority */}
      <div className="col-span-12 lg:col-span-6">
        <Panel title="Color Authority & Surfaces" subtitle="Violet = AI proposed · Cyan = QNX decided">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              { name: 'void', hex: '#04060A', cls: 'bg-[#04060A] border border-hairline' },
              { name: 'surface-1', hex: '#0A0F16', cls: 'bg-[#0A0F16] border border-hairline' },
              { name: 'surface-2', hex: '#101824', cls: 'bg-[#101824] border border-hairline' },
              { name: 'QNX cyan', hex: '#2DE2E6', cls: 'bg-[#2DE2E6]' },
              { name: 'AI violet', hex: '#A78BFA', cls: 'bg-[#A78BFA]' },
              { name: 'NORMAL', hex: '#34F5A1', cls: 'bg-[#34F5A1]' },
              { name: 'CAUTION', hex: '#FFC24B', cls: 'bg-[#FFC24B]' },
              { name: 'STOP', hex: '#FF3B5C', cls: 'bg-[#FF3B5C]' },
            ].map((swatch) => (
              <div key={swatch.name} className="rounded-lg border border-hairline bg-surface-1 p-2">
                <div className={`h-7 w-full rounded ${swatch.cls}`} />
                <div className="mt-1.5 text-xs font-medium text-ink-primary">{swatch.name}</div>
                <div className="font-mono text-[11px] text-ink-secondary">{swatch.hex}</div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Typography */}
      <div className="col-span-12 lg:col-span-6">
        <Panel title="Typography & Tabular Numerals" subtitle="Self-hosted @fontsource families">
          <div className="space-y-2.5 text-xs">
            <div>
              <div className="text-ink-secondary">Display — Space Grotesk</div>
              <div className="font-display text-xl font-bold text-ink-primary">
                Temporal Command Leasing
              </div>
            </div>
            <div>
              <div className="text-ink-secondary">UI — Inter</div>
              <div className="font-sans text-sm text-ink-primary">
                Independent stopping envelope computed every 10 ms on QNX 8.0.
              </div>
            </div>
            <div>
              <div className="text-ink-secondary">Numbers — JetBrains Mono (tabular-nums)</div>
              <div className="font-mono text-base text-qnx tabular-nums">
                42.0 Hz · 99.4 % · 14.20 µs · 00:14:18.0
              </div>
            </div>
          </div>
        </Panel>
      </div>

      {/* Stat variants */}
      <div className="col-span-12 lg:col-span-6">
        <Panel title="Stat Primitive" subtitle="Live, AI vs QNX, missing (—), and stale (LINK LOST)">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="AI Proposed" value={48.4} unit="%" accent="ai" decimals={1} />
            <Stat label="QNX Cap" value={36.2} unit="%" accent="qnx" decimals={1} />
            <Stat label="Missing" value={null} unit="%" decimals={1} />
            <Stat label="Stale" value={41.8} unit="%" decimals={1} stale />
          </div>
        </Panel>
      </div>

      {/* ModePills & VerdictBadges */}
      <div className="col-span-12 lg:col-span-6">
        <Panel title="ModePill & VerdictBadge" subtitle="Color paired with icon + text">
          <div className="flex flex-wrap gap-2">
            {MODES.map((m) => (
              <ModePill key={m} mode={m} />
            ))}
            <ModePill mode={null} />
            <ModePill mode="NORMAL" stale />
          </div>
          <div className="mt-3 flex flex-wrap gap-2 border-t border-hairline pt-3">
            {VERDICTS.map((v) => (
              <VerdictBadge key={v} verdict={v} />
            ))}
            <VerdictBadge verdict="clamp" stale />
          </div>
        </Panel>
      </div>

      {/* ReasonChips */}
      <div className="col-span-12 lg:col-span-6">
        <Panel title="ReasonChip Tooltips" subtitle={`Focus or hover for REASON_TEXT (${Object.keys(REASON_TEXT).length} defined)`}>
          <div className="flex flex-wrap gap-2">
            {SAMPLE_REASONS.map((r) => (
              <ReasonChip key={r} reason={r} />
            ))}
          </div>
        </Panel>
      </div>

      {/* Gauge + Sparkline */}
      <div className="col-span-12 lg:col-span-6">
        <Panel title="Gauge & Sparkline">
          <div className="flex flex-wrap items-center gap-6">
            <Gauge label="Throttle Ratio" value={62} max={100} unit="%" markerValue={85} decimals={0} />
            <Gauge label="Unavailable" value={null} max={100} unit="%" decimals={0} />
            <div className="min-w-[200px] flex-1 space-y-2">
              <Sparkline
                data={[22, 35, 55, 72, 85, 80, 68, 52, 40, 18]}
                label="Sample trace"
                color="var(--color-qnx)"
                threshold={75}
              />
              <div className="flex items-center gap-2 text-xs text-ink-secondary">
                <span>Shortcuts:</span>
                <Kbd>1</Kbd>
                <Kbd>6</Kbd>
                <Kbd>Space</Kbd>
                <Kbd>?</Kbd>
              </div>
            </div>
          </div>
        </Panel>
      </div>

      {/* Toast, Skeleton, EmptyState, ErrorBoundary */}
      <div className="col-span-12 lg:col-span-6">
        <Panel
          title="Toast, Skeleton & EmptyState"
          actions={
            <button
              type="button"
              onClick={() =>
                pushToast({
                  kind: 'info',
                  title: 'Sample toast notification',
                  detail: 'Dismisses automatically or via close button.',
                })
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-qnx/40 bg-qnx/10 px-2.5 py-1 text-xs font-medium text-qnx hover:bg-qnx/20"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Trigger Toast</span>
            </button>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <Skeleton className="h-6" />
              <Skeleton className="h-6" />
              <Skeleton className="h-6" />
            </div>
            <EmptyState
              icon={Compass}
              title="Empty state specimen"
              description="Calm mission-control empty state shown before a stream or log is loaded."
            />
          </div>
        </Panel>
      </div>

      <div className="col-span-12 lg:col-span-6">
        <Panel
          title="ErrorBoundary Isolation"
          actions={
            <button
              type="button"
              onClick={() => setCrash((c) => !c)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#FF3B5C]/45 bg-[#FF3B5C]/12 px-2.5 py-1 text-xs font-medium text-[#FF8599] hover:bg-[#FF3B5C]/20"
            >
              <Bomb className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{crash ? 'Clear crash flag' : 'Crash widget'}</span>
            </button>
          }
        >
          <ErrorBoundary name="Specimen Widget">
            <CrashableWidget shouldThrow={crash} />
          </ErrorBoundary>
        </Panel>
      </div>
    </div>
  );
}
