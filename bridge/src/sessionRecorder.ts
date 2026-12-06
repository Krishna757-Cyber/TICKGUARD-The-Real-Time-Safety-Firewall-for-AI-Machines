import fs from 'node:fs/promises';
import { createReadStream, type ReadStream } from 'node:fs';
import path from 'node:path';
import type { SessionInfo } from '@tickguard/protocol';

const VALID_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.ndjson$/;

export function isValidSessionId(id: string): boolean {
  if (!id || id.includes('..') || id.includes('/') || id.includes('\\') || id.includes('\0') || id.includes('%')) {
    return false;
  }
  return VALID_SESSION_ID_RE.test(id);
}

export function formatSessionFilename(date: Date, part = 0): string {
  const isoSafe = date.toISOString().replace(/:/g, '-');
  return part === 0 ? `${isoSafe}.ndjson` : `${isoSafe}_p${String(part).padStart(4, '0')}.ndjson`;
}

export interface SessionRecorderOptions {
  maxFileBytes?: number;
  now?: () => Date;
}

export interface ResolvedSessionFile {
  id: string;
  filePath: string;
  sizeBytes: number;
}

export class SessionRecorder {
  private readonly sessionDir: string;
  private readonly maxFileBytes: number;
  private readonly now: () => Date;
  private handle: fs.FileHandle | null = null;
  private currentFilePath: string | null = null;
  private currentSessionId: string | null = null;
  private currentBytes = 0;
  private totalBytes = 0;
  private writeQueue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(sessionDir: string, options: SessionRecorderOptions = {}) {
    this.sessionDir = path.resolve(sessionDir);
    this.maxFileBytes = options.maxFileBytes ?? 100 * 1024 * 1024;
    this.now = options.now ?? (() => new Date());
  }

  async init(): Promise<void> {
    await fs.mkdir(this.sessionDir, { recursive: true });
  }

  getActiveSessionId(): string | null {
    return this.currentSessionId;
  }

  getTotalBytes(): number {
    return this.totalBytes;
  }

  getCurrentBytes(): number {
    return this.currentBytes;
  }

  appendLine(rawLine: string): Promise<void> {
    if (this.closed) {
      return Promise.resolve();
    }
    const task = this.writeQueue.then(() => this.writeLineInternal(rawLine));
    this.writeQueue = task.catch(() => {
      // Errors propagate to caller of appendLine while keeping the queue alive.
    });
    return task;
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.writeQueue;
    await this.closeCurrentHandle();
  }

  async listSessions(): Promise<SessionInfo[]> {
    await this.init();
    const entries = await fs.readdir(this.sessionDir, { withFileTypes: true });
    const items: SessionInfo[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !isValidSessionId(entry.name)) {
        continue;
      }
      const fullPath = path.join(this.sessionDir, entry.name);
      try {
        const stat = await fs.lstat(fullPath);
        if (!stat.isFile() || stat.isSymbolicLink()) continue;
        items.push({
          id: entry.name,
          size_bytes: stat.size,
          created_at: stat.birthtime.toISOString(),
          modified_at: stat.mtime.toISOString(),
        });
      } catch {
        // Ignore files removed concurrently.
      }
    }

    items.sort((a, b) => (b.id > a.id ? 1 : b.id < a.id ? -1 : 0));
    return items;
  }

  async resolveSessionFile(rawId: string): Promise<ResolvedSessionFile | 'invalid' | null> {
    if (!isValidSessionId(rawId)) {
      return 'invalid';
    }

    await this.init();
    const resolvedDir = await fs.realpath(this.sessionDir);
    const candidate = path.resolve(resolvedDir, rawId);
    if (!candidate.startsWith(resolvedDir + path.sep)) {
      return 'invalid';
    }

    try {
      const lstat = await fs.lstat(candidate);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        return 'invalid';
      }
      const realFile = await fs.realpath(candidate);
      if (!realFile.startsWith(resolvedDir + path.sep)) {
        return 'invalid';
      }
      return {
        id: rawId,
        filePath: realFile,
        sizeBytes: lstat.size,
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  openReadStream(filePath: string): ReadStream {
    return createReadStream(filePath);
  }

  private async writeLineInternal(rawLine: string): Promise<void> {
    const payload = `${rawLine}\n`;
    const byteLen = Buffer.byteLength(payload, 'utf8');

    if (this.handle !== null && this.currentBytes > 0 && this.currentBytes + byteLen > this.maxFileBytes) {
      await this.closeCurrentHandle();
    }

    if (this.handle === null) {
      await this.openNextFile();
    }

    if (!this.handle) {
      throw new Error('Failed to open session file handle');
    }

    await this.handle.write(payload, undefined, 'utf8');
    this.currentBytes += byteLen;
    this.totalBytes += byteLen;
  }

  private async openNextFile(): Promise<void> {
    await this.init();
    const stamp = this.now();
    for (let part = 0; part < 10000; part++) {
      const id = formatSessionFilename(stamp, part);
      const filePath = path.join(this.sessionDir, id);
      if (filePath === this.currentFilePath) continue;
      try {
        // Use wx so rotation within the same millisecond never overwrites an earlier chunk.
        this.handle = await fs.open(filePath, 'wx');
        this.currentFilePath = filePath;
        this.currentSessionId = id;
        this.currentBytes = 0;
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EEXIST') continue;
        throw err;
      }
    }
    throw new Error('Unable to allocate unique session filename');
  }

  private async closeCurrentHandle(): Promise<void> {
    if (this.handle) {
      const h = this.handle;
      this.handle = null;
      await h.close();
    }
  }
}
