import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type {
  BridgeHealth,
  BridgeMsg,
  ChainMsg,
  ErrorMsg,
  GovEvent,
  Hello,
  LogMsg,
  SnapshotMsg,
  State,
} from '@tickguard/protocol';
import type { BridgeConfig } from './config.js';
import type { Logger } from './logger.js';
import { SlidingWindowRateLimiter, validateBrowserCommand, type ParsedTargetMessage } from './protocol.js';
import { SessionRecorder } from './sessionRecorder.js';
import { TargetClient, type TargetLinkState } from './targetClient.js';

const MAX_WS_BUFFERED_BYTES = 4 * 1024 * 1024;

interface BrowserClient {
  id: number;
  ws: WebSocket;
  limiter: SlidingWindowRateLimiter;
}

export interface BridgeServerOptions {
  config: BridgeConfig;
  logger: Logger;
  now?: () => number;
  random?: () => number;
}

export class BridgeServer {
  private readonly config: BridgeConfig;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly targetClient: TargetClient;
  private readonly recorder: SessionRecorder;
  private readonly httpServer: http.Server;
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<BrowserClient>();

  private nextClientId = 1;
  private lastHello: Hello | null = null;
  private lastState: State | null = null;
  private lastChain: ChainMsg | null = null;
  private events: GovEvent[] = [];
  private lastEventSeq = 0;

  private targetMessages = 0;
  private stateMessages = 0;
  private eventMessages = 0;
  private commandsForwarded = 0;
  private commandsRejected = 0;
  private boundPort: number;

  constructor(options: BridgeServerOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.now = options.now ?? (() => Date.now());
    this.boundPort = this.config.port;

    this.recorder = new SessionRecorder(this.config.sessionDir, {
      maxFileBytes: this.config.maxSessionBytes,
      now: () => new Date(this.now()),
    });

    this.targetClient = new TargetClient({
      target: this.config.target,
      stateTimeoutMs: this.config.stateTimeoutMs,
      maxLineBytes: this.config.maxLineBytes,
      logger: this.logger,
      now: this.now,
      random: options.random,
    });

    this.wss = new WebSocketServer({ noServer: true });
    this.httpServer = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    this.setupWiring();
  }

