import { REASON_TEXT, type ChainMsg, type DecisionEvent, type Hello, type Policy } from '@tickguard/protocol';
import type { ChainVerifyResult } from './chainVerifier.js';
import type { IncidentSummary, WhyDecisionContext } from './incidentEngine.js';
import type { AuditSummary } from './policyAudit.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const OFFLINE_REPORT_CSS = `
  :root { color-scheme: dark; }
  body {
    margin: 0; padding: 28px;
    background: #04060a; color: #e6f1ff;
    font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif;
    line-height: 1.5;
  }
  .container { max-width: 1024px; margin: 0 auto; }
  h1, h2, h3 { margin: 0 0 8px; letter-spacing: -0.01em; }
  h1 { font-size: 24px; color: #2de2e6; }
  h2 { font-size: 16px; margin-top: 24px; padding-bottom: 6px; border-bottom: 1px solid rgba(120,200,255,.18); }
  .meta { color: #8fa4bd; font-size: 13px; margin-bottom: 16px; }
  .banner {
    border: 1px solid #ff3b5c; background: rgba(255,59,92,.14); color: #ffd5dc;
    padding: 8px 12px; border-radius: 6px; font-weight: 600; font-size: 13px; margin-bottom: 16px;
  }
  .card {
    background: #0a0f16; border: 1px solid rgba(120,200,255,.18);
    border-radius: 8px; padding: 14px; margin-top: 12px;
  }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
  th, td { border: 1px solid rgba(120,200,255,.16); padding: 7px 9px; text-align: left; vertical-align: top; }
  th { background: #101824; color: #8fa4bd; font-weight: 600; }
  code, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; }
  .pass { color: #34f5a1; font-weight: 700; }
  .warn { color: #ffc24b; font-weight: 700; }
  .fail { color: #ff6b85; font-weight: 700; }
  .disclaimer {
    margin-top: 28px; padding: 12px; border-radius: 6px;
    border: 1px solid rgba(120,200,255,.22); background: #101824;
    color: #8fa4bd; font-size: 12px;
  }
  @media print {
    :root { color-scheme: light; }
    body { background: #ffffff; color: #111827; padding: 16px; }
    .card, th, .disclaimer { background: #f8fafc; border-color: #cbd5e1; color: #111827; }
    h1 { color: #0f766e; }
    .meta, .disclaimer { color: #475569; }
    th, td { border-color: #cbd5e1; }
  }
`;

function renderPolicyRows(policy: Policy | null): string {
  if (!policy) return '<p class="meta">— target hello policy unavailable</p>';
  const entries: Array<[string, string]> = [
    ['max_speed_mps', `${policy.max_speed_mps} m/s`],
    ['max_data_age_ms', `${policy.max_data_age_ms} ms`],
    ['max_sensor_age_ms', `${policy.max_sensor_age_ms} ms`],
    ['reaction_s', `${policy.reaction_s} s`],
    ['brake_decel_mps2', `${policy.brake_decel_mps2} m/s²`],
    ['margin_m', `${policy.margin_m} m`],
    ['lease_ms', `${policy.lease_ms} ms`],
    ['recover_ms', `${policy.recover_ms} ms`],
    ['corridor_m', `${policy.corridor_m} m`],
    ['near_stop_m', `${policy.near_stop_m} m`],
    ['caution_distance_m', `${policy.caution_distance_m} m`],
    ['mode_caps_mps', policy.mode_caps_mps.map((v) => `${v}`).join(' / ')],
  ];
  return `<table><tbody>${entries
    .map(([k, v]) => `<tr><th class="mono">${escapeHtml(k)}</th><td class="mono">${escapeHtml(v)}</td></tr>`)
    .join('')}</tbody></table>`;
}

export interface IncidentReportInput {
  sessionLabel: string;
  hello: Hello | null;
  incidents: readonly IncidentSummary[];
  selectedWhy: WhyDecisionContext | null;
  audit: AuditSummary;
  chain: ChainMsg | null;
  sampleDecisionCount: number;
}

export function buildIncidentReportHtml(input: IncidentReportInput): string {
  const sys = input.hello?.platform.sysname ?? 'unknown';
  const isQnx = sys === 'QNX';
  const platText = input.hello
    ? `${input.hello.platform.sysname} ${input.hello.platform.release} (${input.hello.platform.machine} · ${input.hello.platform.node})`
    : '—';

  const incRows = input.incidents
    .map(
      (inc) =>
        `<tr><td class="mono">${inc.t_ms.toFixed(1)} ms</td><td>${escapeHtml(inc.kind)}</td><td><strong>${escapeHtml(inc.title)}</strong><br/>${escapeHtml(inc.summary)}</td></tr>`,
    )
    .join('');

  const whyHtml = input.selectedWhy
    ? `<div class="card">
        <h3>Selected Decision #${input.selectedWhy.decision.cmd} (ev #${input.selectedWhy.decision.n}, t=${input.selectedWhy.decision.t_ms.toFixed(1)} ms)</h3>
        <p class="mono">Verdict: <strong>${escapeHtml(input.selectedWhy.decision.verdict)}</strong> · Reason: ${escapeHtml(input.selectedWhy.decision.reason)}</p>
        <p>${escapeHtml(REASON_TEXT[input.selectedWhy.decision.reason])}</p>
        <p class="mono">AI asked: ${input.selectedWhy.decision.req.toFixed(3)} m/s · QNX granted: ${input.selectedWhy.decision.granted.toFixed(3)} m/s · Obstacle: ${input.selectedWhy.decision.obstacle_m.toFixed(2)} m · Stopping: ${input.selectedWhy.decision.stopping_m.toFixed(2)} m · Basis age: ${input.selectedWhy.decision.basis_age_ms.toFixed(1)} ms · Sensor age: ${input.selectedWhy.decision.sensor_age_ms.toFixed(1)} ms · Decision latency: ${input.selectedWhy.decision.decision_us.toFixed(2)} µs</p>
        <h4>Causal Chain</h4>
        <table><thead><tr><th>Offset</th><th>Stage</th><th>Detail</th></tr></thead><tbody>
          ${input.selectedWhy.causalChain
            .map(
              (s) =>
                `<tr><td class="mono">+${s.relMs.toFixed(0)} ms</td><td>${escapeHtml(s.label)}</td><td>${escapeHtml(s.detail)}</td></tr>`,
            )
            .join('')}
        </tbody></table>
      </div>`
    : '<p class="meta">No decision selected at export time.</p>';

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>TICKGUARD Incident Replay Report</title><style>${OFFLINE_REPORT_CSS}</style></head>
<body><div class="container">
  <h1>TICKGUARD Incident Replay Report</h1>
  <p class="meta">Session: ${escapeHtml(input.sessionLabel)} · Target platform: <span class="mono">${escapeHtml(platText)}</span> · Generated: ${new Date().toISOString()}</p>
  ${!isQnx ? `<div class="banner">NOT RUNNING ON QNX — HOST SIMULATION (platform sysname: ${escapeHtml(sys)})</div>` : ''}
  <h2>Policy Audit & Evidence Head</h2>
  <div class="card grid">
    <div><div class="meta">Audit Re-derivation</div><div class="mono ${input.audit.mismatches === 0 ? 'pass' : 'fail'}">${input.audit.total} decisions re-derived · ${input.audit.mismatches} mismatches</div></div>
    <div><div class="meta">Chain Records / Head</div><div class="mono">${input.chain ? `${input.chain.count} · ${escapeHtml(input.chain.head)}` : '—'}</div></div>
  </div>
  <h2>Selected Decision "Why?" & Causal Chain</h2>
  ${whyHtml}
  <h2>Detected Incidents (${input.incidents.length})</h2>
  ${input.incidents.length > 0 ? `<table><thead><tr><th>Target Time</th><th>Kind</th><th>Incident</th></tr></thead><tbody>${incRows}</tbody></table>` : '<p class="meta">No escalations, bursts, faults, or restarts detected in session.</p>'}
  <h2>Thresholds in Force</h2>
  ${renderPolicyRows(input.hello?.policy ?? null)}
  <div class="disclaimer">Demonstration evidence for a prototype. Not a safety certification. Self-contained offline report generated from ${input.sampleDecisionCount} logged decisions.</div>
</div></body></html>`;
}

export interface EvidencePackInput {
  hello: Hello | null;
  liveChain: ChainMsg | null;
  verifyResult: ChainVerifyResult | null;
  decisions: readonly DecisionEvent[];
  audit: AuditSummary;
  incidents: readonly IncidentSummary[];
}

export function buildEvidencePackHtml(input: EvidencePackInput): string {
  const sys = input.hello?.platform.sysname ?? 'unknown';
  const isQnx = sys === 'QNX';
  const platText = input.hello
    ? `${input.hello.platform.sysname} ${input.hello.platform.release} · ${input.hello.platform.machine} · ${input.hello.platform.node}`
    : '—';

  const counts = { allow: 0, clamp: 0, reject: 0 };
  const byReason = new Map<string, number>();
  for (const d of input.decisions) {
    counts[d.verdict] += 1;
    byReason.set(d.reason, (byReason.get(d.reason) ?? 0) + 1);
  }

  const verifyHtml = !input.verifyResult
    ? '<p class="warn">Chain verification has not been executed yet.</p>'
    : input.verifyResult.ok
      ? `<p class="pass">INTACT: ${input.verifyResult.records} records verified in-browser via SHA-256</p><p class="mono">Verified Head: ${escapeHtml(input.verifyResult.head)}</p>`
      : `<p class="fail">BROKEN at line ${input.verifyResult.badLine} (${escapeHtml(input.verifyResult.kind)}): ${escapeHtml(input.verifyResult.reason)}</p>`;

  const reasonRows = [...byReason.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `<tr><td class="mono">${escapeHtml(reason)}</td><td class="mono">${n}</td></tr>`)
    .join('');

  const incidentRows = input.incidents
    .slice(0, 150)
    .map(
      (inc) =>
        `<tr><td class="mono">${inc.t_ms.toFixed(1)} ms</td><td>${escapeHtml(inc.kind)}</td><td>${escapeHtml(inc.summary)}</td></tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>TICKGUARD Evidence Pack</title><style>${OFFLINE_REPORT_CSS}</style></head>
<body><div class="container">
  <h1>TICKGUARD Accountability Evidence Pack</h1>
  <p class="meta">Target platform (uname): <span class="mono">${escapeHtml(platText)}</span> · Exported: ${new Date().toISOString()}</p>
  ${!isQnx ? `<div class="banner">NOT RUNNING ON QNX — HOST SIMULATION (platform sysname: ${escapeHtml(sys)})</div>` : ''}
  <h2>1. Cryptographic Log Verification Result</h2>
  <div class="card">
    ${verifyHtml}
    <p class="mono">Live target chain frame: ${input.liveChain ? `${input.liveChain.count} · ${escapeHtml(input.liveChain.head)}` : '—'}</p>
  </div>
  <h2>2. Independent Policy Audit</h2>
  <div class="card">
    <p class="mono ${input.audit.mismatches === 0 ? 'pass' : 'fail'}">${input.audit.total} decisions re-derived · ${input.audit.mismatches} mismatches</p>
  </div>
  <h2>3. Decision Statistics (${input.decisions.length} decisions)</h2>
  <div class="card grid">
    <div><div class="meta">Allow</div><div class="mono pass">${counts.allow}</div></div>
    <div><div class="meta">Clamp</div><div class="mono warn">${counts.clamp}</div></div>
    <div><div class="meta">Reject</div><div class="mono fail">${counts.reject}</div></div>
  </div>
  ${reasonRows ? `<table><thead><tr><th>Reason</th><th>Count</th></tr></thead><tbody>${reasonRows}</tbody></table>` : ''}
  <h2>4. Detected Incidents (${input.incidents.length})</h2>
  ${incidentRows ? `<table><thead><tr><th>Target Time</th><th>Kind</th><th>Summary</th></tr></thead><tbody>${incidentRows}</tbody></table>` : '<p class="meta">None recorded.</p>'}
  <h2>5. Thresholds in Force (hello.policy)</h2>
  ${renderPolicyRows(input.hello?.policy ?? null)}
  <div class="disclaimer"><strong>Disclaimer:</strong> Demonstration evidence for a prototype. Not a safety certification.</div>
</div></body></html>`;
}
