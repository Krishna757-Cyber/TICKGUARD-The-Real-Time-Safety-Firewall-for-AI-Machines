import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');
const SAMPLE_CAPTURE_PATH = path.join(REPO_ROOT, 'docs/sample_capture.ndjson');
const SAMPLE_EVIDENCE_PATH = path.join(REPO_ROOT, 'docs/sample_evidence_log.jsonl');
const EXPECTED_HEAD = 'd30569fb33332c8f1c0c68d511c254db12e6b97ea3aa92206dc4742635499afd';

const SCREENSHOT_DIR =
  process.env['TG_SCREENSHOT_DIR'] ?? path.join(os.tmpdir(), 'tickguard-prompt6-shots');

function startEvidenceTcpTarget(port = 0): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const captureLines = fs
    .readFileSync(SAMPLE_CAPTURE_PATH, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.length > 0);
  const evidenceLines = fs
    .readFileSync(SAMPLE_EVIDENCE_PATH, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.length > 0);

  const helloLine = captureLines.find((l) => l.includes('"type":"hello"'))!;
  const stateLine = captureLines.find((l) => l.includes('"type":"state"'))!;
  const chainLine = JSON.stringify({
    type: 'chain',
    count: evidenceLines.length,
    head: EXPECTED_HEAD,
  });

  const sockets = new Set<net.Socket>();
  const timer = setInterval(() => {
    for (const s of sockets) {
      if (!s.destroyed) {
        s.write(`${stateLine}\n`);
      }
    }
  }, 150);

  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));

    sock.write(`${helloLine}\n`);
    sock.write(`${stateLine}\n`);
    sock.write(`${chainLine}\n`);

    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx = buf.indexOf('\n');
      while (idx >= 0) {
        const raw = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        idx = buf.indexOf('\n');
        if (!raw) continue;
        const cmd = JSON.parse(raw) as { cmd: string; max?: number };
        if (cmd.cmd === 'get_log') {
          const max = Math.max(1, Math.min(5000, cmd.max ?? 5000));
          const slice = evidenceLines.slice(-max);
          for (const line of slice) {
            if (line.startsWith('{')) {
              sock.write(`{"type":"log",${line.slice(1)}\n`);
            }
          }
          sock.write(`${JSON.stringify({ type: 'log_end', lines: slice.length })}\n`);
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
            clearInterval(timer);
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

test.describe('Incident Replay & Evidence Vault (Prompt 6)', () => {
  test('replays 60s capture with 0-mismatch audit, captures Why? states, verifies hash chain, and detects all 3 tamper modes', async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const sessionDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-replay-sessions-'));

    const fakeTarget = await startEvidenceTcpTarget(0);
    const bridgeProc = await startBridgeProcess(fakeTarget.port, sessionDir);

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
      permissions: ['clipboard-read', 'clipboard-write'],
    });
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
        !u.startsWith('blob:') &&
        !u.startsWith('file://')
      ) {
        externalRequests.push(u);
      }
    });

    try {
      await page.goto('http://127.0.0.1:4173/replay');
      await expect(page.getByTestId('link-pill')).toHaveText(/LIVE/, { timeout: 6000 });

      // 1. Load 60.57 s real recording (docs/sample_capture.ndjson) via NDJSON loader
      await page.getByTestId('replay-file-input').setInputFiles(SAMPLE_CAPTURE_PATH);

      await expect(page.getByTestId('replay-audit-banner')).toContainText(
        '588 decisions re-derived · 0 mismatches',
        { timeout: 10_000 },
      );
      await expect(page.getByText('REPLAY').first()).toBeVisible();

      // 2. Capture Why? for PROTECTIVE_STOP (starts at ev #1, t_ms=858226.104)
      await expect(page.getByTestId('replay-why-panel')).toContainText('PROTECTIVE_STOP');
      await expect(page.getByTestId('replay-why-panel')).toContainText('protective_stop_active');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'why-protective-stop.png'), fullPage: true });

      // 3. Scrub to clamp decision (ev #12, t_ms=859233.589, clamped_by_operating_mode)
      const scrubber = page.getByTestId('replay-scrubber');
      await scrubber.fill('859234');
      await expect(page.getByTestId('replay-why-panel')).toContainText('CLAMP');
      await expect(page.getByTestId('replay-why-panel')).toContainText('0.400');
      await expect(page.getByTestId('replay-why-panel')).toContainText('clamped_by_operating_mode');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'why-clamp.png'), fullPage: true });

      // 4. Scrub directly to non-stop reject incident (`command_expired` in NORMAL mode, t_ms=879151.353)
      await scrubber.fill('879152');
      await expect(page.getByTestId('replay-why-panel')).toContainText('command_expired');
      await expect(page.getByTestId('replay-why-panel')).toContainText('0.000');
      await expect(page.getByTestId('replay-why-panel')).toContainText('301.8');
      await expect(page.getByTestId('replay-why-panel')).toContainText('REJECT');
      await expect(page.getByTestId('replay-why-panel')).toContainText('YES');
      await expect(page.getByTestId('causal-chain-list')).toContainText('command_expired');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'why-reject.png'), fullPage: true });

      // Verify Next / Prev incident & decision step buttons work cleanly
      await page.getByTestId('prev-incident-btn').click();
      await page.getByTestId('next-incident-btn').click();
      await page.getByTestId('next-decision-btn').click();
      await page.getByTestId('prev-decision-btn').click();

      // 5. Exercise 60 fps scrub across the 60 s timeline + play/pause
      const minAttr = Number(await scrubber.getAttribute('min'));
      const maxAttr = Number(await scrubber.getAttribute('max'));
      const scrubStart = Date.now();
      for (let i = 0; i < 40; i++) {
        const val = Math.round(minAttr + ((maxAttr - minAttr) * i) / 39);
        await scrubber.fill(String(val));
      }
      const scrubElapsedMs = Date.now() - scrubStart;
      expect(scrubElapsedMs).toBeLessThan(4000);

      await page.getByTestId('replay-play-btn').click();
      await expect(page.getByTestId('replay-play-btn')).toContainText('Pause');
      await page.waitForTimeout(250);
      await page.getByTestId('replay-play-btn').click();

      // 6. Export self-contained Incident Report HTML
      const [incDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-incident-report-btn').click(),
      ]);
      const incidentReportPath = path.join(SCREENSHOT_DIR, 'incident-report.html');
      await incDl.saveAs(incidentReportPath);
      const incHtml = fs.readFileSync(incidentReportPath, 'utf8');
      expect(incHtml).not.toMatch(/https?:\/\//i);
      expect(incHtml).toContain('588 decisions re-derived · 0 mismatches');
      expect(incHtml).toContain('Demonstration evidence for a prototype. Not a safety certification.');

      // 7. Navigate to Evidence Vault
      await page.locator('a[href="/evidence"]').click();
      await expect(page).toHaveURL(/\/evidence$/);
      await expect(page.getByTestId('live-chain-head')).toContainText(EXPECTED_HEAD);

      // 8. Click Fetch log (max 5000) -> verify 200 records in browser with crypto.subtle
      await page.getByTestId('fetch-log-btn').click();
      await expect(page.getByTestId('verify-result-ok')).toContainText('INTACT: 200 records verified', {
        timeout: 10_000,
      });
      await expect(page.getByTestId('verified-chain-head')).toContainText(EXPECTED_HEAD);
      await expect(page.getByTestId('head-comparison-note')).toContainText('matches live target chain head');

      // Test CLI copy + virtualised explorer
      await page.getByTestId('copy-cli-btn').click();
      await expect(page.getByTestId('evidence-log-scroller')).toBeVisible();

      // 9. Tamper Demo (LOCAL COPY ONLY) — all 3 tamper actions caught cleanly
      await expect(page.getByTestId('local-copy-badge')).toContainText('LOCAL COPY ONLY');

      // 9a. Flip a field -> content_modified on line #101
      await page.getByTestId('tamper-flip-btn').click();
      await expect(page.getByTestId('verify-result-failed')).toContainText('line: #101 (content_modified)');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'tamper-flip.png'), fullPage: true });

      // Restore untouched
      await page.getByTestId('tamper-restore-btn').click();
      await expect(page.getByTestId('verify-result-ok')).toContainText('INTACT: 200 records verified');

      // 9b. Delete a record -> link_broken on line #2
      await page.getByTestId('tamper-delete-btn').click();
      await expect(page.getByTestId('verify-result-failed')).toContainText('line: #2 (link_broken)');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'tamper-delete.png'), fullPage: true });

      // Restore untouched
      await page.getByTestId('tamper-restore-btn').click();
      await expect(page.getByTestId('verify-result-ok')).toContainText('INTACT: 200 records verified');

      // 9c. Reorder two records -> link_broken on line #67
      await page.getByTestId('tamper-reorder-btn').click();
      await expect(page.getByTestId('verify-result-failed')).toContainText('line: #67 (link_broken)');
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'tamper-reorder.png'), fullPage: true });

      // Restore untouched before Evidence Pack export
      await page.getByTestId('tamper-restore-btn').click();
      await expect(page.getByTestId('verify-result-ok')).toContainText('INTACT: 200 records verified');

      // 10. Download JSONL & Evidence Pack HTML
      const [jsonlDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('download-jsonl-btn').click(),
      ]);
      const jsonlOutPath = path.join(SCREENSHOT_DIR, 'tickguard_incidents.jsonl');
      await jsonlDl.saveAs(jsonlOutPath);
      expect(fs.readFileSync(jsonlOutPath, 'utf8').trim().split(/\r?\n/).length).toBe(200);

      const [packDl] = await Promise.all([
        page.waitForEvent('download'),
        page.getByTestId('export-evidence-pack-btn').click(),
      ]);
      const evidencePackPath = path.join(SCREENSHOT_DIR, 'evidence-pack.html');
      await packDl.saveAs(evidencePackPath);
      const packHtml = fs.readFileSync(evidencePackPath, 'utf8');
      expect(packHtml).not.toMatch(/https?:\/\//i);
      expect(packHtml).toContain(EXPECTED_HEAD);
      expect(packHtml).toContain('INTACT: 200 records verified');
      expect(packHtml).toContain('Demonstration evidence for a prototype. Not a safety certification.');

      // 11. Open exported HTML reports offline in Chromium cleanly
      const offlinePage = await context.newPage();
      await offlinePage.setContent(incHtml, { waitUntil: 'load' });
      await expect(offlinePage.getByText('TICKGUARD Incident Replay Report')).toBeVisible();
      await offlinePage.setContent(packHtml, { waitUntil: 'load' });
      await expect(offlinePage.getByText('TICKGUARD Accountability Evidence Pack')).toBeVisible();
      await offlinePage.close();

      expect(externalRequests).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(consoleWarnings).toEqual([]);
    } finally {
      await page.goto('about:blank').catch(() => {});
      await context.close();
      await fakeTarget.close().catch(() => {});
      bridgeProc.kill('SIGTERM');
      await new Promise<void>((res) => bridgeProc.once('exit', () => res()));
      fs.rmSync(sessionDir, { recursive: true, force: true });
    }
  });
});
