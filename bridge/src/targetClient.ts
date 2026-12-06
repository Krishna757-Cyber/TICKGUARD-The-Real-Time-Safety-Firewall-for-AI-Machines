import net from 'node:net';
import { EventEmitter } from 'node:events';
import type { TargetAddress } from './config.js';
import type { Logger } from './logger.js';
import { NdjsonLineParser } from './ndjson.js';
import { parseTargetMessage, type ParsedTargetMessage } from './protocol.js';

export interface TargetLinkState {
  connected: boolean;
  tcpConnected: boolean;
  target: string;
  sinceMs: number;
  retryInMs: number;
  lastStateAtMs: number | null;
  malformedLines: number;
  lastMalformedError: string | null;
}

export interface TargetClientOptions {
  target: TargetAddress;
  stateTimeoutMs: number;
  maxLineBytes: number;
  logger: Logger;
  now?: () => number;
  random?: () => number;
}

export function computeBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(5000, 250 * Math.pow(2, Math.max(0, attempt)));
  const factor = 0.8 + 0.4 * random();
  return Math.min(5000, Math.max(200, Math.round(base * factor)));
}

export interface TargetClientEvents {
  message: (msg: ParsedTargetMessage, rawLine: string) => void;
  link: (state: TargetLinkState) => void;
  malformed: (info: { count: number; error: string; preview: string }) => void;
}

export class TargetClient extends EventEmitter {
  private readonly target: TargetAddress;
  private readonly stateTimeoutMs: number;
  private readonly maxLineBytes: number;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly random: () => number;

  private socket: net.Socket | null = null;
  private parser: NdjsonLineParser | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stateWatchdog: NodeJS.Timeout | null = null;
  private stopped = false;

  private connected = false;
  private tcpConnected = false;
  private sinceMs: number;
  private retryInMs = 0;
  private nextRetryAtMs = 0;
  private backoffAttempt = 0;
  private lastStateAtMs: number | null = null;
  private malformedLines = 0;
  private lastMalformedError: string | null = null;

  constructor(options: TargetClientOptions) {
    super();
    this.target = options.target;
    this.stateTimeoutMs = options.stateTimeoutMs;
    this.maxLineBytes = options.maxLineBytes;
    this.logger = options.logger;
    this.now = options.now ?? (() => Date.now());
    this.random = options.random ?? Math.random;
    this.sinceMs = this.now();
  }

  start(): void {
    if (this.stopped) return;
    this.connect();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearReconnectTimer();
    this.clearStateWatchdog();
    const sock = this.socket;
    this.socket = null;
    this.tcpConnected = false;
    this.connected = false;
    this.retryInMs = 0;
    this.nextRetryAtMs = 0;
    if (sock) {
      sock.removeAllListeners();
      await new Promise<void>((resolve) => {
        sock.once('close', () => resolve());
        sock.destroy();
        setImmediate(resolve);
      });
    }
  }

  isConnected(): boolean {
    return this.connected;
  }

  getLinkState(): TargetLinkState {
    const remainingRetry =
      !this.connected && this.nextRetryAtMs > 0
        ? Math.max(0, Math.round(this.nextRetryAtMs - this.now()))
        : this.retryInMs;

    return {
      connected: this.connected,
      tcpConnected: this.tcpConnected,
      target: this.target.raw,
      sinceMs: this.sinceMs,
      retryInMs: this.connected ? 0 : remainingRetry,
      lastStateAtMs: this.lastStateAtMs,
      malformedLines: this.malformedLines,
      lastMalformedError: this.lastMalformedError,
    };
  }

  sendLine(jsonLine: string): boolean {
    if (!this.connected || !this.socket || this.socket.destroyed) {
      return false;
    }
    this.socket.write(`${jsonLine}\n`);
    return true;
  }

  private connect(): void {
    if (this.stopped || this.socket) return;

    this.clearReconnectTimer();
    const sock = net.createConnection({
      host: this.target.host,
      port: this.target.port,
    });
    this.socket = sock;

    const parser = new NdjsonLineParser({
      maxLineBytes: this.maxLineBytes,
      onLine: (line) => this.handleLine(sock, line),
      onError: (reason, preview) => this.recordMalformed(reason, preview),
    });
    this.parser = parser;

    sock.on('connect', () => {
      if (this.socket !== sock || this.stopped) {
        sock.destroy();
        return;
      }
      sock.setKeepAlive(true, 1000);
      sock.setNoDelay(true);

      this.tcpConnected = true;
      this.connected = true;
      this.sinceMs = this.now();
      this.retryInMs = 0;
      this.nextRetryAtMs = 0;
      this.lastStateAtMs = null;

      this.resetStateWatchdog(sock);
      this.logger.info('target_connected', { target: this.target.raw });
      this.emit('link', this.getLinkState());
    });

    sock.on('data', (chunk: Buffer) => {
      if (this.socket !== sock || this.stopped) return;
      parser.push(chunk);
    });

    sock.on('error', (err: Error) => {
      if (this.socket !== sock) return;
      this.logger.warn('target_socket_error', { target: this.target.raw, error: err.message });
    });

    sock.on('close', () => {
      if (this.socket !== sock) return;
      this.handleDisconnect('socket_closed');
    });
  }

  private handleLine(sock: net.Socket, rawLine: string): void {
    if (this.socket !== sock || this.stopped) return;

    const result = parseTargetMessage(rawLine);
    if (!result.ok) {
      this.recordMalformed(result.error, rawLine.slice(0, 120));
      return;
    }

    if (result.msg.type === 'state') {
      this.lastStateAtMs = this.now();
      this.backoffAttempt = 0;
      this.resetStateWatchdog(sock);
    } else if (result.msg.type === 'hello') {
      this.backoffAttempt = 0;
    }

    this.emit('message', result.msg, result.rawLine);
  }

  private recordMalformed(error: string, preview: string): void {
    this.malformedLines += 1;
    this.lastMalformedError = error;
    this.logger.warn('malformed_line', {
      target: this.target.raw,
      count: this.malformedLines,
      error,
      preview,
    });
    this.emit('malformed', { count: this.malformedLines, error, preview });
  }

  private resetStateWatchdog(sock: net.Socket): void {
    this.clearStateWatchdog();
    this.stateWatchdog = setTimeout(() => {
      if (this.socket !== sock || this.stopped) return;
      this.logger.warn('target_state_timeout', {
        target: this.target.raw,
        timeout_ms: this.stateTimeoutMs,
      });
      this.handleDisconnect('state_timeout');
      sock.destroy();
    }, this.stateTimeoutMs);
  }

  private handleDisconnect(reason: string): void {
    const sock = this.socket;
    this.socket = null;
    this.parser = null;
    this.clearStateWatchdog();
    if (sock) {
      sock.removeAllListeners();
    }

    const wasConnected = this.connected;
    this.tcpConnected = false;
    this.connected = false;

    if (this.stopped) return;

    const delay = computeBackoffMs(this.backoffAttempt, this.random);
    this.backoffAttempt += 1;
    this.retryInMs = delay;
    this.nextRetryAtMs = this.now() + delay;

    if (wasConnected) {
      this.sinceMs = this.now();
      this.logger.warn('target_disconnected', {
        target: this.target.raw,
        reason,
        retry_in_ms: delay,
      });
      this.emit('link', this.getLinkState());
    } else {
      this.logger.info('target_reconnect_scheduled', {
        target: this.target.raw,
        reason,
        retry_in_ms: delay,
      });
    }

    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearStateWatchdog(): void {
    if (this.stateWatchdog) {
      clearTimeout(this.stateWatchdog);
      this.stateWatchdog = null;
    }
  }
}
