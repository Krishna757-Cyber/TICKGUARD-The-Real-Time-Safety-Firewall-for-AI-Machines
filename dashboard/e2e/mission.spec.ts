import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');
const HOST_SIM_BIN = path.join(REPO_ROOT, 'tests/build/host-sim');
const HAS_HOST_SIM = process.platform !== 'win32' && fs.existsSync(HOST_SIM_BIN);

const SCREENSHOT_DIR = process.env['TG_SCREENSHOT_DIR'] ?? path.join(os.tmpdir(), 'tickguard-mission-shots');
const VIDEO_DIR = process.env['TG_VIDEO_DIR'] ?? path.join(os.tmpdir(), 'tickguard-mission-videos');

const POLICY = {
  max_speed_mps: 1.5,
  max_data_age_ms: 150,
  max_sensor_age_ms: 120,
  reaction_s: 0.1,
  brake_decel_mps2: 0.8,
  accel_mps2: 0.6,
  margin_m: 0.3,
  lease_ms: 250,
  recover_ms: 1000,
  sensor_range_m: 8.0,
  corridor_m: 20.0,
  near_stop_m: 0.6,
  caution_distance_m: 2.5,
  cap_keepalive_ms: 150,
  mode_caps_mps: [1.5, 1.0, 0.4, 0.0] as [number, number, number, number],
};

