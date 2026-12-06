import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FAULT_BITS } from '@tickguard/protocol';
import {
  SlidingWindowRateLimiter,
  parseTargetMessage,
  reconstructLogLine,
  validateBrowserCommand,
} from '../src/protocol.js';
import { verifyChain } from '../../scripts/verify-log.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');

describe('protocol parsing and log reconstruction', () => {
  it('parses every message in docs/sample_capture.ndjson without errors and reconstructs log lines', () => {
    const capturePath = path.join(REPO_ROOT, 'docs/sample_capture.ndjson');
    const lines = fs.readFileSync(capturePath, 'utf8').split('\n').filter((l) => l.length > 0);
    expect(lines.length).toBeGreaterThan(500);

    let logLines = 0;
    for (const line of lines) {
      const res = parseTargetMessage(line);
      expect(res.ok, `failed line: ${line}`).toBe(true);
      if (res.ok && res.msg.type === 'log') {
        logLines += 1;
        expect(res.msg.rawOriginal.startsWith('{"i":')).toBe(true);
        expect(res.msg.rawOriginal).not.toContain('"type":"log"');
      }
    }
    expect(logLines).toBe(50);
  });

  it('reconstructs docs/sample_evidence_log.jsonl through gateway format and verifies with verify-log.mjs', () => {
    const logPath = path.join(REPO_ROOT, 'docs/sample_evidence_log.jsonl');
    const originalText = fs.readFileSync(logPath, 'utf8');
    const originalLines = originalText.split('\n').filter((l) => l.length > 0);
    expect(originalLines).toHaveLength(200);

    // Simulate gateway send_log splicing: '{"type":"log",' + line.slice(1)
    const reconstructed: string[] = [];
    for (const line of originalLines) {
      const gatewayLine = `{"type":"log",${line.slice(1)}`;
      const parsed = parseTargetMessage(gatewayLine);
      expect(parsed.ok).toBe(true);
      if (parsed.ok && parsed.msg.type === 'log') {
        reconstructed.push(parsed.msg.rawOriginal);
      }
      expect(reconstructLogLine(gatewayLine)).toBe(line);
    }

    const verifyResult = verifyChain(`${reconstructed.join('\n')}\n`);
    expect(verifyResult).toEqual({
      ok: true,
      records: 200,
      head: 'd30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd',
    });
  });

  it('rejects malformed target messages cleanly', () => {
    const badInputs = [
      '',
      'not json',
      '[]',
      '123',
      '{}',
      '{"type":123}',
      '{"type":"unknown_msg"}',
      '{"type":"state","t_ms":"oops"}',
      '{"type":"event","n":1,"t_ms":1,"ev":"decision"}',
      '{"type":"hello","protocol":2}',
    ];
    for (const line of badInputs) {
      expect(parseTargetMessage(line).ok).toBe(false);
    }
  });
});

describe('browser command validation matrix', () => {
  const faults = FAULT_BITS;

  it('accepts all valid commands within bounds', () => {
    const valid: string[] = [
      JSON.stringify({ cmd: 'ping' }),
      JSON.stringify({ cmd: 'clear_faults' }),
      JSON.stringify({ cmd: 'fault', name: 'ai_delay', enable: true }),
      JSON.stringify({ cmd: 'fault', name: 'cpu_hog', enable: false }),
      JSON.stringify({ cmd: 'fault', name: 'ai_blind' }),
      JSON.stringify({ cmd: 'pedestrian', active: false }),
      JSON.stringify({ cmd: 'pedestrian', active: true, ahead_m: 0.3 }),
      JSON.stringify({ cmd: 'pedestrian', active: true, ahead_m: 8 }),
      JSON.stringify({ cmd: 'pedestrian', active: true, pos_m: 0 }),
      JSON.stringify({ cmd: 'pedestrian', active: true, pos_m: 20 }),
      JSON.stringify({ cmd: 'get_log', max: 1 }),
      JSON.stringify({ cmd: 'get_log', max: 5000 }),
    ];

    for (const raw of valid) {
      const res = validateBrowserCommand(raw, faults);
      expect(res.ok, `expected valid: ${raw}`).toBe(true);
    }
  });

  it('rejects invalid commands, out-of-range numbers, unknown faults, and extra fields', () => {
    const invalid: string[] = [
      'not-json',
      '[]',
      'null',
      JSON.stringify({ cmd: 'eval', code: 'rm -rf' }),
      JSON.stringify({ cmd: 'ping', extra: 1 }),
      JSON.stringify({ cmd: 'clear_faults', extra: true }),
      JSON.stringify({ cmd: 'fault', name: 'bogus_fault', enable: true }),
      JSON.stringify({ cmd: 'fault', name: '', enable: true }),
      JSON.stringify({ cmd: 'fault', name: 'ai_delay', enable: 'yes' }),
      JSON.stringify({ cmd: 'fault', name: 'ai_delay', enable: true, extra: 1 }),
      JSON.stringify({ cmd: 'pedestrian', active: 'true', ahead_m: 3 }),
      JSON.stringify({ cmd: 'pedestrian', active: true }),
      JSON.stringify({ cmd: 'pedestrian', active: true, ahead_m: 3, pos_m: 5 }),
      JSON.stringify({ cmd: 'pedestrian', active: true, ahead_m: 0.29 }),
      JSON.stringify({ cmd: 'pedestrian', active: true, ahead_m: 8.01 }),
      JSON.stringify({ cmd: 'pedestrian', active: true, ahead_m: null }),
      JSON.stringify({ cmd: 'pedestrian', active: true, pos_m: -0.01 }),
      JSON.stringify({ cmd: 'pedestrian', active: true, pos_m: 20.01 }),
      JSON.stringify({ cmd: 'pedestrian', active: false, ahead_m: 3 }),
      JSON.stringify({ cmd: 'get_log', max: 0 }),
      JSON.stringify({ cmd: 'get_log', max: 5001 }),
      JSON.stringify({ cmd: 'get_log', max: 10.5 }),
      JSON.stringify({ cmd: 'get_log', max: '500' }),
      JSON.stringify({ cmd: 'ping', pad: 'x'.repeat(2100) }),
    ];

    for (const raw of invalid) {
      const res = validateBrowserCommand(raw, faults);
      expect(res.ok, `expected invalid: ${raw}`).toBe(false);
    }
  });

  it('enforces sliding window rate limit <= 20 cmds/s', () => {
    const limiter = new SlidingWindowRateLimiter(20, 1000);
    for (let i = 0; i < 20; i++) {
      expect(limiter.allow(1000 + i * 10)).toBe(true);
    }
    expect(limiter.allow(1500)).toBe(false);
    // Window for the earliest command (1000) expires at 2001.
    expect(limiter.allow(2001)).toBe(true);
  });
});
