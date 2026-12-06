import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { BridgeHealth, ServerMsg, SnapshotMsg } from '@tickguard/protocol';
import { BridgeServer } from '../src/bridgeServer.js';
import { createLogger } from '../src/logger.js';
import { computeBackoffMs } from '../src/targetClient.js';
import { verifyChain } from '../../scripts/verify-log.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');

const HELLO_LINE =
  '{"type":"hello","protocol":1,"platform":{"sysname":"Linux","release":"6.18.0","machine":"x86_64","node":"vm"},' +
  '"policy":{"max_speed_mps":1.5,"max_data_age_ms":150,"max_sensor_age_ms":120,"reaction_s":0.1,"brake_decel_mps2":0.8,' +
  '"accel_mps2":0.6,"margin_m":0.3,"lease_ms":250,"recover_ms":1000,"sensor_range_m":8.0,"corridor_m":20.0,' +
  '"near_stop_m":0.6,"caution_distance_m":2.5,"cap_keepalive_ms":150,"mode_caps_mps":[1.5,1.0,0.4,0.0]},' +
  '"modes":["NORMAL","CAUTION","RESTRICTED","PROTECTIVE_STOP"],' +
  '"faults":["sensor_freeze","ai_delay","ai_malicious","ai_blind","ai_freeze","ai_crash","governor_kill","cpu_hog"],' +
  '"fault_injection":1}';

function makeStateLine(tMs = 1000): string {
  return (
    `{"type":"state","t_ms":${tMs},"robot":{"pos_m":1.0,"speed_mps":1.2,"target_mps":1.2,"cap_mps":1.5,"lease_left_ms":200,"governor_alive":1},` +
    '"gov":{"mode":"NORMAL","sensor_age_ms":10,"obstacle_m":8.0,"allowed":10,"clamped":0,"rejected":0,' +
    '"last_decision_us":5.0,"max_decision_us":12.0,"ticks":100},"ped":{"active":0,"pos_m":0.0},' +
    '"faults":0,"ai_restarts":0,"gov_restarts":0,"hog_active":0}'
  );
}

function makeDecisionLine(n: number): string {
  return (
    `{"type":"event","n":${n},"t_ms":${1000 + n},"ev":"decision","cmd":${n},"verdict":"allow","reason":"fresh_and_clear",` +
    '"req":1.2,"granted":1.2,"basis_age_ms":10.0,"sensor_age_ms":10.0,"obstacle_m":8.0,"stopping_m":1.32,"mode":"NORMAL","decision_us":4.2}'
  );
}

interface FakeTargetServer {
  port: number;
  sockets: Set<net.Socket>;
  receivedLines: string[];
  broadcast: (line: string) => void;
  close: () => Promise<void>;
}

async function startFakeTarget(port = 0, onClient?: (socket: net.Socket) => void): Promise<FakeTargetServer> {
  const sockets = new Set<net.Socket>();
  const receivedLines: string[] = [];

  const server = net.createServer((socket) => {
    sockets.add(socket);
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx = buf.indexOf('\n');
      while (idx >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        if (line) receivedLines.push(line);
        buf = buf.slice(idx + 1);
        idx = buf.indexOf('\n');
      }
    });
    socket.on('close', () => sockets.delete(socket));
    onClient?.(socket);
  });

  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as net.AddressInfo;

  return {
    port: addr.port,
    sockets,
    receivedLines,
    broadcast: (line: string) => {
      for (const s of sockets) {
        if (!s.destroyed) s.write(`${line}\n`);
      }
    },
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

class WsHarness {
  readonly ws: WebSocket;
  readonly msgs: ServerMsg[] = [];
  private waiters: Array<() => void> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data) => {
      this.msgs.push(JSON.parse(data.toString('utf8')) as ServerMsg);
      const pending = this.waiters.splice(0, this.waiters.length);
      for (const fn of pending) fn();
    });
  }

  async open(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  async waitFor(predicate: (msgs: ServerMsg[]) => boolean, timeoutMs = 4000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate(this.msgs)) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error(`Timed out waiting for WS condition; got ${this.msgs.length} messages`);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(remaining, 100));
        this.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  send(obj: unknown): void {
    this.ws.send(JSON.stringify(obj));
  }

  close(): void {
    this.ws.close();
  }
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) await fn();
  }
});

