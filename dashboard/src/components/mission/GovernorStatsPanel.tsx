import { BarChart3, OctagonAlert, ShieldAlert, ShieldCheck } from 'lucide-react';
import { FAULT_BITS } from '@tickguard/protocol';
import { useLiveDisplaySnapshot } from '../../store/useTickguardStore.js';
import { Panel, Stat } from '../ui/index.js';

export function GovernorStatsPanel() {
  const { hello, state, latencyStats, decisionRates, stale } = useLiveDisplaySnapshot();
  const hasState = state !== null;
  const faultNames = hello?.faults ?? FAULT_BITS;

  const activeFaults: string[] = [];
  if (state) {
    for (let i = 0; i < faultNames.length; i++) {
      if ((state.faults & (1 << i)) !== 0) {
        activeFaults.push(faultNames[i]!);
      }
    }
  }

  const targetLabel = hello
    ? `measured on target · ${hello.platform.sysname} ${hello.platform.release}`
    : 'measured on target · —';

  const govAlive = state?.robot.governor_alive;

  return (
    <Panel
      title="Performance"
      subtitle={targetLabel}
      icon={<BarChart3 className="h-4 w-4" aria-hidden="true" />}
    >
      <div className="grid grid-cols-2 gap-2.5 pb-3">
        <div className="glass-card-inset p-2.5">
          <Stat
            label="Decision rate"
            value={decisionRates?.decisionsPerSec}
            unit="/s"
            decimals={1}
            accent="qnx"
            size="md"
            stale={stale && decisionRates !== null}
          />
        </div>
        <div className="glass-card-inset p-2.5">
          <Stat
            label="Reject rate"
            value={decisionRates?.rejectPct}
            unit="%"
            decimals={1}
            accent={decisionRates && decisionRates.rejectPct > 0 ? 'warn' : 'ok'}
            size="md"
            stale={stale && decisionRates !== null}
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 border-t border-hairline py-2.5">
        <Stat
          label="p50"
          value={latencyStats?.p50}
          unit="µs"
          decimals={2}
          accent="qnx"
          size="sm"
          stale={stale && latencyStats !== null}
        />
        <Stat
          label="p99"
          value={latencyStats?.p99}
          unit="µs"
          decimals={2}
          size="sm"
          stale={stale && latencyStats !== null}
        />
        <Stat
          label="max"
          value={latencyStats?.max}
          unit="µs"
          decimals={2}
          size="sm"
          stale={stale && latencyStats !== null}
        />
      </div>

      {/* Actuator Dead-Man System Health */}
      <div className="flex items-center justify-between border-t border-hairline py-2 text-xs">
        <span className="text-ink-secondary">System dead-man</span>
        {govAlive === 1 ? (
          <span
            data-testid="deadman-badge"
            className={`inline-flex items-center gap-1.5 font-mono font-semibold ${
              stale ? 'stale-value' : 'text-[#00F5A0]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>GOVERNOR ALIVE</span>
          </span>
        ) : govAlive === 0 ? (
          <span
            data-testid="deadman-badge"
            className={`inline-flex items-center gap-1.5 font-mono font-semibold ${
              stale ? 'stale-value' : 'text-[#FF6B85]'
            }`}
          >
            <OctagonAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>DEAD-MAN BRAKING</span>
          </span>
        ) : (
          <span className="font-mono text-ink-secondary">—</span>
        )}
      </div>

      {/* Restarts */}
      <div className="grid grid-cols-2 gap-3 border-t border-hairline py-2">
        <Stat
          label="AI restarts"
          value={state?.ai_restarts}
          decimals={0}
          size="sm"
          stale={stale && hasState}
        />
        <Stat
          label="Gov restarts"
          value={state?.gov_restarts}
          decimals={0}
          size="sm"
          stale={stale && hasState}
        />
      </div>

      {/* Active faults */}
      <div className="border-t border-hairline pt-2">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-secondary">
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Active faults</span>
        </div>
        {!hasState ? (
          <span className="font-mono text-xs text-ink-secondary">—</span>
        ) : activeFaults.length === 0 ? (
          <span className={`font-mono text-xs ${stale ? 'stale-value' : 'text-[#00F5A0]'}`}>none</span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {activeFaults.map((f) => (
              <span
                key={f}
                className={`rounded-md border border-[#FFC24B]/45 bg-[#FFC24B]/12 px-1.5 py-0.5 font-mono text-[11px] text-[#FFC24B] ${
                  stale ? 'stale-value' : ''
                }`}
              >
                {f}
              </span>
            ))}
          </div>
        )}
      </div>
    </Panel>
  );
}
