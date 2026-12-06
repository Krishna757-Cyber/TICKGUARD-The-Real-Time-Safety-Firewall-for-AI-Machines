import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  FileUp,
  RotateCcw,
  Scissors,
  ShieldAlert,
  Shuffle,
  Terminal,
} from 'lucide-react';
import { COMMAND_LIMITS, type DecisionEvent } from '@tickguard/protocol';
import { EmptyState, ErrorBoundary, Panel, Stat, VerdictBadge } from '../components/ui/index.js';
import { useLiveDisplaySnapshot, useTickguardStore } from '../store/useTickguardStore.js';
import {
  applyLocalTamper,
  parseEvidenceRecord,
  verifyEvidenceChain,
  type ChainVerifyResult,
  type ParsedEvidenceRecord,
  type TamperKind,
} from '../utils/chainVerifier.js';
import { exportHtml, exportJsonl } from '../utils/exportUtils.js';
import { buildReplaySessionFromParts, detectIncidents } from '../utils/incidentEngine.js';
import { auditDecisions } from '../utils/policyAudit.js';
import { buildEvidencePackHtml } from '../utils/reportExports.js';

const CLI_VERIFY_CMD = 'tickguard verify /tmp/tickguard_incidents.jsonl';
const ROW_HEIGHT_PX = 34;
const OVERSCAN_ROWS = 8;

