import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { DecisionEvent, Policy } from '@tickguard/protocol';
import { useTickguardStore } from '../src/store/useTickguardStore.js';
import { applyLocalTamper, verifyEvidenceChain } from '../src/utils/chainVerifier.js';
import {
  buildWhyDecisionContext,
  detectIncidents,
  getReplayFrameAtTime,
  parseNdjsonSessionText,
} from '../src/utils/incidentEngine.js';
import { auditDecisions } from '../src/utils/policyAudit.js';
import { buildEvidencePackHtml, buildIncidentReportHtml } from '../src/utils/reportExports.js';

const REPO_ROOT = path.resolve(__dirname, '../..');
const SAMPLE_CAPTURE = fs.readFileSync(path.join(REPO_ROOT, 'docs/sample_capture.ndjson'), 'utf8');
const SAMPLE_EVIDENCE = fs.readFileSync(path.join(REPO_ROOT, 'docs/sample_evidence_log.jsonl'), 'utf8');

describe('Independent policy audit (tg_evaluate re-derivation)', () => {
  it('re-derives all 588 real decisions in docs/sample_capture.ndjson with 0 mismatches', () => {
    const session = parseNdjsonSessionText('sample_capture', 'sample_capture.ndjson', 'file', SAMPLE_CAPTURE);
    expect(session.hello).not.toBeNull();
    expect(session.decisions.length).toBe(588);

    const summary = auditDecisions(session.decisions, session.hello!.policy);
    expect(summary.total).toBe(588);
    expect(summary.details).toEqual([]);
    expect(summary.mismatches).toBe(0);
    expect(summary.matches).toBe(588);
  });

  it('re-derives every decision inside docs/sample_evidence_log.jsonl with 0 mismatches', () => {
    const session = parseNdjsonSessionText('sample_capture', 'sample_capture.ndjson', 'file', SAMPLE_CAPTURE);
    const policy: Policy = session.hello!.policy;
    const evidenceDecisions: DecisionEvent[] = [];

    for (const raw of SAMPLE_EVIDENCE.split(/\r?\n/)) {
      if (!raw.trim()) continue;
      const obj = JSON.parse(raw) as Record<string, unknown>;
      if (obj['ev'] === 'decision') {
        evidenceDecisions.push({ type: 'event', ...obj } as unknown as DecisionEvent);
      }
    }

    expect(evidenceDecisions.length).toBeGreaterThan(100);
    const summary = auditDecisions(evidenceDecisions, policy);
    expect(summary.details).toEqual([]);
    expect(summary.mismatches).toBe(0);
  });
});

describe('In-browser SHA-256 hash chain verifier & local tamper detection', () => {
  it('verifies docs/sample_evidence_log.jsonl in browser WebCrypto (200 records, exact head)', async () => {
    let lastProgress = 0;
    const res = await verifyEvidenceChain(SAMPLE_EVIDENCE, (checked, total) => {
      lastProgress = checked;
      expect(total).toBe(200);
    });

    expect(lastProgress).toBe(200);
    expect(res).toEqual({
      ok: true,
      records: 200,
      head: 'd30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd',
    });
  });

  it('pinpoints content edits vs link breaks on flip_field, delete_record, and reorder_pair', async () => {
    const originalLines = SAMPLE_EVIDENCE.split(/\r?\n/).filter((l) => l.length > 0);

    // 1. Flip a field on line 50 (0-based 49)
    const flipped = applyLocalTamper(originalLines, 'flip_field', 49);
    const rFlip = await verifyEvidenceChain(flipped.tampered);
    expect(rFlip.ok).toBe(false);
    if (!rFlip.ok) {
      expect(rFlip.badLine).toBe(50);
      expect(rFlip.kind).toBe('content_modified');
    }

    // 2. Delete record 10 (0-based 9) -> record previously #11 now at line 10 fails prev pointer
    const deleted = applyLocalTamper(originalLines, 'delete_record', 9);
    const rDel = await verifyEvidenceChain(deleted.tampered);
    expect(rDel.ok).toBe(false);
    if (!rDel.ok) {
      expect(rDel.badLine).toBe(10);
      expect(rDel.kind).toBe('link_broken');
    }

    // 3. Reorder pair (records 20 and 21, 0-based 19) -> line 20 fails prev pointer
    const swapped = applyLocalTamper(originalLines, 'reorder_pair', 19);
    const rSwap = await verifyEvidenceChain(swapped.tampered);
    expect(rSwap.ok).toBe(false);
    if (!rSwap.ok) {
      expect(rSwap.badLine).toBe(20);
      expect(rSwap.kind).toBe('link_broken');
    }
  });
});

describe('Incident replay engine, store log buffer, and offline HTML reports', () => {
  beforeEach(() => {
    useTickguardStore.getState().resetStore();
  });

  it('extracts incidents, binary-searches states at scrubbed t_ms, and builds Why? causal chain', () => {
    const session = parseNdjsonSessionText('cap', 'sample_capture.ndjson', 'file', SAMPLE_CAPTURE);
    const incidents = detectIncidents(session);
    expect(incidents.length).toBeGreaterThan(0);

    const clampDecision = session.decisions.find((d) => d.verdict === 'clamp');
    const rejectDecision = session.decisions.find((d) => d.verdict === 'reject');
    expect(clampDecision).toBeDefined();
    expect(rejectDecision).toBeDefined();

    const frame = getReplayFrameAtTime(session, clampDecision!.t_ms);
    expect(frame.state).not.toBeNull();
    expect(frame.decision?.n).toBe(clampDecision!.n);

    const why = buildWhyDecisionContext(rejectDecision!, session);
    expect(why.causalChain.length).toBeGreaterThanOrEqual(1);
    expect(why.whatHappenedNext.leaseRevoked).toBe(true);
  });

  it('captures raw log lines and log_end in store without re-serializing', () => {
    const originalLines = SAMPLE_EVIDENCE.split(/\r?\n/).filter((l) => l.length > 0).slice(0, 3);
    const store = useTickguardStore.getState();

    for (const raw of originalLines) {
      store.ingestMessage({ type: 'log', raw });
    }
    store.ingestMessage({ type: 'log_end', lines: 3 });

    const st = useTickguardStore.getState();
    expect(st.logFetchStatus).toBe('done');
    expect(st.logExpectedTotal).toBe(3);
    expect(st.logLines).toEqual(originalLines);
  });

  it('generates self-contained offline HTML reports without external requests', async () => {
    const session = parseNdjsonSessionText('cap', 'sample_capture.ndjson', 'file', SAMPLE_CAPTURE);
    const audit = auditDecisions(session.decisions, session.hello!.policy);
    const incidents = detectIncidents(session);
    const why = buildWhyDecisionContext(session.decisions[0]!, session);
    const verifyResult = await verifyEvidenceChain(SAMPLE_EVIDENCE);

    const incidentHtml = buildIncidentReportHtml({
      sessionLabel: session.label,
      hello: session.hello,
      incidents,
      selectedWhy: why,
      audit,
      chain: session.chain,
      sampleDecisionCount: session.decisions.length,
    });

    const packHtml = buildEvidencePackHtml({
      hello: session.hello,
      liveChain: session.chain,
      verifyResult,
      decisions: session.decisions,
      audit,
      incidents,
    });

    for (const html of [incidentHtml, packHtml]) {
      expect(html).not.toMatch(/https?:\/\//i);
      expect(html).toContain('588 decisions re-derived · 0 mismatches');
      expect(html).toContain('Demonstration evidence for a prototype. Not a safety certification.');
    }
    expect(packHtml).toContain('d30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd');
  });
});
