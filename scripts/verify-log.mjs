#!/usr/bin/env node
/**
 * Reference verifier for a TICKGUARD hash-chained incident log (Node >= 18, no dependencies).
 *
 *   node scripts/verify-log.mjs docs/sample_evidence_log.jsonl
 *
 * Rule (identical to runtime/qnx/tg_json.c and to the browser verifier you must implement):
 *   line    = <payload> + ',"prev":"<64 hex>","hash":"<64 hex>"}'
 *   hash    = SHA-256( prev_hex_string + payload )        (UTF-8; prev of record 1 is 64 x "0")
 * `payload` is the RAW text of the line before the first ',"prev":"' - never a re-serialised JSON object.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function verifyChain(text) {
  let prev = '0'.repeat(64);
  const lines = text.split('\n').filter((l) => l.length > 0);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cut = line.indexOf(',"prev":"');
    if (cut < 0) return { ok: false, badLine: i + 1, reason: 'missing prev/hash fields', records: i };
    const payload = line.slice(0, cut);
    const m = /^,"prev":"([0-9a-f]{64})","hash":"([0-9a-f]{64})"\}$/.exec(line.slice(cut));
    if (!m) return { ok: false, badLine: i + 1, reason: 'malformed hash fields', records: i };
    if (m[1] !== prev) return { ok: false, badLine: i + 1, reason: 'chain link broken (record missing, moved or edited)', records: i };
    const want = createHash('sha256').update(prev + payload, 'utf8').digest('hex');
    if (want !== m[2]) return { ok: false, badLine: i + 1, reason: 'hash mismatch (record content was edited)', records: i };
    prev = m[2];
  }
  return { ok: true, records: lines.length, head: prev };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node scripts/verify-log.mjs <incident-log.jsonl>'); process.exit(1); }
  const r = verifyChain(readFileSync(file, 'utf8'));
  if (r.ok) { console.log(`OK: ${r.records} records, hash chain intact\nchain head: ${r.head}`); process.exit(0); }
  console.log(`TAMPERED OR CORRUPT: line ${r.badLine}: ${r.reason}`);
  process.exit(2);
}