function startScenarioTcpTarget(port = 0): Promise<{
  port: number;
  sendFaultAndPedestrian: () => void;
  close: () => Promise<void>;
}> {
  const sockets = new Set<net.Socket>();
  const startWall = Date.now();
  let tMs = 1000;
  let mode: 'NORMAL' | 'CAUTION' | 'RESTRICTED' | 'PROTECTIVE_STOP' = 'PROTECTIVE_STOP';
  let modeEnteredAtMs = tMs;
  let posM = 0;
  let speedMps = 0;
  let targetMps = 0;
  let capMps = 0;
  let leaseLeftMs = 0;
  let pedActive = 0;
  let pedPosM = 0;
  let faultFlags = 0;
  let allowed = 0;
  let clamped = 0;
  let rejected = 0;
  let evSeq = 0;
  let cmdSeq = 0;
  let ticks = 0;

  const broadcast = (obj: unknown) => {
    const line = `${JSON.stringify(obj)}\n`;
    for (const s of sockets) {
      if (!s.destroyed) s.write(line);
    }
  };

  const maxSafeSpeed = (d: number) => {
    const avail = d - POLICY.margin_m;
    if (avail <= 0) return 0;
    const a = POLICY.brake_decel_mps2;
    const tr = POLICY.reaction_s;
    return Math.max(0, a * (-tr + Math.sqrt(tr * tr + (2 * avail) / a)));
  };

  const modeCap = (m: typeof mode) => {
    if (m === 'NORMAL') return POLICY.mode_caps_mps[0];
    if (m === 'CAUTION') return POLICY.mode_caps_mps[1];
    if (m === 'RESTRICTED') return POLICY.mode_caps_mps[2];
    return 0;
  };

  const stepTimer = setInterval(() => {
    const dt = 0.05;
    tMs = 1000 + (Date.now() - startWall);
    ticks += 5;

    const obstacleM =
      pedActive === 1
        ? (((pedPosM - posM) % POLICY.corridor_m) + POLICY.corridor_m) % POLICY.corridor_m
        : POLICY.sensor_range_m;

    // Mode machine (boot ladder 1 s per step -> PROTECTIVE_STOP -> RESTRICTED -> CAUTION -> NORMAL in ~3 s)
    let reqMode: typeof mode = 'NORMAL';
    if (obstacleM < POLICY.near_stop_m) reqMode = 'PROTECTIVE_STOP';
    else if (obstacleM < POLICY.caution_distance_m) reqMode = 'CAUTION';

    const order = { NORMAL: 0, CAUTION: 1, RESTRICTED: 2, PROTECTIVE_STOP: 3 };
    if (order[reqMode] > order[mode]) {
      const prev = mode;
      mode = reqMode;
      modeEnteredAtMs = tMs;
      evSeq += 1;
      broadcast({ type: 'event', n: evSeq, t_ms: tMs, ev: 'mode', from: prev, to: mode, sensor_age_ms: 8.0, obstacle_m: obstacleM });
    } else if (order[reqMode] < order[mode] && tMs - modeEnteredAtMs >= POLICY.recover_ms) {
      const prev = mode;
      const rev = ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'] as const;
      mode = rev[order[mode] - 1]!;
      modeEnteredAtMs = tMs;
      evSeq += 1;
      broadcast({ type: 'event', n: evSeq, t_ms: tMs, ev: 'mode', from: prev, to: mode, sensor_age_ms: 8.0, obstacle_m: obstacleM });
    }

    capMps = Math.min(modeCap(mode), maxSafeSpeed(obstacleM));

    // Decision every 100 ms (every 2nd 50 ms step)
    if (ticks % 10 === 0) {
      cmdSeq += 1;
      evSeq += 1;
      const aiBlind = (faultFlags & 8) !== 0;
      const req = aiBlind || obstacleM >= POLICY.caution_distance_m ? 1.2 : maxSafeSpeed(obstacleM);
      const safe = maxSafeSpeed(obstacleM);
      const mCap = modeCap(mode);
      const effCap = Math.min(safe, mCap);
      const stopM = req * POLICY.reaction_s + (req * req) / (2 * POLICY.brake_decel_mps2) + POLICY.margin_m;

      let verdict: 'allow' | 'clamp' | 'reject' = 'allow';
      let reason = 'fresh_and_clear';
      let granted = req;

      if (mode === 'PROTECTIVE_STOP') {
        verdict = 'reject';
        reason = 'protective_stop_active';
        granted = 0;
        rejected += 1;
        leaseLeftMs = 0;
      } else if (effCap < 0.05) {
        verdict = 'reject';
        reason = 'obstacle_inside_stopping_envelope';
        granted = 0;
        rejected += 1;
        leaseLeftMs = 0;
      } else if (req > effCap + 1e-6) {
        verdict = 'clamp';
        reason = safe < mCap ? 'clamped_by_stopping_envelope' : 'clamped_by_operating_mode';
        granted = effCap;
        clamped += 1;
        leaseLeftMs = POLICY.lease_ms;
      } else {
        allowed += 1;
        leaseLeftMs = POLICY.lease_ms;
      }

      targetMps = granted;
      broadcast({
        type: 'event',
        n: evSeq,
        t_ms: tMs,
        ev: 'decision',
        cmd: cmdSeq,
        verdict,
        reason,
        req,
        granted,
        basis_age_ms: 10.0,
        sensor_age_ms: 8.0,
        obstacle_m: obstacleM,
        stopping_m: stopM,
        mode,
        decision_us: 8.4,
      });
    } else {
      leaseLeftMs = Math.max(0, leaseLeftMs - 50);
    }

    // Actuator kinematics (accelerate/brake)
    const desired = leaseLeftMs > 0 ? Math.min(targetMps, capMps) : 0;
    if (speedMps < desired) {
      speedMps = Math.min(desired, speedMps + POLICY.accel_mps2 * dt);
    } else if (speedMps > desired) {
      speedMps = Math.max(desired, speedMps - POLICY.brake_decel_mps2 * dt);
    }
    posM = (posM + speedMps * dt) % POLICY.corridor_m;

    broadcast({
      type: 'state',
      t_ms: tMs,
      robot: { pos_m: posM, speed_mps: speedMps, target_mps: targetMps, cap_mps: capMps, lease_left_ms: leaseLeftMs, governor_alive: 1 },
      gov: { mode, sensor_age_ms: 8, obstacle_m: obstacleM, allowed, clamped, rejected, last_decision_us: 8.4, max_decision_us: 14.1, ticks },
      ped: { active: pedActive, pos_m: pedPosM },
      faults: faultFlags,
      ai_restarts: 0,
      gov_restarts: 0,
      hog_active: 0,
    });
  }, 50);

  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.write(
      `${JSON.stringify({
        type: 'hello',
        protocol: 1,
        platform: { sysname: 'Linux', release: '6.18.0', machine: 'x86_64', node: 'host-sim-harness' },
        policy: POLICY,
        modes: ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'],
        faults: ['sensor_freeze', 'ai_delay', 'ai_malicious', 'ai_blind', 'ai_freeze', 'ai_crash', 'governor_kill', 'cpu_hog'],
        fault_injection: 1,
      })}\n`,
    );

    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx = buf.indexOf('\n');
      while (idx >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        idx = buf.indexOf('\n');
        if (!line) continue;
        const cmd = JSON.parse(line) as { cmd: string; name?: string; enable?: boolean; active?: boolean; ahead_m?: number };
        if (cmd.cmd === 'fault' && cmd.name === 'ai_blind') {
          faultFlags = cmd.enable === false ? faultFlags & ~8 : faultFlags | 8;
          sock.write('{"type":"ack","cmd":"fault","ok":true}\n');
          broadcast({ type: 'fault', t_ms: tMs, flags: faultFlags, active: faultFlags ? ['ai_blind'] : [] });
        } else if (cmd.cmd === 'pedestrian') {
          pedActive = cmd.active ? 1 : 0;
          if (cmd.active && typeof cmd.ahead_m === 'number') {
            pedPosM = (posM + cmd.ahead_m) % POLICY.corridor_m;
          }
          sock.write('{"type":"ack","cmd":"pedestrian","ok":true}\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        sendFaultAndPedestrian: () => {
          faultFlags |= 8;
          pedActive = 1;
          pedPosM = (posM + 3.0) % POLICY.corridor_m;
        },
        close: () =>
          new Promise((res) => {
            clearInterval(stepTimer);
            for (const s of sockets) s.destroy();
            server.close(() => res());
          }),
      });
    });
  });
}

