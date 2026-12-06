import { ShieldCheck } from 'lucide-react';
import { EmptyState, Panel } from '../components/ui/index.js';
import { useLiveDisplaySnapshot } from '../store/useTickguardStore.js';

export function ProofPage() {
  const { hello, isLive } = useLiveDisplaySnapshot();
  const isQnx = hello?.platform.sysname === 'QNX';

  return (
    <div className="grid grid-cols-12 gap-3">
      <div className="col-span-12">
        <h1 className="font-display text-lg font-bold text-ink-primary">QNX Proof</h1>
        <p className="text-xs text-ink-secondary">
          Live target `uname()` identity and QNX SDP 8.0 primitive mapping — never simulated or fabricated.
        </p>
      </div>

      <div className="col-span-12 md:col-span-6">
        <Panel title="Connected Target `uname()`" glow={isQnx && isLive ? 'live' : 'none'}>
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-ink-secondary">sysname</dt>
              <dd className={`mt-0.5 font-mono font-semibold ${isQnx ? 'text-qnx' : 'text-ink-primary'}`}>
                {hello?.platform.sysname ?? '—'}
              </dd>
            </div>
            <div>
              <dt className="text-ink-secondary">release</dt>
              <dd className="mt-0.5 font-mono text-ink-primary">{hello?.platform.release ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-ink-secondary">machine</dt>
              <dd className="mt-0.5 font-mono text-ink-primary">{hello?.platform.machine ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-ink-secondary">node</dt>
              <dd className="mt-0.5 font-mono text-ink-primary">{hello?.platform.node ?? '—'}</dd>
            </div>
          </dl>
        </Panel>
      </div>

      <div className="col-span-12 md:col-span-6">
        <Panel title="QNX Evidence Artifacts">
          <EmptyState
            icon={ShieldCheck}
            title={isQnx ? 'Running on QNX target' : 'Awaiting real QNX target'}
            description="QNX primitives (`name_attach`, `MsgSend/Receive/Reply`, `MsgSendPulse`, `SCHED_FIFO`, `ClockCycles()`, `mlockall`) and captured `docs/qnx-evidence/` output link here."
          />
        </Panel>
      </div>
    </div>
  );
}
