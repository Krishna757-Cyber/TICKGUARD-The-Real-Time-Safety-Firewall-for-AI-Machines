import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { ServerMsg } from '@tickguard/protocol';
import { BridgeServer } from '../src/bridgeServer.js';
import { createLogger } from '../src/logger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');
const HOST_SIM_BIN = path.join(REPO_ROOT, 'tests/build/host-sim');
const HAS_HOST_SIM = process.platform !== 'win32' && fs.existsSync(HOST_SIM_BIN);

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

describe('host-sim integration', () => {
  it.skipIf(!HAS_HOST_SIM)('spawns tests/build/host-sim and relays hello -> state -> event', async () => {
    const sim = spawn(HOST_SIM_BIN, ['15'], { stdio: ['ignore', 'pipe', 'pipe'] });
    cleanups.push(async () => {
      if (!sim.killed) sim.kill('SIGTERM');
      await new Promise<void>((resolve) => sim.once('exit', () => resolve()));
    });

    const sessionDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'tickguard-hostsim-'));
    const bridge = new BridgeServer({
      config: {
        target: { host: '127.0.0.1', port: 9000, raw: '127.0.0.1:9000' },
        host: '127.0.0.1',
        port: 0,
        sessionDir,
        stateTimeoutMs: 2000,
        maxLineBytes: 1024 * 1024,
        maxSessionBytes: 100 * 1024 * 1024,
        snapshotEventLimit: 2000,
      },
      logger: createLogger({ silent: true }),
    });
    const { port } = await bridge.start();
    cleanups.push(async () => {
      await bridge.stop();
      await fs.promises.rm(sessionDir, { recursive: true, force: true });
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    cleanups.push(async () => ws.close());

    const seen = new Set<string>();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out; saw: ${[...seen].join(',')}`)), 10000);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString('utf8')) as ServerMsg;
        seen.add(msg.type);
        if (seen.has('hello') && seen.has('state') && seen.has('event')) {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.on('error', reject);
    });

    expect(seen.has('hello')).toBe(true);
    expect(seen.has('state')).toBe(true);
    expect(seen.has('event')).toBe(true);
  });
});