  async start(): Promise<{ host: string; port: number }> {
    await this.recorder.init();

    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error): void => reject(err);
      this.httpServer.once('error', onErr);
      this.httpServer.listen(this.config.port, this.config.host, () => {
        this.httpServer.off('error', onErr);
        const addr = this.httpServer.address();
        if (addr && typeof addr !== 'string') {
          this.boundPort = addr.port;
        }
        resolve();
      });
    });

    this.targetClient.start();
    this.logger.info('bridge_started', {
      host: this.config.host,
      port: this.boundPort,
      target: this.config.target.raw,
      session_dir: this.config.sessionDir,
    });

    return { host: this.config.host, port: this.boundPort };
  }

  async stop(): Promise<void> {
    this.logger.info('bridge_stopping');
    await this.targetClient.stop();

    for (const client of this.clients) {
      try {
        client.ws.close(1001, 'bridge shutting down');
      } catch {
        client.ws.terminate();
      }
    }
    this.clients.clear();

    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });

    await new Promise<void>((resolve) => {
      this.httpServer.close(() => resolve());
      this.httpServer.closeAllConnections();
    });

    await this.recorder.close();
    this.logger.info('bridge_stopped');
  }

  getPort(): number {
    return this.boundPort;
  }

  getHealth(): BridgeHealth {
    const link = this.targetClient.getLinkState();
    const lastStateAgeMs =
      link.lastStateAtMs === null ? null : Math.max(0, Math.round(this.now() - link.lastStateAtMs));

    return {
      ok: true,
      connected: link.connected,
      tcp_connected: link.tcpConnected,
      hello_received: this.lastHello !== null,
      target: link.target,
      since_ms: link.sinceMs,
      retry_in_ms: link.retryInMs,
      last_state_age_ms: lastStateAgeMs,
      malformed_lines: link.malformedLines,
      last_malformed_error: link.lastMalformedError,
      counters: {
        target_messages: this.targetMessages,
        state_messages: this.stateMessages,
        event_messages: this.eventMessages,
        commands_forwarded: this.commandsForwarded,
        commands_rejected: this.commandsRejected,
        ws_clients: this.clients.size,
        session_bytes: this.recorder.getTotalBytes(),
      },
      platform: this.lastHello?.platform ?? null,
      session_id: this.recorder.getActiveSessionId(),
    };
  }

  private setupWiring(): void {
    this.httpServer.on('upgrade', (req, socket, head) => {
      const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (reqUrl.pathname !== '/ws') {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });

    this.wss.on('connection', (ws) => {
      const client: BrowserClient = {
        id: this.nextClientId++,
        ws,
        limiter: new SlidingWindowRateLimiter(),
      };
      this.clients.add(client);
      this.logger.info('ws_client_connected', { client_id: client.id, clients: this.clients.size });

      this.sendJson(ws, this.buildBridgeMsg(this.targetClient.getLinkState()));
      this.sendJson(ws, this.buildSnapshotMsg());

      ws.on('message', (data: RawData) => {
        this.handleBrowserMessage(client, data);
      });

      ws.on('close', () => {
        this.clients.delete(client);
        this.logger.info('ws_client_disconnected', { client_id: client.id, clients: this.clients.size });
      });

      ws.on('error', (err: Error) => {
        this.logger.warn('ws_client_error', { client_id: client.id, error: err.message });
      });
    });

    this.targetClient.on('link', (linkState: TargetLinkState) => {
      const frame = JSON.stringify(this.buildBridgeMsg(linkState));
      this.broadcastRaw(frame);
    });

    this.targetClient.on('message', (msg: ParsedTargetMessage, rawLine: string) => {
      this.handleTargetMessage(msg, rawLine);
    });
  }

  private handleTargetMessage(msg: ParsedTargetMessage, rawLine: string): void {
    this.targetMessages += 1;

    this.recorder.appendLine(rawLine).catch((err: unknown) => {
      this.logger.error('session_write_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
    });

    if (msg.type === 'hello') {
      this.lastHello = msg;
    } else if (msg.type === 'state') {
      this.stateMessages += 1;
      this.lastState = msg;
    } else if (msg.type === 'chain') {
      this.lastChain = msg;
    } else if (msg.type === 'event') {
      this.eventMessages += 1;
      if (msg.n <= this.lastEventSeq) {
        // Target restarted its event ring: reset buffered events so snapshots do not mix boots.
        this.events = [];
      }
      this.lastEventSeq = msg.n;
      this.events.push(msg);
      if (this.events.length > this.config.snapshotEventLimit) {
        this.events.splice(0, this.events.length - this.config.snapshotEventLimit);
      }
    }

    if (msg.type === 'log') {
      const out: LogMsg = { type: 'log', raw: msg.rawOriginal };
      this.broadcastRaw(JSON.stringify(out));
      return;
    }

    this.broadcastRaw(rawLine);
  }

  private handleBrowserMessage(client: BrowserClient, data: RawData): void {
    const nowMs = this.now();
    if (!client.limiter.allow(nowMs)) {
      this.commandsRejected += 1;
      this.sendError(client.ws, 'rate limit exceeded (max 20 cmds/s)');
      return;
    }

    const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.concat(data as Buffer[]).toString('utf8');

    // Structural check runs first; fault-name check runs after confirming link + hello so offline replies say "target link down".
    const structural = validateBrowserCommand(text);
    if (!structural.ok) {
      this.commandsRejected += 1;
      this.sendError(client.ws, structural.error);
      return;
    }

    if (!this.targetClient.isConnected()) {
      this.commandsRejected += 1;
      this.sendError(client.ws, 'target link down');
      return;
    }

    if (structural.command.cmd === 'fault') {
      const allowedFaults = this.lastHello?.faults ?? [];
      if (!allowedFaults.includes(structural.command.name)) {
        this.commandsRejected += 1;
        this.sendError(client.ws, `unknown fault: ${structural.command.name}`);
        return;
      }
    }

    const line = JSON.stringify(structural.command);
    if (!this.targetClient.sendLine(line)) {
      this.commandsRejected += 1;
      this.sendError(client.ws, 'target link down');
      return;
    }

    this.commandsForwarded += 1;
  }

  private buildBridgeMsg(link: TargetLinkState): BridgeMsg {
    return {
      type: 'bridge',
      connected: link.connected,
      target: link.target,
      since_ms: link.sinceMs,
      retry_in_ms: link.retryInMs,
    };
  }

  private buildSnapshotMsg(): SnapshotMsg {
    return {
      type: 'snapshot',
      hello: this.lastHello,
      state: this.lastState,
      chain: this.lastChain,
      events: this.events.slice(-this.config.snapshotEventLimit),
    };
  }

  private sendJson(ws: WebSocket, payload: BridgeMsg | SnapshotMsg | ErrorMsg): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(payload));
  }

  private sendError(ws: WebSocket, msg: string): void {
    this.sendJson(ws, { type: 'error', msg });
  }

  private broadcastRaw(frame: string): void {
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.ws.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
        this.logger.warn('ws_client_slow_dropped', {
          client_id: client.id,
          buffered_bytes: client.ws.bufferedAmount,
        });
        client.ws.terminate();
        this.clients.delete(client);
        continue;
      }
      client.ws.send(frame);
    }
  }

  private async handleHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.setCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/health') {
        this.sendHttpJson(res, 200, this.getHealth());
        return;
      }

      if (req.method === 'GET' && pathname === '/api/sessions') {
        const sessions = await this.recorder.listSessions();
        this.sendHttpJson(res, 200, { sessions });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/sessions/')) {
        const rawSegment = pathname.slice('/api/sessions/'.length);
        let decoded: string;
        try {
          decoded = decodeURIComponent(rawSegment);
        } catch {
          this.sendHttpJson(res, 400, { error: 'invalid session id' });
          return;
        }

        const resolved = await this.recorder.resolveSessionFile(decoded);
        if (resolved === 'invalid') {
          this.sendHttpJson(res, 400, { error: 'invalid session id' });
          return;
        }
        if (resolved === null) {
          this.sendHttpJson(res, 404, { error: 'session not found' });
          return;
        }

        res.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Content-Length': String(resolved.sizeBytes),
          'Cache-Control': 'no-store',
        });

        const stream = this.recorder.openReadStream(resolved.filePath);
        stream.on('error', (err) => {
          this.logger.error('session_stream_error', { id: resolved.id, error: err.message });
          if (!res.headersSent) {
            this.sendHttpJson(res, 500, { error: 'failed to read session' });
          } else {
            res.destroy(err);
          }
        });
        stream.pipe(res);
        return;
      }

      this.sendHttpJson(res, 404, { error: 'not found' });
    } catch (err) {
      this.logger.error('http_request_error', {
        path: pathname,
        error: err instanceof Error ? err.message : String(err),
      });
      if (!res.headersSent) {
        this.sendHttpJson(res, 500, { error: 'internal server error' });
      }
    }
  }

  private setCorsHeaders(res: ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }

  private sendHttpJson(res: ServerResponse, status: number, body: unknown): void {
    const json = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(json, 'utf8')),
      'Cache-Control': 'no-store',
    });
    res.end(json);
  }
}
