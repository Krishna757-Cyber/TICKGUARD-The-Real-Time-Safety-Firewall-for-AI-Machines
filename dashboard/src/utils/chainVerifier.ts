import type { Mode, Reason, Verdict } from '@tickguard/protocol';

const GENESIS_PREV = '0'.repeat(64);
const PREV_MARKER = ',"prev":"';
const PREV_HASH_SUFFIX_RE = /^,"prev":"([0-9a-f]{64})","hash":"([0-9a-f]{64})"\}$/;

export type ChainBreakKind = 'missing_fields' | 'malformed' | 'link_broken' | 'content_modified';

export interface ChainVerifySuccess {
  ok: true;
  records: number;
  head: string;
}

export interface ChainVerifyFailure {
  ok: false;
  badLine: number;
  kind: ChainBreakKind;
  reason: string;
  records: number;
  expectedPrev?: string;
  actualPrev?: string;
  expectedHash?: string;
  actualHash?: string;
  linePreview?: string;
}

export type ChainVerifyResult = ChainVerifySuccess | ChainVerifyFailure;

export interface ParsedEvidenceRecord {
  lineNumber: number;
  raw: string;
  i: number | null;
  t_ms: number | null;
  ev: string;
  verdict: Verdict | null;
  reason: Reason | null;
  mode: Mode | null;
  req: number | null;
  granted: number | null;
  prev: string | null;
  hash: string | null;
}

function bytesToHex(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Verifies a TICKGUARD hash-chained evidence log in the browser using `crypto.subtle.digest('SHA-256', ...)`.
 * Algorithm matches `runtime/qnx/tg_json.c` and `scripts/verify-log.mjs` byte-for-byte.
 */
export async function verifyEvidenceChain(
  linesOrText: readonly string[] | string,
  onProgress?: (checked: number, total: number) => void,
): Promise<ChainVerifyResult> {
  const rawLines = typeof linesOrText === 'string' ? linesOrText.split(/\r?\n/) : linesOrText;
  const lines = rawLines.filter((l) => l.length > 0);
  const total = lines.length;
  const encoder = new TextEncoder();

  let prev = GENESIS_PREV;
  for (let idx = 0; idx < total; idx++) {
    const line = lines[idx]!;
    const cut = line.indexOf(PREV_MARKER);
    if (cut < 0) {
      return {
        ok: false,
        badLine: idx + 1,
        kind: 'missing_fields',
        reason: 'missing prev/hash fields',
        records: idx,
        linePreview: line.slice(0, 140),
      };
    }

    const payload = line.slice(0, cut);
    const match = PREV_HASH_SUFFIX_RE.exec(line.slice(cut));
    if (!match) {
      return {
        ok: false,
        badLine: idx + 1,
        kind: 'malformed',
        reason: 'malformed hash fields',
        records: idx,
        linePreview: line.slice(0, 140),
      };
    }

    const linePrev = match[1]!;
    const lineHash = match[2]!;
    if (linePrev !== prev) {
      return {
        ok: false,
        badLine: idx + 1,
        kind: 'link_broken',
        reason: 'chain link broken — record missing, deleted, or reordered (prev pointer does not match prior hash)',
        records: idx,
        expectedPrev: prev,
        actualPrev: linePrev,
        linePreview: line.slice(0, 140),
      };
    }

    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(prev + payload));
    const want = bytesToHex(digest);
    if (want !== lineHash) {
      return {
        ok: false,
        badLine: idx + 1,
        kind: 'content_modified',
        reason: 'hash mismatch — record payload content was modified after signing',
        records: idx,
        expectedHash: want,
        actualHash: lineHash,
        linePreview: line.slice(0, 140),
      };
    }

    prev = lineHash;
    if (onProgress && (idx % 50 === 0 || idx === total - 1)) {
      onProgress(idx + 1, total);
      await Promise.resolve();
    }
  }

  onProgress?.(total, total);
  return { ok: true, records: total, head: prev };
}

export type TamperKind = 'flip_field' | 'delete_record' | 'reorder_pair';

