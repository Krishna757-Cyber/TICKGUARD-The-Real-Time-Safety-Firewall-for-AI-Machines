import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');
const SCREENSHOT_DIR = process.env['TG_SCREENSHOT_DIR'] ?? path.join(os.tmpdir(), 'tickguard-screenshots');

const captureLines = fs
  .readFileSync(path.join(REPO_ROOT, 'docs/sample_capture.ndjson'), 'utf8')
  .split('\n')
  .filter(Boolean);

const LINUX_HELLO = captureLines.find((l) => l.includes('"type":"hello"'))!;
const QNX_HELLO = LINUX_HELLO.replace('"sysname":"Linux"', '"sysname":"QNX"')
  .replace('"release":"6.18.44-fc-v1252"', '"release":"8.0.0"')
  .replace('"machine":"x86_64"', '"machine":"x86pc"')
  .replace('"node":"vm"', '"node":"qnx-vm"');
const STATE_LINES = captureLines.filter((l) => l.includes('"type":"state"'));
const EVENT_LINES = captureLines.filter((l) => l.includes('"type":"event"'));
const CHAIN_LINE = captureLines.find((l) => l.includes('"type":"chain"'))!;

interface FakeTarget {
  port: number;
  close: () => Promise<void>;
}

function startTargetServer(port: number, helloLine: string): Promise<FakeTarget> {
  const sockets = new Set<net.Socket>();
  const timers: NodeJS.Timeout[] = [];

  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.write(`${helloLine}\n`);
    let si = 0;
    let ei = 0;
    sock.write(`${STATE_LINES[si++ % STATE_LINES.length]}\n`);
    sock.write(`${CHAIN_LINE}\n`);
    sock.write(`${EVENT_LINES[ei++ % EVENT_LINES.length]}\n`);

    const st = setInterval(() => {
      if (!sock.destroyed) sock.write(`${STATE_LINES[si++ % STATE_LINES.length]}\n`);
    }, 100);
    const ev = setInterval(() => {
      if (!sock.destroyed) sock.write(`${EVENT_LINES[ei++ % EVENT_LINES.length]}\n`);
    }, 200);
    timers.push(st, ev);
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        close: () =>
          new Promise((res) => {
            for (const t of timers) clearInterval(t);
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

test.describe('Dashboard Foundation (Prompt 3)', () => {
  test('styleguide, accessibility, offline fonts, LIVE/host-sim banner, LINK LOST & recovery', async ({ page }) => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-e2e-sessions-'));

    const consoleErrors: string[] = [];
    const consoleWarnings: string[] = [];
    const externalRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning') consoleWarnings.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1') && !url.startsWith('ws://127.0.0.1') && !url.startsWith('data:')) {
        externalRequests.push(url);
      }
    });

    // Reserve an ephemeral target port first, start target with Linux hello, then start bridge.
    let target = await startTargetServer(0, LINUX_HELLO);
    const targetPort = target.port;
    const bridgeProc = await startBridgeProcess(targetPort, sessionDir);

    try {
      // 1. LIVE-with-banner (host-sim Linux target)
      await page.goto('/mission');
      await expect(page.getByTestId('link-pill')).toHaveText(/LIVE/, { timeout: 8000 });
      await expect(page.getByTestId('host-sim-banner')).toContainText('NOT RUNNING ON QNX — HOST SIMULATION');
      await expect(page.getByTestId('uptime-value')).not.toHaveText('—');
      await expect(page.getByTestId('chain-status')).not.toHaveText('—');

      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'live-with-banner.png'), fullPage: false });

      // 2. /styleguide + accessibility checks
      await page.goto('/styleguide');
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Styleguide');
      const a11yAudit = await page.evaluate(() => {
        const navs = document.querySelectorAll('nav[aria-label]');
        const mains = document.querySelectorAll('main');
        const h1s = document.querySelectorAll('h1');
        const buttons = [...document.querySelectorAll('button, a')];
        const unlabeled = buttons
          .filter((el) => !el.textContent?.trim() && !el.getAttribute('aria-label'))
          .map((el) => el.outerHTML.slice(0, 80));
        const htmlLang = document.documentElement.getAttribute('lang');
        const mainLandmark = document.getElementById('main-content');
        const horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth;
        return {
          title: document.title,
          htmlLang,
          navCount: navs.length,
          mainCount: mains.length,
          hasMainId: Boolean(mainLandmark),
          h1Count: h1s.length,
          unlabeled,
          horizontalOverflow,
          fontsLoaded: document.fonts.size,
        };
      });
      expect(a11yAudit.title).toContain('TICKGUARD');
      expect(a11yAudit.htmlLang).toBe('en');
      expect(a11yAudit.navCount).toBeGreaterThanOrEqual(1);
      expect(a11yAudit.mainCount).toBe(1);
      expect(a11yAudit.hasMainId).toBe(true);
      expect(a11yAudit.h1Count).toBe(1);
      expect(a11yAudit.unlabeled).toEqual([]);
      expect(a11yAudit.horizontalOverflow).toBe(false);
      expect(a11yAudit.fontsLoaded).toBeGreaterThanOrEqual(3);

      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'styleguide.png'), fullPage: true });

      // 3. Keyboard shortcuts: 1 navigates to /mission, ? opens help, Space freezes view
      await page.keyboard.press('1');
      await expect(page).toHaveURL(/\/mission$/);
      await page.keyboard.press('?');
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toBeHidden();
      await page.keyboard.press('Space');
      await expect(page.getByTestId('frozen-badge')).toBeVisible();
      await page.keyboard.press('Space');
      await expect(page.getByTestId('frozen-badge')).toBeHidden();

      // 4. Stop target -> LINK LOST within 2 s and live values turn grey/stale
      await target.close();
      await expect(page.getByTestId('link-pill')).toContainText('LINK LOST', { timeout: 2000 });
      await expect(page.getByTestId('uptime-value')).toHaveClass(/stale-value/);
      await expect(page.getByTestId('fault-count')).toHaveClass(/stale-value/);
      await expect(page.getByTestId('chain-status')).toHaveClass(/stale-value/);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'link-lost.png'), fullPage: false });

      // 5. Restart target (as QNX platform) -> recovers LIVE without page refresh, banner disappears
      target = await startTargetServer(targetPort, QNX_HELLO);
      await expect(page.getByTestId('link-pill')).toHaveText(/LIVE/, { timeout: 6000 });
      await expect(page.getByTestId('host-sim-banner')).toHaveCount(0);
      await expect(page.getByTestId('platform-badge')).toContainText('QNX 8.0.0 · x86pc · qnx-vm');
      await expect(page.getByTestId('uptime-value')).not.toHaveClass(/stale-value/);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'live-qnx.png'), fullPage: false });

      // 6. Verify 1280x720 minimum responsive layout has no horizontal overflow
      await page.setViewportSize({ width: 1280, height: 720 });
      const overflow1280 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow1280).toBe(false);

      expect(externalRequests).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(consoleWarnings).toEqual([]);
      await page.goto('about:blank');
      await page.close();
    } finally {
      await target.close();
      bridgeProc.kill('SIGTERM');
      await new Promise<void>((res) => bridgeProc.once('exit', () => res()));
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