function startBridgeProcess(targetPort: number, sessionDir: string): Promise<ChildProcess> {
  const proc = spawn('node', [path.join(REPO_ROOT, 'bridge/dist/index.js')], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '8787',
      TG_TARGET: `127.0.0.1:${targetPort}`,
      SESSION_DIR: sessionDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + 8000;
    const poll = async () => {
      try {
        const res = await fetch('http://127.0.0.1:8787/api/health');
        if (res.ok) {
          resolve(proc);
          return;
        }
      } catch {
        // retry
      }
      if (Date.now() > deadline) {
        proc.kill('SIGTERM');
        reject(new Error('Bridge failed to listen on :8787'));
        return;
      }
      setTimeout(poll, 100);
    };
    void poll();
  });
}

test.describe('Mission Control + 3D Twin (Prompt 4)', () => {
  test('boot ladder, pedestrian + ai_blind stop gap >= margin_m, screenshots & 15s recording', async ({ browser }) => {
    test.setTimeout(45_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    fs.mkdirSync(VIDEO_DIR, { recursive: true });
    const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-mission-sessions-'));

    const simProc = HAS_HOST_SIM ? spawn(HOST_SIM_BIN, ['30'], { stdio: 'ignore' }) : null;
    const fakeTarget = HAS_HOST_SIM ? null : await startScenarioTcpTarget(0);
    const targetPort = HAS_HOST_SIM ? 9000 : fakeTarget!.port;
    const bridgeProc = await startBridgeProcess(targetPort, sessionDir);

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const frameDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-screencast-'));
    const recordedFrames: Array<{ file: string; tsMs: number }> = [];
    let recording = true;

    cdp.on('Page.screencastFrame', async (evt) => {
      if (recording) {
        const idx = recordedFrames.length + 1;
        const fname = `frame-${String(idx).padStart(5, '0')}.png`;
        fs.writeFileSync(path.join(frameDir, fname), Buffer.from(evt.data, 'base64'));
        recordedFrames.push({ file: fname, tsMs: Date.now() });
      }
      try {
        await cdp.send('Page.screencastFrameAck', { sessionId: evt.sessionId });
      } catch {
        // session closed
      }
    });
    await cdp.send('Page.startScreencast', { format: 'png', maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 });

    const consoleErrors: string[] = [];
    const consoleWarnings: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning') consoleWarnings.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    try {
      await page.goto('http://127.0.0.1:4173/mission');
      await expect(page.getByTestId('link-pill')).toHaveText(/LIVE/, { timeout: 6000 });

      // 1. Verify boot reaches NORMAL in ~3-4 s
      await expect
        .poll(async () => page.evaluate(() => window.__TICKGUARD_STORE__?.getState().latestState?.gov.mode), {
          timeout: 6000,
        })
        .toBe('NORMAL');

      // Allow cruising briefly, then capture NORMAL screenshot
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'mission-normal.png') });

      // 2. Inject ai_blind + pedestrian ahead_m=3 via bridge WS command
      await page.evaluate(() => {
        const store = window.__TICKGUARD_STORE__!.getState();
        store.sendCommand({ cmd: 'fault', name: 'ai_blind', enable: true });
        store.sendCommand({ cmd: 'pedestrian', active: true, ahead_m: 3.0 });
      });

      // Wait for clamp verdict & capture CLAMP screenshot
      await expect
        .poll(
          async () => page.evaluate(() => window.__TICKGUARD_STORE__?.getState().latestDecision?.verdict),
          { timeout: 5000 },
        )
        .toBe('clamp');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'mission-clamp.png') });

      // Wait for robot to slow & stop and verify reject/envelope breach
      await expect
        .poll(
          async () =>
            page.evaluate(() => {
              const s = window.__TICKGUARD_STORE__?.getState().latestState;
              return s ? s.robot.speed_mps < 0.05 && s.ped.active === 1 : false;
            }),
          { timeout: 8000 },
        )
        .toBe(true);

      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'mission-reject.png') });

      // Assert stopped gap >= policy.margin_m directly from store, and ghost still requesting cruise speed
      const metrics = await page.evaluate(() => {
        const st = window.__TICKGUARD_STORE__!.getState();
        const s = st.latestState!;
        const p = st.hello!.policy;
        const d = st.latestDecision!;
        const events = st.eventRing.getAllEvents();
        const gap = (((s.ped.pos_m - s.robot.pos_m) % p.corridor_m) + p.corridor_m) % p.corridor_m;
        const sawClamp = events.some((e) => e.ev === 'decision' && e.verdict === 'clamp');
        const sawReject = events.some((e) => e.ev === 'decision' && e.verdict === 'reject');
        return {
          speed: s.robot.speed_mps,
          gap,
          margin: p.margin_m,
          ghostReq: d.req,
          sawClamp,
          sawReject,
        };
      });

      expect(metrics.speed).toBeLessThan(0.05);
      expect(metrics.gap).toBeGreaterThanOrEqual(metrics.margin);
      expect(metrics.ghostReq).toBeGreaterThan(1.0);
      expect(metrics.sawClamp).toBe(true);
      expect(metrics.sawReject).toBe(true);

      // Hold so total captured scenario spans >= 15 s
      await page.waitForTimeout(8000);

      // 3. Drop target -> LINK LOST screenshot
      if (fakeTarget) await fakeTarget.close();
      else if (simProc) simProc.kill('SIGTERM');

      await expect(page.getByTestId('link-pill')).toContainText('LINK LOST', { timeout: 3000 });
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'mission-link-lost.png') });

      // 4. Test Decision Ribbon click -> jumps to Replay at that instant
      const ribbonBox = await page.getByTestId('decision-ribbon-canvas').boundingBox();
      expect(ribbonBox).not.toBeNull();
      await page.getByTestId('decision-ribbon-canvas').click({
        position: { x: Math.max(10, Math.floor(ribbonBox!.width - 20)), y: 48 },
      });
      await expect(page).toHaveURL(/\/replay\?t_ms=/);

      expect(consoleErrors).toEqual([]);
      expect(consoleWarnings).toEqual([]);
    } finally {
      recording = false;
      await cdp.send('Page.stopScreencast').catch(() => {});
      await page.goto('about:blank').catch(() => {});
      await context.close();

      if (recordedFrames.length >= 2) {
        const concatLines = ['ffconcat version 1.0'];
        for (let i = 0; i < recordedFrames.length; i++) {
          const curr = recordedFrames[i]!;
          const next = recordedFrames[i + 1];
          const durSec = next ? Math.max(0.03, Math.min(2.0, (next.tsMs - curr.tsMs) / 1000)) : 0.2;
          concatLines.push(`file '${curr.file}'`);
          concatLines.push(`duration ${durSec.toFixed(3)}`);
        }
        concatLines.push(`file '${recordedFrames[recordedFrames.length - 1]!.file}'`);
        const concatFile = path.join(frameDir, 'frames.ffconcat');
        fs.writeFileSync(concatFile, concatLines.join('\n'), 'utf8');

        const outWebm = path.join(VIDEO_DIR, 'mission-pedestrian-15s.webm');
        await new Promise<void>((resolve) => {
          const ff = spawn(
            'ffmpeg',
            [
              '-y',
              '-f',
              'concat',
              '-safe',
              '0',
              '-i',
              concatFile,
              '-vf',
              'pad=ceil(iw/2)*2:ceil(ih/2)*2',
              '-c:v',
              'libvpx',
              '-b:v',
              '1500k',
              '-pix_fmt',
              'yuv420p',
              outWebm,
            ],
            { stdio: 'ignore' },
          );
          ff.once('exit', () => resolve());
          ff.once('error', () => resolve());
        });
      }
      fs.rmSync(frameDir, { recursive: true, force: true });

      if (fakeTarget) await fakeTarget.close().catch(() => {});
      if (simProc && !simProc.killed) simProc.kill('SIGTERM');
      bridgeProc.kill('SIGTERM');
      await new Promise<void>((res) => bridgeProc.once('exit', () => res()));
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });

  test('toggles cleanly between 3D twin and 2D map and back to 3D', async ({ page }) => {
    const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-toggle-sessions-'));
    const fakeTarget = await startScenarioTcpTarget(0);
    const bridgeProc = await startBridgeProcess(fakeTarget.port, sessionDir);

    const consoleErrors: string[] = [];
    const consoleWarnings: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning') consoleWarnings.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    try {
      await page.goto('http://127.0.0.1:4173/mission');
      await expect(page.getByTestId('link-pill')).toHaveText(/LIVE/, { timeout: 6000 });

      const toggleBtn = page.getByTestId('twin-dimension-toggle');
      const map2d = page.getByRole('img', { name: '2D top-down corridor digital twin' });
      const webglCanvas = page.getByTestId('twin-viewport-stage').locator('canvas');

      await expect(toggleBtn).toHaveText('3D');
      await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
      await expect(webglCanvas).toBeVisible();

      for (let round = 0; round < 2; round++) {
        // Switch 3D -> 2D
        await toggleBtn.click();
        await expect(toggleBtn).toHaveText('2D');
        await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
        await expect(map2d).toBeVisible();

        // Switch back 2D -> 3D
        await toggleBtn.click();
        await expect(toggleBtn).toHaveText('3D');
        await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
        await expect(map2d).toHaveCount(0);
        await expect(webglCanvas).toBeVisible();
      }

      expect(consoleErrors).toEqual([]);
      expect(consoleWarnings).toEqual([]);
    } finally {
      await page.goto('about:blank').catch(() => {});
      await fakeTarget.close().catch(() => {});
      bridgeProc.kill('SIGTERM');
      await new Promise<void>((res) => bridgeProc.once('exit', () => res()));
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