export function applyLocalTamper(
  lines: readonly string[],
  kind: TamperKind,
  targetIndexZeroBased?: number,
): { tampered: string[]; description: string } {
  const copy = [...lines];
  if (copy.length === 0) {
    return { tampered: copy, description: 'Log is empty; fetch or load a log first.' };
  }

  switch (kind) {
    case 'flip_field': {
      const idx =
        targetIndexZeroBased !== undefined && targetIndexZeroBased >= 0 && targetIndexZeroBased < copy.length
          ? targetIndexZeroBased
          : Math.min(copy.length - 1, Math.max(0, Math.floor(copy.length / 2)));
      const line = copy[idx]!;
      const cut = line.indexOf(PREV_MARKER);
      const payload = cut >= 0 ? line.slice(0, cut) : line;
      const suffix = cut >= 0 ? line.slice(cut) : '';

      let modified = payload;
      if (payload.includes('"granted":0.000')) {
        modified = payload.replace('"granted":0.000', '"granted":1.500');
      } else if (/"granted":[0-9]+\.[0-9]+/.test(payload)) {
        modified = payload.replace(/"granted":[0-9]+\.[0-9]+/, '"granted":9.999');
      } else if (/"t_ms":([0-9]+)\./.test(payload)) {
        modified = payload.replace(/"t_ms":([0-9]+)\./, (_, n: string) => `"t_ms":${Number(n) + 1}.`);
      } else {
        modified = payload.replace(/0/, '9');
      }
      if (modified === payload) {
        modified = `${payload} `;
      }
      copy[idx] = `${modified}${suffix}`;
      return {
        tampered: copy,
        description: `Modified payload field on local record #${idx + 1} (left stored SHA-256 unchanged).`,
      };
    }

    case 'delete_record': {
      const idx =
        targetIndexZeroBased !== undefined && targetIndexZeroBased >= 0 && targetIndexZeroBased < copy.length
          ? targetIndexZeroBased
          : Math.min(copy.length - 1, 1);
      copy.splice(idx, 1);
      return {
        tampered: copy,
        description: `Deleted local record #${idx + 1}; subsequent records now hold a broken prev pointer.`,
      };
    }

    case 'reorder_pair': {
      if (copy.length < 2) {
        return { tampered: copy, description: 'Need at least 2 records to reorder.' };
      }
      const idx =
        targetIndexZeroBased !== undefined && targetIndexZeroBased >= 0 && targetIndexZeroBased < copy.length - 1
          ? targetIndexZeroBased
          : Math.min(copy.length - 2, Math.max(0, Math.floor(copy.length / 3)));
      const a = copy[idx]!;
      copy[idx] = copy[idx + 1]!;
      copy[idx + 1] = a;
      return {
        tampered: copy,
        description: `Swapped local records #${idx + 1} and #${idx + 2}.`,
      };
    }
  }
}

export function parseEvidenceRecord(raw: string, lineNumber: number): ParsedEvidenceRecord {
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    return {
      lineNumber,
      raw,
      i: typeof obj['i'] === 'number' ? obj['i'] : null,
      t_ms: typeof obj['t_ms'] === 'number' ? obj['t_ms'] : null,
      ev: typeof obj['ev'] === 'string' ? obj['ev'] : 'unknown',
      verdict:
        obj['verdict'] === 'allow' || obj['verdict'] === 'clamp' || obj['verdict'] === 'reject'
          ? obj['verdict']
          : null,
      reason: typeof obj['reason'] === 'string' ? (obj['reason'] as Reason) : null,
      mode: typeof obj['mode'] === 'string' ? (obj['mode'] as Mode) : null,
      req: typeof obj['req'] === 'number' ? obj['req'] : null,
      granted: typeof obj['granted'] === 'number' ? obj['granted'] : null,
      prev: typeof obj['prev'] === 'string' ? obj['prev'] : null,
      hash: typeof obj['hash'] === 'string' ? obj['hash'] : null,
    };
  } catch {
    return {
      lineNumber,
      raw,
      i: null,
      t_ms: null,
      ev: 'malformed',
      verdict: null,
      reason: null,
      mode: null,
      req: null,
      granted: null,
      prev: null,
      hash: null,
    };
  }
}
