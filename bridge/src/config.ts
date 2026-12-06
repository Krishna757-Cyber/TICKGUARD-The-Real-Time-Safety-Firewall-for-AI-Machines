import path from 'node:path';

export interface TargetAddress {
  host: string;
  port: number;
  raw: string;
}

export interface BridgeConfig {
  target: TargetAddress;
  host: string;
  port: number;
  sessionDir: string;
  stateTimeoutMs: number;
  maxLineBytes: number;
  maxSessionBytes: number;
  snapshotEventLimit: number;
}

export function parseTarget(raw: string): TargetAddress {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('TG_TARGET must not be empty');
  }

  let host: string;
  let portStr: string;

  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']:');
    if (closeIdx < 0) {
      throw new Error(`Invalid IPv6 TG_TARGET: "${raw}" (expected [host]:port)`);
    }
    host = trimmed.slice(1, closeIdx);
    portStr = trimmed.slice(closeIdx + 2);
  } else {
    const colonIdx = trimmed.lastIndexOf(':');
    if (colonIdx <= 0 || colonIdx === trimmed.length - 1) {
      throw new Error(`Invalid TG_TARGET: "${raw}" (expected host:port)`);
    }
    host = trimmed.slice(0, colonIdx);
    portStr = trimmed.slice(colonIdx + 1);
  }

  if (!host) {
    throw new Error(`Invalid TG_TARGET host in "${raw}"`);
  }
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid TG_TARGET port in "${raw}"`);
  }

  return { host, port, raw: trimmed };
}

function parsePositiveInt(name: string, value: string | undefined, fallback: number, allowZero = false): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  const min = allowZero ? 0 : 1;
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`${name} must be an integer >= ${min}, got "${value}"`);
  }
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  const target = parseTarget(env['TG_TARGET'] ?? '127.0.0.1:9000');
  const host = (env['HOST'] ?? '127.0.0.1').trim() || '127.0.0.1';
  const port = parsePositiveInt('PORT', env['PORT'], 8787, true);
  if (port > 65535) {
    throw new Error(`PORT must be <= 65535, got "${env['PORT']}"`);
  }
  const sessionDirRaw = (env['SESSION_DIR'] ?? './sessions').trim() || './sessions';
  const sessionDir = path.resolve(sessionDirRaw);

  return {
    target,
    host,
    port,
    sessionDir,
    stateTimeoutMs: parsePositiveInt('TG_STATE_TIMEOUT_MS', env['TG_STATE_TIMEOUT_MS'], 2000),
    maxLineBytes: parsePositiveInt('TG_MAX_LINE_BYTES', env['TG_MAX_LINE_BYTES'], 1024 * 1024),
    maxSessionBytes: parsePositiveInt('TG_MAX_SESSION_BYTES', env['TG_MAX_SESSION_BYTES'], 100 * 1024 * 1024),
    snapshotEventLimit: parsePositiveInt('TG_SNAPSHOT_EVENTS', env['TG_SNAPSHOT_EVENTS'], 2000),
  };
}
