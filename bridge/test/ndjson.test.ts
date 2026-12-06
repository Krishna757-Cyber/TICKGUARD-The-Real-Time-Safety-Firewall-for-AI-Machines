import { describe, expect, it } from 'vitest';
import { NdjsonLineParser } from '../src/ndjson.js';

describe('NdjsonLineParser', () => {
  it('reassembles lines split across arbitrary byte chunks including UTF-8 and CRLF', () => {
    const lines: string[] = [];
    const errors: Array<{ reason: string; preview: string }> = [];
    const parser = new NdjsonLineParser({
      onLine: (line) => lines.push(line),
      onError: (reason, preview) => errors.push({ reason, preview }),
    });

    const msg1 = '{"type":"pong","note":"μs — café"}\r\n';
    const msg2 = '{"type":"lost"}\n\r\n{"type":"ack","cmd":"ping","ok":true}\n';
    const raw = Buffer.concat([Buffer.from(msg1, 'utf8'), Buffer.from(msg2, 'utf8')]);

    // Feed 1 byte at a time to stress-test multi-byte UTF-8 and CRLF boundaries.
    for (let i = 0; i < raw.length; i++) {
      parser.push(raw.subarray(i, i + 1));
    }

    expect(errors).toEqual([]);
    expect(lines).toEqual([
      '{"type":"pong","note":"μs — café"}',
      '{"type":"lost"}',
      '{"type":"ack","cmd":"ping","ok":true}',
    ]);
  });

  it('accepts lines up to maxLineBytes (1 MB) and drops oversized lines without crashing', () => {
    const lines: string[] = [];
    const errors: Array<{ reason: string; preview: string }> = [];
    const maxLineBytes = 1024 * 1024;
    const parser = new NdjsonLineParser({
      maxLineBytes,
      onLine: (line) => lines.push(line),
      onError: (reason, preview) => errors.push({ reason, preview }),
    });

    const exact = Buffer.alloc(maxLineBytes, 0x61); // 'a' * 1 MB
    parser.push(exact);
    parser.push(Buffer.from('\n', 'utf8'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveLength(maxLineBytes);
    expect(errors).toHaveLength(0);

    // Oversized line split across chunks followed by a valid line in the same tail chunk.
    const halfBig = Buffer.alloc(maxLineBytes - 10, 0x78);
    const overflowTail = Buffer.from(`${'y'.repeat(100)}\n{"type":"pong"}\n`, 'utf8');
    parser.push(halfBig);
    parser.push(overflowTail);

    expect(errors).toHaveLength(1);
    expect(errors[0]?.reason).toContain('exceeds max length');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('{"type":"pong"}');
  });

  it('handles oversized lines delivered in a single chunk and recovers cleanly', () => {
    const lines: string[] = [];
    const errors: string[] = [];
    const parser = new NdjsonLineParser({
      maxLineBytes: 64,
      onLine: (line) => lines.push(line),
      onError: (reason) => errors.push(reason),
    });

    parser.push(Buffer.from(`${'z'.repeat(80)}\n{"ok":1}\n${'w'.repeat(70)}`, 'utf8'));
    parser.push(Buffer.from('still_discarded\n{"ok":2}\n', 'utf8'));

    expect(errors).toHaveLength(2);
    expect(lines).toEqual(['{"ok":1}', '{"ok":2}']);
  });
});