async function createBridgeFixture(targetPort: number, overrides: { stateTimeoutMs?: number } = {}) {
  const sessionDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tickguard-bridge-'));
  const bridge = new BridgeServer({
    config: {
      target: { host: '127.0.0.1', port: targetPort, raw: `127.0.0.1:${targetPort}` },
      host: '127.0.0.1',
      port: 0,
      sessionDir,
      stateTimeoutMs: overrides.stateTimeoutMs ?? 2000,
      maxLineBytes: 1024 * 1024,
      maxSessionBytes: 100 * 1024 * 1024,
      snapshotEventLimit: 2000,
    },
    logger: createLogger({ silent: true }),
    random: () => 0.5, // deterministic midpoint jitter
  });
  const { port } = await bridge.start();
  cleanups.push(async () => {
    await bridge.stop();
    await fs.rm(sessionDir, { recursive: true, force: true });
  });
  return { bridge, port, sessionDir, baseUrl: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}/ws` };
}

describe('computeBackoffMs', () => {
  it('grows exponentially from 250 ms to 5000 ms cap with jitter', () => {
    expect(computeBackoffMs(0, () => 0.5)).toBe(250);
    expect(computeBackoffMs(1, () => 0.5)).toBe(500);
    expect(computeBackoffMs(2, () => 0.5)).toBe(1000);
    expect(computeBackoffMs(3, () => 0.5)).toBe(2000);
    expect(computeBackoffMs(4, () => 0.5)).toBe(4000);
    expect(computeBackoffMs(5, () => 0.5)).toBe(5000);
    expect(computeBackoffMs(10, () => 1.0)).toBe(5000);
    expect(computeBackoffMs(0, () => 0.0)).toBe(200);
  });
});

describe('BridgeServer end-to-end against fake TCP gateway', () => {
  it('populates late-joiner snapshot with hello, state, chain, and last 2000 events', async () => {
    const target = await startFakeTarget(0, (sock) => {
      sock.write(`${HELLO_LINE}\n`);
      sock.write(`${makeStateLine(1000)}\n`);
      sock.write('{"type":"chain","count":2050,"head":"abcd"}\n');
      for (let i = 1; i <= 2050; i++) {
        sock.write(`${makeDecisionLine(i)}\n`);
      }
    });
    cleanups.push(() => target.close());

    const { wsUrl, baseUrl } = await createBridgeFixture(target.port);

    // Wait until the bridge has ingested all 2050 events before the browser connects.
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const res = await fetch(`${baseUrl}/api/health`);
      const health = (await res.json()) as BridgeHealth;
      if (health.counters.event_messages >= 2050) break;
      await new Promise((r) => setTimeout(r, 25));
    }

    const client = new WsHarness(wsUrl);
    await client.open();
    cleanups.push(async () => client.close());
    await client.waitFor((msgs) => msgs.some((m) => m.type === 'snapshot'));

    const bridgeMsg = client.msgs.find((m) => m.type === 'bridge');
    expect(bridgeMsg).toMatchObject({ type: 'bridge', connected: true });

    const snap = client.msgs.find((m): m is SnapshotMsg => m.type === 'snapshot');
    expect(snap).toBeDefined();
    expect(snap?.hello?.protocol).toBe(1);
    expect(snap?.state?.type).toBe('state');
    expect(snap?.chain?.count).toBe(2050);
    expect(snap?.events).toHaveLength(2000);
    expect(snap?.events[0]?.n).toBe(51);
    expect(snap?.events[1999]?.n).toBe(2050);
  });

  it('reconstructs log frames from fake gateway so verify-log.mjs validates the chain', async () => {
    const logLines = (await fs.readFile(path.join(REPO_ROOT, 'docs/sample_evidence_log.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean);

    const target = await startFakeTarget(0, (sock) => {
      sock.write(`${HELLO_LINE}\n`);
      sock.write(`${makeStateLine()}\n`);
      sock.on('data', (chunk) => {
        if (chunk.toString('utf8').includes('"get_log"')) {
          for (const line of logLines) {
            const spliced = `{"type":"log",${line.slice(1)}\n`;
            // Split across chunks to verify parser + reconstruction together.
            sock.write(spliced.slice(0, 17));
            sock.write(spliced.slice(17));
          }
          sock.write(`{"type":"log_end","lines":${logLines.length}}\n`);
        }
      });
    });
    cleanups.push(() => target.close());

    const { wsUrl } = await createBridgeFixture(target.port);
    const client = new WsHarness(wsUrl);
    await client.open();
    cleanups.push(async () => client.close());
    await client.waitFor((msgs) =>
      msgs.some((m) => m.type === 'hello' || (m.type === 'snapshot' && m.hello !== null)),
    );

    client.send({ cmd: 'get_log', max: 200 });
    await client.waitFor((msgs) => msgs.some((m) => m.type === 'log_end'));

    const receivedLogs = client.msgs
      .filter((m): m is { type: 'log'; raw: string } => m.type === 'log')
      .map((m) => m.raw);
    expect(receivedLogs).toHaveLength(200);

    const verification = verifyChain(`${receivedLogs.join('\n')}\n`);
    expect(verification).toEqual({
      ok: true,
      records: 200,
      head: 'd30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd',
    });
  });

  it('isolates validation errors, rejects commands when link down, and forwards valid commands', async () => {
    const target = await startFakeTarget(0, (sock) => {
      sock.write(`${HELLO_LINE}\n`);
      sock.write(`${makeStateLine()}\n`);
    });
    cleanups.push(() => target.close());

    const { wsUrl } = await createBridgeFixture(target.port);
    const clientA = new WsHarness(wsUrl);
    const clientB = new WsHarness(wsUrl);
    await Promise.all([clientA.open(), clientB.open()]);
    cleanups.push(async () => {
      clientA.close();
      clientB.close();
    });

    await Promise.all([
      clientA.waitFor((msgs) => msgs.some((m) => m.type === 'hello' || (m.type === 'snapshot' && m.hello !== null))),
      clientB.waitFor((msgs) => msgs.some((m) => m.type === 'hello' || (m.type === 'snapshot' && m.hello !== null))),
    ]);

    // Client A sends an invalid command; only Client A receives the error.
    clientA.send({ cmd: 'pedestrian', active: true, ahead_m: 99 });
    await clientA.waitFor((msgs) => msgs.some((m) => m.type === 'error'));
    expect(clientB.msgs.some((m) => m.type === 'error')).toBe(false);

    // Valid fault command reaches fake target.
    clientA.send({ cmd: 'fault', name: 'ai_delay', enable: true });
    await new Promise((r) => setTimeout(r, 50));
    expect(target.receivedLines).toContain('{"cmd":"fault","name":"ai_delay","enable":true}');

    // Drop target link -> wait for the NEW disconnect bridge frame -> commands must fail immediately and never queue.
    const disconnectMark = clientA.msgs.length;
    await target.close();
    await clientA.waitFor((msgs) => msgs.slice(disconnectMark).some((m) => m.type === 'bridge' && !m.connected));

    const preCount = target.receivedLines.length;
    clientA.send({ cmd: 'ping' });
    await clientA.waitFor((msgs) => msgs.some((m) => m.type === 'error' && m.msg === 'target link down'));
    expect(target.receivedLines).toHaveLength(preCount);

    // Restart fake target on same port -> bridge auto-recovers and must NOT replay queued ping.
    const restarted = await startFakeTarget(target.port, (sock) => {
      sock.write(`${HELLO_LINE}\n`);
      sock.write(`${makeStateLine(3000)}\n`);
    });
    cleanups.push(() => restarted.close());

    const reconnectMark = clientA.msgs.length;
    await clientA.waitFor((msgs) => msgs.slice(reconnectMark).some((m) => m.type === 'bridge' && m.connected));
    await new Promise((r) => setTimeout(r, 50));
    expect(restarted.receivedLines).toEqual([]);
  });

  it('detects dead link when no state arrives, surfaces malformed garbage, and reconnects automatically', async () => {
    let connCount = 0;
    let sendGarbage = true;

    const server = net.createServer((sock) => {
      connCount += 1;
      if (sendGarbage) {
        sock.write('not valid json\n{"type":"broken"}\n');
      } else {
        sock.write(`${HELLO_LINE}\n`);
        sock.write(`${makeStateLine(2000)}\n`);
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const targetPort = (server.address() as net.AddressInfo).port;
    cleanups.push(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    const { baseUrl } = await createBridgeFixture(targetPort, { stateTimeoutMs: 300 });

    // 1. Target connects and sends garbage without state -> malformed_lines > 0 and drops link after 300 ms.
    await new Promise((r) => setTimeout(r, 450));
    const garbageHealth = (await (await fetch(`${baseUrl}/api/health`)).json()) as BridgeHealth;
    expect(garbageHealth.malformed_lines).toBeGreaterThanOrEqual(2);
    expect(garbageHealth.connected).toBe(false);

    // 2. Switch target to healthy responses -> bridge auto-reconnects and reports connected + state age.
    sendGarbage = false;
    const deadline = Date.now() + 3000;
    let healthy: BridgeHealth | null = null;
    while (Date.now() < deadline) {
      const h = (await (await fetch(`${baseUrl}/api/health`)).json()) as BridgeHealth;
      if (h.connected && h.last_state_age_ms !== null) {
        healthy = h;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    expect(connCount).toBeGreaterThanOrEqual(2);
    expect(healthy?.connected).toBe(true);
    expect(healthy?.hello_received).toBe(true);
    expect(healthy?.last_state_age_ms).not.toBeNull();
  });

  it('lists and streams sessions via HTTP and rejects path traversal with 400', async () => {
    const target = await startFakeTarget(0, (sock) => {
      sock.write(`${HELLO_LINE}\n`);
      sock.write(`${makeStateLine()}\n`);
    });
    cleanups.push(() => target.close());

    const { baseUrl } = await createBridgeFixture(target.port);
    await new Promise((r) => setTimeout(r, 100));

    const listRes = await fetch(`${baseUrl}/api/sessions`);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { sessions: Array<{ id: string }> };
    expect(listBody.sessions.length).toBe(1);

    const sessionId = listBody.sessions[0]!.id;
    const streamRes = await fetch(`${baseUrl}/api/sessions/${encodeURIComponent(sessionId)}`);
    expect(streamRes.status).toBe(200);
    const ndjson = await streamRes.text();
    expect(ndjson).toContain('"type":"hello"');
    expect(ndjson).toContain('"type":"state"');

    for (const badPath of ['%2e%2e%2fpackage.json', '..%5cAGENTS.md', 'not_ndjson.txt', 'a/b.ndjson']) {
      const res = await fetch(`${baseUrl}/api/sessions/${badPath}`);
      expect(res.status, `expected 400 for ${badPath}`).toBe(400);
    }
  });
});
