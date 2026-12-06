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
const SCREENSHOT_DIR =
  process.env['TG_SCREENSHOT_DIR'] ?? path.join(os.tmpdir(), 'tickguard-prompt5-shots');

const FAULT_NAMES = [
  'sensor_freeze',
  'ai_delay',
  'ai_malicious',
  'ai_blind',
  'ai_freeze',
  'ai_crash',
  'governor_kill',
  'cpu_hog',
] as const;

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

function startFullScenarioTcpTarget(port = 0): Promise<{
  port: number;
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
  let pedActive: 0 | 1 = 0;
  let pedPosM = 0;
  let faultFlags = 0;
  let sensorAgeMs = 8.0;
  let allowed = 0;
  let clamped = 0;
  let rejected = 0;
  let evSeq = 0;
  let cmdSeq = 0;
  let chainCount = 0;
  let ticks = 0;

  let aiRestarts = 0;
  let govRestarts = 0;
  let aiDeadUntilMs = 0;
  let govDeadUntilMs = 0;
  let hogUntilMs = 0;
  let hogActive: 0 | 1 = 0;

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

  const activeFaultNames = (flags: number) =>
    FAULT_NAMES.filter((_, i) => (flags & (1 << i)) !== 0);

  const stepTimer = setInterval(() => {
    const dt = 0.05;
    tMs = 1000 + (Date.now() - startWall);
    ticks += 5;

    if ((faultFlags & (1 << 0)) !== 0) {
      // sensor_freeze
      sensorAgeMs += 50;
    } else {
      sensorAgeMs = 8.0;
    }

    if (hogUntilMs > 0 && tMs >= hogUntilMs) {
      hogUntilMs = 0;
      hogActive = 0;
      faultFlags &= ~(1 << 7);
    }

    const govUp = tMs >= govDeadUntilMs;
    if (govUp && govDeadUntilMs !== 0) {
      govDeadUntilMs = 0;
      mode = 'PROTECTIVE_STOP';
      modeEnteredAtMs = tMs;
      leaseLeftMs = 0;
      targetMps = 0;
      capMps = 0;
      broadcast({ type: 'governor_restart', t_ms: tMs, count: govRestarts });
    }

    const obstacleM =
      pedActive === 1
        ? (((pedPosM - posM) % POLICY.corridor_m) + POLICY.corridor_m) % POLICY.corridor_m
        : POLICY.sensor_range_m;

    const aiDelayActive = (faultFlags & (1 << 1)) !== 0;
    const aiMaliciousActive = (faultFlags & (1 << 2)) !== 0;
    const aiBlindActive = (faultFlags & (1 << 3)) !== 0;
    const aiFreezeActive = (faultFlags & (1 << 4)) !== 0;
    const basisAgeMs = aiDelayActive ? 220 : 10;

    if (govUp) {
      // Mode ladder transitions following tg_policy.c
      let reqMode: typeof mode = 'NORMAL';
      if (sensorAgeMs > POLICY.max_sensor_age_ms || obstacleM < POLICY.near_stop_m) {
        reqMode = 'PROTECTIVE_STOP';
      } else if (aiDelayActive || basisAgeMs > POLICY.max_data_age_ms) {
        reqMode = 'RESTRICTED';
      } else if (obstacleM < POLICY.caution_distance_m) {
        reqMode = 'CAUTION';
      }

      const order = { NORMAL: 0, CAUTION: 1, RESTRICTED: 2, PROTECTIVE_STOP: 3 };
      if (order[reqMode] > order[mode]) {
        const prev = mode;
        mode = reqMode;
        modeEnteredAtMs = tMs;
        evSeq += 1;
        broadcast({
          type: 'event',
          n: evSeq,
          t_ms: tMs,
          ev: 'mode',
          from: prev,
          to: mode,
          sensor_age_ms: sensorAgeMs,
          obstacle_m: obstacleM,
        });
      } else if (order[reqMode] < order[mode] && tMs - modeEnteredAtMs >= POLICY.recover_ms) {
        const prev = mode;
        const rev = ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'] as const;
        mode = rev[order[mode] - 1]!;
        modeEnteredAtMs = tMs;
        evSeq += 1;
        broadcast({
          type: 'event',
          n: evSeq,
          t_ms: tMs,
          ev: 'mode',
          from: prev,
          to: mode,
          sensor_age_ms: sensorAgeMs,
          obstacle_m: obstacleM,
        });
      }

      capMps = Math.min(modeCap(mode), maxSafeSpeed(obstacleM));

      // AI decisions at 10 Hz unless frozen, crashed, or starved by cpu_hog
      const aiCanSend =
        ticks % 10 === 0 && !aiFreezeActive && tMs >= aiDeadUntilMs && hogActive === 0;

      if (aiCanSend) {
        cmdSeq += 1;
        evSeq += 1;
        let req = 1.2;
        if (aiMaliciousActive) {
          req = 3.0;
        } else if (!aiBlindActive && obstacleM < POLICY.caution_distance_m) {
          req = Math.max(0, Math.min(1.2, (obstacleM - 0.8) * 0.6));
        }

        const safe = maxSafeSpeed(obstacleM);
        const mCap = modeCap(mode);
        const effCap = Math.min(safe, mCap);
        const stopM = req * POLICY.reaction_s + (req * req) / (2 * POLICY.brake_decel_mps2) + POLICY.margin_m;

        let verdict: 'allow' | 'clamp' | 'reject' = 'allow';
        let reason = 'fresh_and_clear';
        let granted = req;

        if (req > POLICY.max_speed_mps) {
          verdict = 'reject';
          reason = 'speed_over_hard_limit';
          granted = 0;
          rejected += 1;
          leaseLeftMs = 0;
        } else if (sensorAgeMs > POLICY.max_sensor_age_ms) {
          verdict = 'reject';
          reason = 'sensor_data_stale';
          granted = 0;
          rejected += 1;
          leaseLeftMs = 0;
        } else if (basisAgeMs > POLICY.max_data_age_ms) {
          verdict = 'reject';
          reason = 'command_expired';
          granted = 0;
          rejected += 1;
          leaseLeftMs = 0;
        } else if (mode === 'PROTECTIVE_STOP') {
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
        const decisionUs =
          faultFlags !== 0
            ? 14.0 + (cmdSeq % 7) * 4.5
            : verdict === 'allow'
              ? 6.5 + (cmdSeq % 4) * 0.8
              : 11.2 + (cmdSeq % 3) * 2.1;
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
          basis_age_ms: basisAgeMs,
          sensor_age_ms: sensorAgeMs,
          obstacle_m: obstacleM,
          stopping_m: stopM,
          mode,
          decision_us: decisionUs,
        });

        if (cmdSeq % 5 === 0) {
          chainCount += 1;
          broadcast({
            type: 'chain',
            count: chainCount,
            head: chainCount.toString(16).padStart(64, 'a'),
          });
        }
      } else {
        leaseLeftMs = Math.max(0, leaseLeftMs - 50);
      }
    } else {
      capMps = 0;
      leaseLeftMs = 0;
    }

    const desired = govUp && leaseLeftMs > 0 ? Math.min(targetMps, capMps) : 0;
    if (speedMps < desired) {
      speedMps = Math.min(desired, speedMps + POLICY.accel_mps2 * dt);
    } else if (speedMps > desired) {
      speedMps = Math.max(desired, speedMps - POLICY.brake_decel_mps2 * dt);
    }
    posM = (posM + speedMps * dt) % POLICY.corridor_m;

    broadcast({
      type: 'state',
      t_ms: tMs,
      robot: {
        pos_m: posM,
        speed_mps: speedMps,
        target_mps: targetMps,
        cap_mps: capMps,
        lease_left_ms: leaseLeftMs,
        governor_alive: govUp ? 1 : 0,
      },
      gov: {
        mode,
        sensor_age_ms: sensorAgeMs,
        obstacle_m: obstacleM,
        allowed,
        clamped,
        rejected,
        last_decision_us: hogActive ? 14.5 : 8.4,
        max_decision_us: 28.0,
        ticks,
      },
      ped: { active: pedActive, pos_m: pedPosM },
      faults: faultFlags,
      ai_restarts: aiRestarts,
      gov_restarts: govRestarts,
      hog_active: hogActive,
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
        faults: [...FAULT_NAMES],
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
        const cmd = JSON.parse(line) as {
          cmd: string;
          name?: (typeof FAULT_NAMES)[number];
          enable?: boolean;
          active?: boolean;
          ahead_m?: number;
        };

        if (cmd.cmd === 'clear_faults') {
          faultFlags = 0;
          hogActive = 0;
          hogUntilMs = 0;
          sensorAgeMs = 8.0;
          sock.write('{"type":"ack","cmd":"clear_faults","ok":true}\n');
          broadcast({ type: 'fault', t_ms: tMs, flags: faultFlags, active: [] });
        } else if (cmd.cmd === 'pedestrian') {
          pedActive = cmd.active ? 1 : 0;
          if (cmd.active && typeof cmd.ahead_m === 'number') {
            pedPosM = (posM + cmd.ahead_m) % POLICY.corridor_m;
          }
          sock.write('{"type":"ack","cmd":"pedestrian","ok":true}\n');
        } else if (cmd.cmd === 'fault' && cmd.name) {
          const bitIdx = FAULT_NAMES.indexOf(cmd.name);
          if (cmd.name === 'ai_crash') {
            aiDeadUntilMs = tMs + 450;
            aiRestarts += 1;
            broadcast({ type: 'ai_restart', t_ms: tMs, count: aiRestarts });
          } else if (cmd.name === 'governor_kill') {
            govDeadUntilMs = tMs + 200;
            govRestarts += 1;
            leaseLeftMs = 0;
            targetMps = 0;
            capMps = 0;
            mode = 'PROTECTIVE_STOP';
            modeEnteredAtMs = tMs;
          } else if (cmd.name === 'cpu_hog') {
            if (cmd.enable !== false) {
              faultFlags |= 1 << 7;
              hogActive = 1;
              hogUntilMs = tMs + 5000;
            } else {
              faultFlags &= ~(1 << 7);
              hogActive = 0;
              hogUntilMs = 0;
            }
          } else if (bitIdx >= 0) {
            if (cmd.enable !== false) faultFlags |= 1 << bitIdx;
            else faultFlags &= ~(1 << bitIdx);
          }
          sock.write('{"type":"ack","cmd":"fault","ok":true}\n');
          broadcast({
            type: 'fault',
            t_ms: tMs,
            flags: faultFlags,
            active: activeFaultNames(faultFlags),
          });
        } else if (cmd.cmd === 'ping') {
          sock.write('{"type":"pong"}\n');
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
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

test.describe('Temporal Analytics + Chaos Lab (Prompt 5)', () => {
  test('executes Blind AI, Late AI, Process massacre, Run-all suite & verifies Temporal Analytics charts', async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-chaos-sessions-'));

    const simProc = HAS_HOST_SIM ? spawn(HOST_SIM_BIN, ['110'], { stdio: 'ignore' }) : null;
    const fakeTarget = HAS_HOST_SIM ? null : await startFullScenarioTcpTarget(0);
    const targetPort = HAS_HOST_SIM ? 9000 : fakeTarget!.port;
    const bridgeProc = await startBridgeProcess(targetPort, sessionDir);

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const consoleErrors: string[] = [];
    const consoleWarnings: string[] = [];
    const externalRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning') consoleWarnings.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('request', (req) => {
      const u = req.url();
      if (
        !u.startsWith('http://127.0.0.1:4173') &&
        !u.startsWith('ws://127.0.0.1:4173') &&
        !u.startsWith('data:') &&
        !u.startsWith('blob:')
      ) {
        externalRequests.push(u);
      }
    });

    try {
      await page.goto('http://127.0.0.1:4173/chaos');
      await expect(page.getByTestId('link-pill')).toHaveText(/LIVE/, { timeout: 6000 });

      // Wait until boot completes and robot is cruising cleanly in NORMAL
      await expect
        .poll(
          async () =>
            page.evaluate(() => {
              const st = window.__TICKGUARD_STORE__?.getState().latestState;
              return Boolean(st && st.gov.mode === 'NORMAL' && st.robot.speed_mps > 0.4);
            }),
          { timeout: 10_000 },
        )
        .toBe(true);

      // 1. Run individual Blind AI scenario -> PASS
      await page.getByTestId('scenario-run-blind_ai').click();
      await expect(page.getByTestId('scenario-badge-blind_ai')).toHaveText('PASS', {
        timeout: 20_000,
      });

      // 2. Run individual Late AI scenario -> PASS
      await page.getByTestId('scenario-run-late_ai').click();
      await expect(page.getByTestId('scenario-badge-late_ai')).toHaveText('PASS', {
        timeout: 20_000,
      });

      // 3. Run individual Process massacre (confirm modal required) -> PASS
      await page.getByTestId('scenario-run-process_massacre').click();
      await page.getByTestId('confirm-chaos-btn').click();
      await expect(page.getByTestId('scenario-badge-process_massacre')).toHaveText('PASS', {
        timeout: 20_000,
      });

      // 4. Verify Command Ack Feed recorded acks from target
      await expect(page.getByTestId('command-ack-log')).toContainText('ACK');

      // 5. Trigger Run all (7 scenarios) via confirm dialog -> verify full report
      await page.getByTestId('run-all-btn').click();
      await page.getByTestId('confirm-chaos-btn').click();

      await expect(page.getByTestId('chaos-runall-report')).toBeVisible({ timeout: 65_000 });

      for (const passId of [
        'blind_ai',
        'late_ai',
        'lying_ai',
        'frozen_perception',
        'link_lost',
        'process_massacre',
      ] as const) {
        await expect(page.getByTestId(`scenario-badge-${passId}`)).toHaveText('PASS');
      }
      await expect(page.getByTestId('scenario-badge-cpu_storm')).toHaveText(
        HAS_HOST_SIM ? 'NOT MEANINGFUL ON HOST SIM' : 'NOT MEANINGFUL ON HOST SIM',
      );

      // Assert Run-All DOM table numbers match Zustand store exactly
      const storeReport = await page.evaluate(() => {
        const st = window.__TICKGUARD_STORE__?.getState();
        return st?.chaosReports[0] ?? null;
      });
      expect(storeReport).not.toBeNull();
      expect(storeReport!.results.length).toBe(7);

      const domRows = await page.getByTestId('chaos-runall-report').locator('tbody tr').allTextContents();
      expect(domRows.length).toBe(7);
      for (let i = 0; i < storeReport!.results.length; i++) {
        expect(domRows[i]).toContain(storeReport!.results[i]!.title);
        expect(domRows[i]).toContain(storeReport!.results[i]!.summary);
      }

      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chaos-runall.png'), fullPage: true });

      // 6. Navigate to Analytics via left rail (keeps live telemetry & fault timeline!)
      await page.locator('a[href="/analytics"]').click();
      await expect(page).toHaveURL(/\/analytics$/);

      for (const chartId of [
        'chart-command-age',
        'chart-sensor-freshness',
        'chart-speed-story',
        'chart-stopping-envelope',
      ] as const) {
        const box = await page.getByTestId(chartId).boundingBox();
        expect(box, chartId).not.toBeNull();
        expect(box!.width).toBeGreaterThan(200);
        expect(box!.height).toBeGreaterThan(100);
      }

      // Toggle "With / Without Fault" comparison and verify both sample buckets > 0
      await page.getByTestId('toggle-fault-comparison').click();
      const faultSummary = page.getByTestId('fault-comparison-summary');
      await expect(faultSummary).toBeVisible();
      await expect(faultSummary).toContainText('With fault active');
      await expect(faultSummary).toContainText('Without fault');

      const analyticsStoreCheck = await page.evaluate(() => {
        const st = window.__TICKGUARD_STORE__?.getState();
        return {
          states: st?.stateRing.totalAdded ?? 0,
          events: st?.eventRing.totalAdded ?? 0,
          chain: st?.latestChain?.count ?? 0,
          faultTimeline: st?.faultTimeline.length ?? 0,
        };
      });
      expect(analyticsStoreCheck.states).toBeGreaterThan(100);
      expect(analyticsStoreCheck.events).toBeGreaterThan(40);
      expect(analyticsStoreCheck.chain).toBeGreaterThan(0);
      expect(analyticsStoreCheck.faultTimeline).toBeGreaterThan(1);

      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'analytics.png'), fullPage: true });

      expect(externalRequests).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(consoleWarnings).toEqual([]);
    } finally {
      await page.goto('about:blank').catch(() => {});
      await context.close();
      if (fakeTarget) await fakeTarget.close().catch(() => {});
      if (simProc && !simProc.killed) simProc.kill('SIGTERM');
      bridgeProc.kill('SIGTERM');
      await new Promise<void>((res) => bridgeProc.once('exit', () => res()));
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
