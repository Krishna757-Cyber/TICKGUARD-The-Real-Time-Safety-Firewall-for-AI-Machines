import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionRecorder, isValidSessionId } from '../src/sessionRecorder.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tickguard-session-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('SessionRecorder', () => {
  it('rotates session files cleanly once maxFileBytes is exceeded', async () => {
    const dir = await makeTempDir();
    const fixedTime = new Date('2026-12-06T04:30:00.000Z');
    const recorder = new SessionRecorder(dir, {
      maxFileBytes: 120,
      now: () => fixedTime,
    });

    await recorder.init();
    const lines = [
      '{"type":"hello","seq":1,"pad":"0123456789012345678901234567890123456789"}',
      '{"type":"state","seq":2,"pad":"0123456789012345678901234567890123456789"}',
      '{"type":"state","seq":3,"pad":"0123456789012345678901234567890123456789"}',
      '{"type":"state","seq":4,"pad":"0123456789012345678901234567890123456789"}',
    ];
    for (const line of lines) {
      await recorder.appendLine(line);
    }
    await recorder.close();

    const sessions = await recorder.listSessions();
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    for (const session of sessions) {
      expect(session.size_bytes).toBeLessThanOrEqual(120);
    }

    const combined: string[] = [];
    for (const session of [...sessions].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const resolved = await recorder.resolveSessionFile(session.id);
      expect(resolved).not.toBeNull();
      expect(resolved).not.toBe('invalid');
      if (resolved && resolved !== 'invalid') {
        const text = await fs.readFile(resolved.filePath, 'utf8');
        combined.push(...text.split('\n').filter(Boolean));
      }
    }
    expect(combined).toEqual(lines);
  });

  it('rejects path traversal and non-ndjson session ids', async () => {
    const dir = await makeTempDir();
    const recorder = new SessionRecorder(dir);
    await recorder.init();

    const badIds = [
      '../package.json',
      '..\\package.json',
      '../../etc/passwd',
      '%2e%2e/secret.ndjson',
      'sub/session.ndjson',
      'sub\\session.ndjson',
      'session.txt',
      '.hidden.ndjson',
      'bad\0.ndjson',
      '',
    ];

    for (const bad of badIds) {
      expect(isValidSessionId(bad), `expected invalid: ${bad}`).toBe(false);
      expect(await recorder.resolveSessionFile(bad)).toBe('invalid');
    }

    // Missing but valid id returns null (404), not invalid (400).
    expect(await recorder.resolveSessionFile('2026-12-06T00-00-00.000Z.ndjson')).toBeNull();
  });
});