export function EvidencePage() {
  const { isLive, stale, hello, chain } = useLiveDisplaySnapshot();
  const logFetchStatus = useTickguardStore((s) => s.logFetchStatus);
  const storeLogLines = useTickguardStore((s) => s.logLines);
  const logVersion = useTickguardStore((s) => s.logVersion);
  const logExpectedTotal = useTickguardStore((s) => s.logExpectedTotal);
  const requestTargetLog = useTickguardStore((s) => s.requestTargetLog);
  const stateRing = useTickguardStore((s) => s.stateRing);
  const eventRing = useTickguardStore((s) => s.eventRing);
  const faultLog = useTickguardStore((s) => s.faultLog);

  const [sourceLines, setSourceLines] = useState<string[]>([]);
  const [workingLines, setWorkingLines] = useState<string[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('—');
  const [tamperNotes, setTamperNotes] = useState<string[]>([]);

  const [verifying, setVerifying] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState<{ checked: number; total: number }>({
    checked: 0,
    total: 0,
  });
  const [verifyResult, setVerifyResult] = useState<ChainVerifyResult | null>(null);

  const [evFilter, setEvFilter] = useState<string>('all');
  const [verdictFilter, setVerdictFilter] = useState<string>('all');
  const [reasonFilter, setReasonFilter] = useState<string>('all');
  const [textFilter, setTextFilter] = useState<string>('');
  const [selectedRecord, setSelectedRecord] = useState<ParsedEvidenceRecord | null>(null);

  const [copiedCli, setCopiedCli] = useState(false);

  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(320);

  // Sync fetched target log lines into clean + working local copy once `get_log` finishes.
  useEffect(() => {
    void logVersion;
    if (logFetchStatus === 'done' && storeLogLines.length > 0) {
      const snap = [...storeLogLines];
      setSourceLines(snap);
      setWorkingLines(snap);
      setSourceLabel(`Target get_log (${snap.length} lines)`);
      setTamperNotes([]);
      setSelectedRecord(null);
    }
  }, [logFetchStatus, logVersion, storeLogLines]);

  // Run WebCrypto SHA-256 verification whenever `workingLines` changes.
  useEffect(() => {
    if (workingLines.length === 0) {
      setVerifyResult(null);
      setVerifyProgress({ checked: 0, total: 0 });
      return;
    }

    let cancelled = false;
    setVerifying(true);
    setVerifyProgress({ checked: 0, total: workingLines.length });

    void verifyEvidenceChain(workingLines, (checked, total) => {
      if (!cancelled) setVerifyProgress({ checked, total });
    }).then((res) => {
      if (!cancelled) {
        setVerifyResult(res);
        setVerifying(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [workingLines]);

  // Parse records once per working copy for filtering + virtualisation + decisions audit.
  const parsedRecords = useMemo(
    () => workingLines.map((line, i) => parseEvidenceRecord(line, i + 1)),
    [workingLines],
  );

  const filterChoices = useMemo(() => {
    const evs = new Set<string>();
    const reasons = new Set<string>();
    for (const r of parsedRecords) {
      evs.add(r.ev);
      if (r.reason) reasons.add(r.reason);
    }
    return {
      evs: [...evs].sort(),
      reasons: [...reasons].sort(),
    };
  }, [parsedRecords]);

  const filteredRecords = useMemo(() => {
    const needle = textFilter.trim().toLowerCase();
    return parsedRecords.filter((r) => {
      if (evFilter !== 'all' && r.ev !== evFilter) return false;
      if (verdictFilter !== 'all' && r.verdict !== verdictFilter) return false;
      if (reasonFilter !== 'all' && r.reason !== reasonFilter) return false;
      if (needle && !r.raw.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [parsedRecords, evFilter, verdictFilter, reasonFilter, textFilter]);

  useEffect(() => {
    const el = scrollBoxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height;
      if (h && h > 0) setViewportH(h);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [filteredRecords.length]);

  const totalHeight = filteredRecords.length * ROW_HEIGHT_PX;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT_PX) - OVERSCAN_ROWS);
  const visibleCount = Math.ceil(viewportH / ROW_HEIGHT_PX) + OVERSCAN_ROWS * 2;
  const endIndex = Math.min(filteredRecords.length, startIndex + visibleCount);
  const visibleSlice = filteredRecords.slice(startIndex, endIndex);

  const handleLoadLocalJsonl = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    setSourceLines(lines);
    setWorkingLines(lines);
    setSourceLabel(`Local file: ${file.name} (${lines.length} lines)`);
    setTamperNotes([]);
    setSelectedRecord(null);
  };

  const handleApplyTamper = (kind: TamperKind) => {
    const { tampered, description } = applyLocalTamper(workingLines, kind);
    setWorkingLines(tampered);
    setTamperNotes((prev) => [...prev, description]);
  };

  const handleRestoreUntouched = () => {
    setWorkingLines([...sourceLines]);
    setTamperNotes([]);
  };

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard.writeText(CLI_VERIFY_CMD);
      setCopiedCli(true);
      window.setTimeout(() => setCopiedCli(false), 1800);
    } catch {
      setCopiedCli(false);
    }
  };

  const handleExportEvidencePack = () => {
    // Prefer decisions extracted from the clean log; fall back to live eventRing if none.
    const logDecisions: DecisionEvent[] = [];
    for (const raw of sourceLines) {
      try {
        const obj = JSON.parse(raw) as Record<string, unknown>;
        if (obj['ev'] === 'decision') {
          logDecisions.push({ type: 'event', ...obj } as unknown as DecisionEvent);
        }
      } catch {
        // skip
      }
    }
    const decisions =
      logDecisions.length > 0
        ? logDecisions
        : eventRing.getAllEvents().filter((e): e is DecisionEvent => e.ev === 'decision');

    const audit = hello
      ? auditDecisions(decisions, hello.policy)
      : { total: 0, matches: 0, mismatches: 0, details: [] };

    const sessionForIncidents = buildReplaySessionFromParts(
      'evidence-pack',
      sourceLabel,
      'live',
      hello,
      stateRing.getAllStates(),
      eventRing.getAllEvents(),
      faultLog,
      chain,
    );
    const incidents = detectIncidents(sessionForIncidents);

    const html = buildEvidencePackHtml({
      hello,
      liveChain: chain,
      verifyResult,
      decisions,
      audit,
      incidents,
    });
    exportHtml('tickguard-evidence-pack.html', html);
  };

  const isLocalTampered = tamperNotes.length > 0;
  const fetchProgressPct =
    logExpectedTotal && logExpectedTotal > 0
      ? Math.min(100, Math.round((storeLogLines.length / logExpectedTotal) * 100))
      : logFetchStatus === 'done'
        ? 100
        : 0;
  const verifyProgressPct =
    verifyProgress.total > 0 ? Math.min(100, Math.round((verifyProgress.checked / verifyProgress.total) * 100)) : 0;

  // Head comparison explanation vs live `chain` frame
  let headComparison: { status: 'match' | 'newer' | 'differ' | 'none'; text: string } = {
    status: 'none',
    text: 'Awaiting both fetched log verification and live `chain` telemetry.',
  };
  if (verifyResult?.ok && chain) {
    if (verifyResult.head === chain.head) {
      headComparison = {
        status: 'match',
        text: `Verified log head matches live target chain head verbatim (${chain.count} records).`,
      };
    } else if (chain.count > verifyResult.records) {
      headComparison = {
        status: 'newer',
        text: `Live chain advanced (${chain.count} records vs ${verifyResult.records} in verified snapshot) because the target kept logging decisions after fetch.`,
      };
    } else {
      headComparison = {
        status: 'differ',
        text: `Loaded log head (${verifyResult.records} records) differs from connected live target head (${chain.count} records) — likely an archived or external JSONL file.`,
      };
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Header + Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-ink-primary">Evidence Vault</h1>
          <p className="text-xs text-ink-secondary">
            Tamper-evident SHA-256 hash chain verified in browser with <code>crypto.subtle</code> (PROTOCOL.md §4).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isLive || logFetchStatus === 'fetching'}
            onClick={() => requestTargetLog(COMMAND_LIMITS.LOG_MAX_MAX)}
            data-testid="fetch-log-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-qnx/60 bg-qnx/15 px-3 py-1.5 text-xs font-semibold text-qnx hover:bg-qnx/25 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {logFetchStatus === 'fetching'
                ? `Fetching (${storeLogLines.length})…`
                : `Fetch log (max ${COMMAND_LIMITS.LOG_MAX_MAX})`}
            </span>
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-hairline bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:border-qnx">
            <FileUp className="h-3.5 w-3.5 text-ai" aria-hidden="true" />
            <span>Load JSONL</span>
            <input
              type="file"
              accept=".jsonl,.ndjson,.txt"
              className="sr-only"
              data-testid="evidence-file-input"
              onChange={(e) => void handleLoadLocalJsonl(e.target.files?.[0] ?? null)}
            />
          </label>

          <button
            type="button"
            disabled={sourceLines.length === 0}
            onClick={() => exportJsonl('tickguard_incidents.jsonl', sourceLines)}
            data-testid="download-jsonl-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline bg-surface-2 px-2.5 py-1.5 text-xs font-medium text-ink-primary hover:border-qnx disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5 text-qnx" aria-hidden="true" />
            <span>Download JSONL</span>
          </button>

          <button
            type="button"
            onClick={handleExportEvidencePack}
            data-testid="export-evidence-pack-btn"
            className="inline-flex items-center gap-1.5 rounded-md border border-ai/55 bg-ai/15 px-3 py-1.5 text-xs font-semibold text-ai hover:bg-ai/25"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Evidence Pack</span>
          </button>
        </div>
      </div>

      {/* Top Row: Live Hash Chain vs Browser Verification + CLI */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <Panel title="Live Target Hash Chain" subtitle="Real-time `chain` telemetry (1 Hz)" glow={isLive ? 'live' : 'none'}>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <Stat
                  label="Live Chain Records"
                  value={chain?.count}
                  decimals={0}
                  accent="qnx"
                  stale={stale && chain !== null}
                />
                <Stat
                  label="Fetched Log Lines"
                  value={workingLines.length > 0 ? workingLines.length : undefined}
                  decimals={0}
                  accent="default"
                />
              </div>

              <div>
                <div className="text-[11px] uppercase tracking-wider text-ink-secondary">Live Target Head</div>
                <div
                  data-testid="live-chain-head"
                  className={`mt-1 break-all rounded border border-hairline bg-surface-1/70 p-2 font-mono text-[11px] ${
                    stale && chain ? 'stale-value' : 'text-qnx'
                  }`}
                >
                  {chain ? chain.head : '—'}
                </div>
              </div>

              {/* CLI verify command copy box */}
              <div className="rounded border border-hairline bg-surface-1/70 p-2">
                <div className="mb-1 flex items-center justify-between text-[11px] text-ink-secondary">
                  <span className="inline-flex items-center gap-1">
                    <Terminal className="h-3 w-3 text-qnx" aria-hidden="true" />
                    <span>Offline CLI Verify Command</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyCli()}
                    data-testid="copy-cli-btn"
                    className="inline-flex items-center gap-1 rounded border border-hairline bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-primary hover:border-qnx"
                  >
                    {copiedCli ? <Check className="h-3 w-3 text-[#34F5A1]" /> : <Copy className="h-3 w-3 text-qnx" />}
                    <span>{copiedCli ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <code className="block break-all font-mono text-[11px] text-ink-primary">{CLI_VERIFY_CMD}</code>
              </div>
            </div>
          </Panel>
        </div>

        <div className="lg:col-span-7">
          <ErrorBoundary name="In-Browser Chain Verification">
            <Panel
              title="In-Browser SHA-256 Chain Verification"
              subtitle={`Source: ${sourceLabel}`}
              glow={verifyResult ? (verifyResult.ok ? 'none' : 'alert') : 'none'}
            >
              <div className="space-y-3">
                {/* Fetch & verify progress bars */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="flex justify-between font-mono text-[11px] text-ink-secondary">
                      <span>Log stream ({logFetchStatus})</span>
                      <span>{storeLogLines.length} lines</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-1">
                      <div
                        className="h-full bg-ai transition-all duration-150"
                        style={{ width: `${logFetchStatus === 'fetching' ? 55 : fetchProgressPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between font-mono text-[11px] text-ink-secondary">
                      <span>crypto.subtle SHA-256 check</span>
                      <span>
                        {verifyProgress.checked}/{verifyProgress.total} ({verifyProgressPct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-1">
                      <div
                        className={`h-full transition-all duration-150 ${
                          verifyResult && !verifyResult.ok ? 'bg-[#FF3B5C]' : 'bg-[#34F5A1]'
                        }`}
                        style={{ width: `${verifyProgressPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Verification status readout */}
                {workingLines.length === 0 ? (
                  <EmptyState
                    icon={FileCheck2}
                    title="No evidence log loaded"
                    description="Click 'Fetch log (max 5000)' against a connected target or load docs/sample_evidence_log.jsonl locally."
                  />
                ) : verifying && !verifyResult ? (
                  <div className="rounded border border-hairline bg-surface-1/70 p-3 font-mono text-xs text-ink-secondary">
                    Computing SHA-256 hashes via WebCrypto...
                  </div>
                ) : verifyResult?.ok ? (
                  <div
                    data-testid="verify-result-ok"
                    className="space-y-2 rounded-lg border border-[#34F5A1]/45 bg-[#34F5A1]/10 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#34F5A1]">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>INTACT: {verifyResult.records} records verified · hash chain valid</span>
                      </span>
                    </div>
                    <div className="break-all font-mono text-[11px] text-ink-primary" data-testid="verified-chain-head">
                      Computed Head: {verifyResult.head}
                    </div>
                    <div
                      data-testid="head-comparison-note"
                      className="text-xs text-ink-secondary"
                    >
                      {headComparison.text}
                    </div>
                  </div>
                ) : verifyResult && !verifyResult.ok ? (
                  <div
                    data-testid="verify-result-failed"
                    className="space-y-1.5 rounded-lg border border-[#FF3B5C]/60 bg-[#FF3B5C]/15 p-3"
                  >
                    <div className="flex items-center gap-2 font-mono text-xs font-bold text-[#FF8599]">
                      <AlertOctagon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        TAMPER DETECTED — First broken line: #{verifyResult.badLine} ({verifyResult.kind})
                      </span>
                    </div>
                    <p className="text-xs text-ink-primary">{verifyResult.reason}</p>
                    {verifyResult.expectedPrev && verifyResult.actualPrev && (
                      <div className="space-y-0.5 font-mono text-[11px] text-ink-secondary">
                        <div className="break-all">Expected prev: {verifyResult.expectedPrev}</div>
                        <div className="break-all text-[#FF8599]">Line prev:     {verifyResult.actualPrev}</div>
                      </div>
                    )}
                    {verifyResult.expectedHash && verifyResult.actualHash && (
                      <div className="space-y-0.5 font-mono text-[11px] text-ink-secondary">
                        <div className="break-all">Recomputed SHA-256: {verifyResult.expectedHash}</div>
                        <div className="break-all text-[#FF8599]">Stored line hash:   {verifyResult.actualHash}</div>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </Panel>
          </ErrorBoundary>
        </div>
      </div>

      {/* Tamper Demo Panel */}
      <ErrorBoundary name="Local Tamper Demo">
        <Panel
          title="Interactive Tamper Demo"
          subtitle="Operates strictly on an in-browser local copy — the target's log is untouched"
          glow={isLocalTampered ? 'alert' : 'none'}
          actions={
            <span
              data-testid="local-copy-badge"
              className="rounded border border-[#FFC24B]/50 bg-[#FFC24B]/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#FFC24B]"
            >
              LOCAL COPY ONLY — TARGET LOG UNTOUCHED
            </span>
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={workingLines.length === 0}
                onClick={() => handleApplyTamper('flip_field')}
                data-testid="tamper-flip-btn"
                className="inline-flex items-center gap-1.5 rounded border border-[#FF3B5C]/45 bg-[#FF3B5C]/12 px-3 py-1.5 text-xs font-semibold text-[#FF8599] hover:bg-[#FF3B5C]/22 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Flip a field</span>
              </button>
              <button
                type="button"
                disabled={workingLines.length < 2}
                onClick={() => handleApplyTamper('delete_record')}
                data-testid="tamper-delete-btn"
                className="inline-flex items-center gap-1.5 rounded border border-[#FF8A3D]/45 bg-[#FF8A3D]/12 px-3 py-1.5 text-xs font-semibold text-[#FFAD70] hover:bg-[#FF8A3D]/22 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete a record</span>
              </button>
              <button
                type="button"
                disabled={workingLines.length < 2}
                onClick={() => handleApplyTamper('reorder_pair')}
                data-testid="tamper-reorder-btn"
                className="inline-flex items-center gap-1.5 rounded border border-[#FFC24B]/45 bg-[#FFC24B]/12 px-3 py-1.5 text-xs font-semibold text-[#FFC24B] hover:bg-[#FFC24B]/22 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reorder two records</span>
              </button>
            </div>

            <button
              type="button"
              disabled={!isLocalTampered}
              onClick={handleRestoreUntouched}
              data-testid="tamper-restore-btn"
              className="inline-flex items-center gap-1.5 rounded border border-qnx/45 bg-qnx/12 px-3 py-1.5 text-xs font-semibold text-qnx hover:bg-qnx/22 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Restore untouched copy</span>
            </button>
          </div>

          {tamperNotes.length > 0 && (
            <ul className="mt-2 space-y-1 font-mono text-[11px] text-[#FFAD70]" data-testid="tamper-notes">
              {tamperNotes.map((n, idx) => (
                <li key={idx}>• {n}</li>
              ))}
            </ul>
          )}
        </Panel>
      </ErrorBoundary>

      {/* Virtualised Evidence Log Explorer */}
      <ErrorBoundary name="Evidence Log Table">
        <Panel
          title="Evidence Log Explorer"
          subtitle={`Showing ${filteredRecords.length} of ${parsedRecords.length} records (virtualised view)`}
        >
          <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-4">
            <select
              aria-label="Filter by event kind"
              value={evFilter}
              onChange={(e) => setEvFilter(e.target.value)}
              className="rounded border border-hairline bg-surface-2 px-2 py-1 font-mono text-xs text-ink-primary"
            >
              <option value="all">ev: all ({parsedRecords.length})</option>
              {filterChoices.evs.map((ev) => (
                <option key={ev} value={ev}>
                  ev: {ev}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by verdict"
              value={verdictFilter}
              onChange={(e) => setVerdictFilter(e.target.value)}
              className="rounded border border-hairline bg-surface-2 px-2 py-1 font-mono text-xs text-ink-primary"
            >
              <option value="all">verdict: all</option>
              <option value="allow">allow</option>
              <option value="clamp">clamp</option>
              <option value="reject">reject</option>
            </select>

            <select
              aria-label="Filter by reason"
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
              className="rounded border border-hairline bg-surface-2 px-2 py-1 font-mono text-xs text-ink-primary"
            >
              <option value="all">reason: all</option>
              {filterChoices.reasons.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <input
              type="search"
              placeholder="Search JSONL..."
              value={textFilter}
              onChange={(e) => setTextFilter(e.target.value)}
              className="rounded border border-hairline bg-surface-2 px-2.5 py-1 font-mono text-xs text-ink-primary placeholder:text-ink-muted"
            />
          </div>

          {filteredRecords.length === 0 ? (
            <div className="py-8 text-center font-mono text-xs text-ink-secondary">
              No matching log records.
            </div>
          ) : (
            <div
              ref={scrollBoxRef}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              data-testid="evidence-log-scroller"
              className="relative h-80 overflow-y-auto rounded-lg border border-hairline bg-void"
            >
              <div style={{ height: `${totalHeight}px`, position: 'relative' }}>
                {visibleSlice.map((rec, offset) => {
                  const rowIndex = startIndex + offset;
                  const top = rowIndex * ROW_HEIGHT_PX;
                  const isBad = !verifyResult?.ok && verifyResult?.badLine === rec.lineNumber;
                  return (
                    <button
                      key={`${rec.lineNumber}-${rowIndex}`}
                      type="button"
                      onClick={() => setSelectedRecord(rec)}
                      style={{ top: `${top}px`, height: `${ROW_HEIGHT_PX}px` }}
                      className={`absolute left-0 right-0 flex items-center gap-3 border-b border-hairline/40 px-3 text-left font-mono text-[11px] hover:bg-surface-2/80 ${
                        isBad ? 'bg-[#FF3B5C]/18 text-[#FF8599]' : 'text-ink-primary'
                      }`}
                    >
                      <span className="w-10 shrink-0 text-ink-secondary tabular-nums">#{rec.lineNumber}</span>
                      <span className="w-24 shrink-0 text-ink-secondary tabular-nums">
                        {rec.t_ms !== null ? `${rec.t_ms.toFixed(1)}` : '—'}
                      </span>
                      <span className="w-28 shrink-0 font-semibold text-qnx">{rec.ev}</span>
                      <span className="w-20 shrink-0">
                        {rec.verdict ? <VerdictBadge verdict={rec.verdict} size="sm" /> : '—'}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-ink-secondary">{rec.reason ?? rec.raw}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {selectedRecord && (
            <div className="mt-2 rounded border border-hairline bg-surface-1/80 p-2.5 font-mono text-[11px] text-ink-secondary">
              <div className="mb-1 flex justify-between text-ink-primary">
                <span>Selected Raw JSONL Line #{selectedRecord.lineNumber}</span>
                <button
                  type="button"
                  onClick={() => setSelectedRecord(null)}
                  className="text-qnx hover:underline"
                >
                  Close
                </button>
              </div>
              <div className="break-all">{selectedRecord.raw}</div>
            </div>
          )}
        </Panel>
      </ErrorBoundary>
    </div>
  );
}
