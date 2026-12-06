import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ClipboardCheck, XCircle } from 'lucide-react';
import { useLiveDisplaySnapshot } from '../../store/useTickguardStore.js';
import { Panel } from '../ui/index.js';
import { deriveDecisionRules, deriveLeaseRule } from './DecisionCard.js';

export function RulesChecklistPanel() {
  const { hello, state, latestDecision, stale } = useLiveDisplaySnapshot();
  const policy = hello?.policy ?? null;

  const rows = useMemo(() => {
    if (!latestDecision || !policy) return null;
    const base = deriveDecisionRules(latestDecision, policy);
    const leaseRow = deriveLeaseRule(state, policy);
    return leaseRow ? [...base, leaseRow] : base;
  }, [latestDecision, state, policy]);

  const prevPassRef = useRef<Record<string, boolean>>({});
  const [changedIds, setChangedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!rows) return;
    const changed: Record<string, boolean> = {};
    const nextMap: Record<string, boolean> = {};
    let anyChanged = false;
    for (const r of rows) {
      nextMap[r.id] = r.passed;
      if (prevPassRef.current[r.id] !== undefined && prevPassRef.current[r.id] !== r.passed) {
        changed[r.id] = true;
        anyChanged = true;
      }
    }
    prevPassRef.current = nextMap;
    if (anyChanged) {
      setChangedIds(changed);
      const timer = window.setTimeout(() => setChangedIds({}), 260);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [rows, latestDecision?.n]);

  const passCount = rows ? rows.filter((r) => r.passed).length : 0;
  const totalCount = rows ? rows.length : 0;
  const allPassed = Boolean(rows && passCount === totalCount);

  return (
    <Panel
      title="Rules Checklist"
      subtitle="Real-time deterministic boundary validation"
      icon={<ClipboardCheck className="h-4 w-4" aria-hidden="true" />}
      glow={rows && !stale ? (allPassed ? 'ok' : 'alert') : 'none'}
      actions={
        rows ? (
          <span
            className={`rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
              stale
                ? 'border-hairline bg-surface-2 stale-value'
                : allPassed
                  ? 'border-[#00F5A0]/45 bg-[#00F5A0]/12 text-[#00F5A0]'
                  : 'border-[#FF3B5C]/50 bg-[#FF3B5C]/15 text-[#FF6B85]'
            }`}
          >
            {passCount}/{totalCount} PASS
          </span>
        ) : undefined
      }
    >
      {rows ? (
        <ul className="space-y-1.5" data-testid="rules-checklist">
          {rows.map((r) => {
            const flashed = Boolean(changedIds[r.id]);
            return (
              <li
                key={r.id}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition-colors duration-200 ${
                  flashed
                    ? 'border-qnx/45 bg-qnx/15'
                    : r.passed || stale
                      ? 'border-hairline/70 bg-surface-1/65'
                      : 'border-[#FF3B5C]/35 bg-[#FF3B5C]/10'
                }`}
              >
                <span className="flex items-center gap-2 text-ink-primary">
                  {r.passed ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#00F5A0]" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-4 w-4 shrink-0 text-[#FF6B85]" aria-hidden="true" />
                  )}
                  <span className="font-medium">{r.label}</span>
                </span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    stale ? 'stale-value' : r.passed ? 'text-ink-primary' : 'font-semibold text-[#FF8599]'
                  }`}
                >
                  {r.valueText}{' '}
                  <span className="text-ink-secondary">{r.limitText.startsWith('/') ? r.limitText : `/ ${r.limitText}`}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div
          data-testid="rules-checklist"
          className="glass-card-inset flex min-h-[120px] items-center justify-center text-xs text-ink-secondary"
        >
          — Awaiting decision telemetry
        </div>
      )}
    </Panel>
  );
}
