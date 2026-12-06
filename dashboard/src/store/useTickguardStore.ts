import { useMemo } from 'react';
import { create } from 'zustand';
import {
  COMMAND_LIMITS,
  type AckMsg,
  type BridgeHealth,
  type ChainMsg,
  type Command,
  type DecisionEvent,
  type FaultMsg,
  type GovEvent,
  type Hello,
  type ModeEvent,
  type RestartMsg,
  type ServerMsg,
  type State,
} from '@tickguard/protocol';
import {
  appendChaosReportToSession,
  saveSessionChunk,
  type StoredChaosReport,
} from './persistence.js';
import { EventRingBuffer, StateRingBuffer } from './ringBuffers.js';
import {
  computeDecisionRates,
  computeLatencyStats,
  computeVerdictCounts,
  type DecisionRates,
  type LatencyStats,
  type VerdictCounts,
} from './selectors.js';

export const CHUNK_FLUSH_INTERVAL_MS = 60_000;

export interface FaultLogEntry {
  id: number;
  kind: 'fault' | 'ai_restart' | 'governor_restart';
  t_ms: number;
  summary: string;
  msg: FaultMsg | RestartMsg;
}

export interface ToastItem {
  id: number;
  kind: 'info' | 'warn' | 'danger' | 'success';
  title: string;
  detail?: string;
  createdAt: number;
}

export interface FaultTimelinePoint {
  t_ms: number;
  flags: number;
}

export interface ChainHistoryPoint {
  t_ms: number;
  count: number;
  head: string;
}

export interface CommandTraceEntry {
  id: number;
  wallMs: number;
  cmd: Command['cmd'];
  raw: string;
  status: 'sent' | 'ack' | 'error';
  detail?: string;
}

export interface FrozenViewSnapshot {
  frozenAtWallMs: number;
  latestState: State | null;
  latestChain: ChainMsg | null;
  latestDecision: DecisionEvent | null;
  latestModeEvent: ModeEvent | null;
  latencyStats: LatencyStats | null;
  verdictCounts: VerdictCounts;
  decisionRates: DecisionRates | null;
  recentEvents: GovEvent[];
}

export interface TickguardStoreState {
  // Transport & link state
  wsConnected: boolean;
  wsRetryInMs: number;
  bridgeConnected: boolean;
  bridgeTarget: string;
  bridgeSinceMs: number;
  bridgeRetryInMs: number;
  hasEverConnected: boolean;
  hasEverDroppedBridge: boolean;
  lastLiveRxWallMs: number | null;
  lastStateRxWallMs: number | null;
  prevStateRxWallMs: number | null;

  // Protocol state
  sessionId: string;
  sessionStartedWallMs: number;
  hello: Hello | null;
  latestState: State | null;
  prevState: State | null;
  latestChain: ChainMsg | null;
  latestDecision: DecisionEvent | null;
  latestModeEvent: ModeEvent | null;
  faultLog: FaultLogEntry[];
  faultTimeline: FaultTimelinePoint[];
  chainHistory: ChainHistoryPoint[];
  commandHistory: CommandTraceEntry[];
  chaosReports: StoredChaosReport[];
  logFetchStatus: 'idle' | 'fetching' | 'done' | 'error';
  logLines: string[];
  logVersion: number;
  logExpectedTotal: number | null;
  logLastFetchedAtMs: number | null;
  lostCount: number;
  malformedCount: number;
  lastError: string | null;
  lastAck: AckMsg | null;
  lastPongWallMs: number | null;

  // Ring buffers + reactive version counters
  stateRing: StateRingBuffer;
  eventRing: EventRingBuffer;
  stateVersion: number;
  eventVersion: number;
  lastEventSeq: number;

  // Freeze view (Space)
  viewFrozen: boolean;
  frozenSnapshot: FrozenViewSnapshot | null;

  // UI notifications
  toasts: ToastItem[];

  // Actions
  ingestMessage: (msg: ServerMsg, rxWallMs?: number) => void;
  setWsStatus: (connected: boolean, retryInMs?: number) => void;
  setMalformedCount: (count: number) => void;
  toggleFreeze: () => void;
  pushToast: (toast: Omit<ToastItem, 'id' | 'createdAt'>) => void;
  dismissToast: (id: number) => void;
  sendCommand: (cmd: Command) => boolean;
  requestTargetLog: (max?: number) => boolean;
  connectWebSocket: (url?: string) => () => void;
  flushSessionChunk: () => Promise<void>;
  saveChaosReport: (report: StoredChaosReport) => Promise<void>;
  resetStore: () => void;
}

let activeWs: WebSocket | null = null;
let nextToastId = 1;
let nextFaultLogId = 1;
let nextCommandTraceId = 1;
let persistedStateCursor = 0;
let persistedEventCursor = 0;
let persistedChunkIndex = 0;

function makeSessionId(nowMs = Date.now()): string {
  return `live-${new Date(nowMs).toISOString().replace(/:/g, '-')}`;
}

function defaultWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://127.0.0.1:8787/ws';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

function createInitialData() {
  const now = Date.now();
  persistedStateCursor = 0;
  persistedEventCursor = 0;
  persistedChunkIndex = 0;
  return {
    wsConnected: false,
    wsRetryInMs: 0,
    bridgeConnected: false,
    bridgeTarget: '—',
    bridgeSinceMs: now,
    bridgeRetryInMs: 0,
    hasEverConnected: false,
    hasEverDroppedBridge: false,
    lastLiveRxWallMs: null as number | null,
    lastStateRxWallMs: null as number | null,
    prevStateRxWallMs: null as number | null,
    sessionId: makeSessionId(now),
    sessionStartedWallMs: now,
    hello: null as Hello | null,
    latestState: null as State | null,
    prevState: null as State | null,
    latestChain: null as ChainMsg | null,
    latestDecision: null as DecisionEvent | null,
    latestModeEvent: null as ModeEvent | null,
    faultLog: [] as FaultLogEntry[],
    faultTimeline: [] as FaultTimelinePoint[],
    chainHistory: [] as ChainHistoryPoint[],
    commandHistory: [] as CommandTraceEntry[],
    chaosReports: [] as StoredChaosReport[],
    logFetchStatus: 'idle' as 'idle' | 'fetching' | 'done' | 'error',
    logLines: [] as string[],
    logVersion: 0,
    logExpectedTotal: null as number | null,
    logLastFetchedAtMs: null as number | null,
    lostCount: 0,
    malformedCount: 0,
    lastError: null as string | null,
    lastAck: null as AckMsg | null,
    lastPongWallMs: null as number | null,
    stateRing: new StateRingBuffer(),
    eventRing: new EventRingBuffer(),
    stateVersion: 0,
    eventVersion: 0,
    lastEventSeq: 0,
    viewFrozen: false,
    frozenSnapshot: null as FrozenViewSnapshot | null,
    toasts: [] as ToastItem[],
  };
}

export const useTickguardStore = create<TickguardStoreState>((set, get) => ({
  ...createInitialData(),

  pushToast: (toast) => {
    const id = nextToastId++;
    const item: ToastItem = { ...toast, id, createdAt: Date.now() };
    set((s) => ({ toasts: [...s.toasts.slice(-4), item] }));
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setWsStatus: (connected, retryInMs = 0) => {
    set((s) => ({
      wsConnected: connected,
      wsRetryInMs: connected ? 0 : retryInMs,
      hasEverConnected: s.hasEverConnected || connected,
    }));
  },

  setMalformedCount: (count) => {
    set({ malformedCount: count });
  },

  toggleFreeze: () => {
    const s = get();
    if (s.viewFrozen) {
      set({ viewFrozen: false, frozenSnapshot: null });
      return;
    }
    set({
      viewFrozen: true,
      frozenSnapshot: {
        frozenAtWallMs: Date.now(),
        latestState: s.latestState,
        latestChain: s.latestChain,
        latestDecision: s.latestDecision,
        latestModeEvent: s.latestModeEvent,
        latencyStats: computeLatencyStats(s.eventRing),
        verdictCounts: computeVerdictCounts(s.eventRing),
        decisionRates: computeDecisionRates(s.eventRing),
        recentEvents: s.eventRing.getRecentEvents(100),
      },
    });
  },

  ingestMessage: (msg, rxWallMs = Date.now()) => {
    const prev = get();

    switch (msg.type) {
      case 'bridge': {
        const wasLive = prev.bridgeConnected;
        const droppedNow = wasLive && !msg.connected;
        set({
          bridgeConnected: msg.connected,
          bridgeTarget: msg.target,
          bridgeSinceMs: msg.since_ms,
          bridgeRetryInMs: msg.retry_in_ms,
          hasEverConnected: prev.hasEverConnected || msg.connected,
          hasEverDroppedBridge: prev.hasEverDroppedBridge || droppedNow,
        });
        if (droppedNow) {
          get().pushToast({
            kind: 'danger',
            title: 'Target link lost',
            detail: `${msg.target} — retrying in ${(msg.retry_in_ms / 1000).toFixed(1)} s`,
          });
        } else if (!wasLive && msg.connected && prev.hasEverDroppedBridge) {
          get().pushToast({
            kind: 'success',
            title: 'Target link restored',
            detail: msg.target,
          });
        }
        return;
      }

      case 'snapshot': {
        let nextStateVersion = prev.stateVersion;
        let nextEventVersion = prev.eventVersion;
        let nextLastEventSeq = prev.lastEventSeq;
        let nextLost = prev.lostCount;

        let nextDecision = prev.latestDecision;
        let nextModeEvent = prev.latestModeEvent;

        if (msg.events.length > 0) {
          const firstN = msg.events[0]!.n;
          if (prev.lastEventSeq > 0 && firstN <= prev.lastEventSeq) {
            prev.eventRing.clear();
            persistedEventCursor = 0;
            nextDecision = null;
            nextModeEvent = null;
          }
          for (const ev of msg.events) {
            if (nextLastEventSeq > 0 && ev.n > nextLastEventSeq + 1) {
              nextLost += ev.n - nextLastEventSeq - 1;
            }
            prev.eventRing.push(ev);
            nextLastEventSeq = ev.n;
            if (ev.ev === 'decision') nextDecision = ev;
            else nextModeEvent = ev;
          }
          nextEventVersion += 1;
        }

        if (msg.state && (!prev.latestState || msg.state.t_ms !== prev.latestState.t_ms)) {
          prev.stateRing.push(msg.state);
          nextStateVersion += 1;
        }

        set({
          hello: msg.hello ?? prev.hello,
          latestState: msg.state ?? prev.latestState,
          latestChain: msg.chain ?? prev.latestChain,
          latestDecision: nextDecision,
          latestModeEvent: nextModeEvent,
          stateVersion: nextStateVersion,
          eventVersion: nextEventVersion,
          lastEventSeq: nextLastEventSeq,
          lostCount: nextLost,
          lastLiveRxWallMs: msg.state || msg.hello ? rxWallMs : prev.lastLiveRxWallMs,
          lastStateRxWallMs: msg.state ? rxWallMs : prev.lastStateRxWallMs,
        });
        return;
      }

      case 'hello': {
        set({
          hello: msg,
          lastLiveRxWallMs: rxWallMs,
        });
        return;
      }

      case 'state': {
        let nextSessionId = prev.sessionId;
        let nextStarted = prev.sessionStartedWallMs;
        let nextDecision = prev.latestDecision;
        let nextModeEvent = prev.latestModeEvent;

        let nextFaultTimeline = prev.faultTimeline;
        let nextChainHistory = prev.chainHistory;

        // Detect target reboot when monotonic t_ms jumps backwards.
        if (prev.latestState && msg.t_ms + 500 < prev.latestState.t_ms) {
          void get().flushSessionChunk();
          prev.stateRing.clear();
          prev.eventRing.clear();
          persistedStateCursor = 0;
          persistedEventCursor = 0;
          persistedChunkIndex = 0;
          nextSessionId = makeSessionId(rxWallMs);
          nextStarted = rxWallMs;
          nextDecision = null;
          nextModeEvent = null;
          nextFaultTimeline = [];
          nextChainHistory = [];
        }

        const lastFt = nextFaultTimeline[nextFaultTimeline.length - 1];
        if (!lastFt || lastFt.flags !== msg.faults) {
          nextFaultTimeline = [...nextFaultTimeline.slice(-9999), { t_ms: msg.t_ms, flags: msg.faults }];
        }

        prev.stateRing.push(msg);
        set({
          sessionId: nextSessionId,
          sessionStartedWallMs: nextStarted,
          prevState: prev.latestState,
          latestState: msg,
          latestDecision: nextDecision,
          latestModeEvent: nextModeEvent,
          faultTimeline: nextFaultTimeline,
          chainHistory: nextChainHistory,
          stateVersion: prev.stateVersion + 1,
          lastLiveRxWallMs: rxWallMs,
          prevStateRxWallMs: prev.lastStateRxWallMs,
          lastStateRxWallMs: rxWallMs,
        });
        return;
      }

      case 'event': {
        let nextLost = prev.lostCount;
        if (prev.lastEventSeq > 0 && msg.n <= prev.lastEventSeq) {
          prev.eventRing.clear();
          persistedEventCursor = 0;
        } else if (prev.lastEventSeq > 0 && msg.n > prev.lastEventSeq + 1) {
          nextLost += msg.n - prev.lastEventSeq - 1;
        }
        prev.eventRing.push(msg);
        set({
          eventVersion: prev.eventVersion + 1,
          lastEventSeq: msg.n,
          lostCount: nextLost,
          latestDecision: msg.ev === 'decision' ? msg : prev.latestDecision,
          latestModeEvent: msg.ev === 'mode' ? msg : prev.latestModeEvent,
          lastLiveRxWallMs: rxWallMs,
        });
        return;
      }

      case 'chain': {
        const tMs = prev.latestState?.t_ms ?? 0;
        const lastCh = prev.chainHistory[prev.chainHistory.length - 1];
        const nextChainHistory =
          !lastCh || lastCh.count !== msg.count || lastCh.head !== msg.head
            ? [...prev.chainHistory.slice(-4999), { t_ms: tMs, count: msg.count, head: msg.head }]
            : prev.chainHistory;
        set({
          latestChain: msg,
          chainHistory: nextChainHistory,
          lastLiveRxWallMs: rxWallMs,
        });
        return;
      }

      case 'lost': {
        set({ lostCount: prev.lostCount + 1 });
        return;
      }

      case 'fault': {
        const entry: FaultLogEntry = {
          id: nextFaultLogId++,
          kind: 'fault',
          t_ms: msg.t_ms,
          summary: msg.active.length > 0 ? `Faults active: ${msg.active.join(', ')}` : 'All faults cleared',
          msg,
        };
        const lastFt = prev.faultTimeline[prev.faultTimeline.length - 1];
        const nextFaultTimeline =
          !lastFt || lastFt.flags !== msg.flags
            ? [...prev.faultTimeline.slice(-9999), { t_ms: msg.t_ms, flags: msg.flags }]
            : prev.faultTimeline;
        set({
          faultLog: [entry, ...prev.faultLog].slice(0, 1000),
          faultTimeline: nextFaultTimeline,
          lastLiveRxWallMs: rxWallMs,
        });
        return;
      }

      case 'ai_restart':
      case 'governor_restart': {
        const label = msg.type === 'ai_restart' ? 'AI planner restarted' : 'Governor restarted';
        const entry: FaultLogEntry = {
          id: nextFaultLogId++,
          kind: msg.type,
          t_ms: msg.t_ms,
          summary: `${label} (#${msg.count})`,
          msg,
        };
        set({
          faultLog: [entry, ...prev.faultLog].slice(0, 1000),
          lastLiveRxWallMs: rxWallMs,
        });
        get().pushToast({
          kind: 'warn',
          title: label,
          detail: `Supervisor restart #${msg.count}`,
        });
        return;
      }

      case 'ack': {
        const updated = [...prev.commandHistory];
        for (let i = updated.length - 1; i >= 0; i--) {
          const item = updated[i]!;
          if (item.status === 'sent' && item.cmd === msg.cmd) {
            updated[i] = { ...item, status: 'ack', detail: 'ok' };
            break;
          }
        }
        set({ lastAck: msg, commandHistory: updated });
        return;
      }

      case 'pong': {
        set({ lastPongWallMs: rxWallMs });
        return;
      }

      case 'error': {
        const updated = [...prev.commandHistory];
        for (let i = updated.length - 1; i >= 0; i--) {
          const item = updated[i]!;
          if (item.status === 'sent' && rxWallMs - item.wallMs <= 3000) {
            updated[i] = { ...item, status: 'error', detail: msg.msg };
            break;
          }
        }
        set({ lastError: msg.msg, commandHistory: updated });
        get().pushToast({
          kind: 'danger',
          title: 'Bridge / Target Error',
          detail: msg.msg,
        });
        return;
      }

      case 'log': {
        prev.logLines.push(msg.raw);
        set({
          logVersion: prev.logVersion + 1,
          logFetchStatus: 'fetching',
          logLastFetchedAtMs: rxWallMs,
        });
        return;
      }

      case 'log_end': {
        set({
          logFetchStatus: 'done',
          logExpectedTotal: msg.lines,
          logLines: [...prev.logLines],
          logVersion: prev.logVersion + 1,
          logLastFetchedAtMs: rxWallMs,
        });
        return;
      }
    }
  },

  sendCommand: (cmd) => {
    const raw = JSON.stringify(cmd);
    if (!activeWs || activeWs.readyState !== WebSocket.OPEN) {
      const errEntry: CommandTraceEntry = {
        id: nextCommandTraceId++,
        wallMs: Date.now(),
        cmd: cmd.cmd,
        raw,
        status: 'error',
        detail: 'WebSocket disconnected',
      };
      set((s) => ({ commandHistory: [errEntry, ...s.commandHistory].slice(0, 100) }));
      get().pushToast({
        kind: 'danger',
        title: 'Cannot send command',
        detail: 'WebSocket connection to bridge is down',
      });
      return false;
    }
    const sentEntry: CommandTraceEntry = {
      id: nextCommandTraceId++,
      wallMs: Date.now(),
      cmd: cmd.cmd,
      raw,
      status: 'sent',
    };
    set((s) => ({ commandHistory: [sentEntry, ...s.commandHistory].slice(0, 100) }));
    activeWs.send(raw);
    return true;
  },

  requestTargetLog: (max = COMMAND_LIMITS.LOG_MAX_MAX) => {
    const clamped = Math.min(
      COMMAND_LIMITS.LOG_MAX_MAX,
      Math.max(COMMAND_LIMITS.LOG_MAX_MIN, Math.round(max)),
    );
    set((s) => ({
      logFetchStatus: 'fetching',
      logLines: [],
      logVersion: s.logVersion + 1,
      logExpectedTotal: null,
    }));
    const ok = get().sendCommand({ cmd: 'get_log', max: clamped });
    if (!ok) {
      set({ logFetchStatus: 'error' });
    }
    return ok;
  },

  saveChaosReport: async (report) => {
    const s = get();
    set({ chaosReports: [report, ...s.chaosReports] });
    await appendChaosReportToSession(s.sessionId, report, {
      sessionId: s.sessionId,
      startedWallMs: s.sessionStartedWallMs,
      updatedWallMs: Date.now(),
      hello: s.hello,
      chain: s.latestChain,
      stateCount: s.stateRing.totalAdded,
      eventCount: s.eventRing.totalAdded,
    });
  },

  flushSessionChunk: async () => {
    const s = get();
    const stateSlice = s.stateRing.sliceSince(persistedStateCursor);
    const eventSlice = s.eventRing.sliceSince(persistedEventCursor);

    persistedStateCursor = stateSlice.nextTotalIdx;
    persistedEventCursor = eventSlice.nextTotalIdx;

    if (stateSlice.items.length === 0 && eventSlice.items.length === 0) {
      return;
    }

    const chunkIndex = persistedChunkIndex++;
    const now = Date.now();
    await saveSessionChunk(
      {
        sessionId: s.sessionId,
        startedWallMs: s.sessionStartedWallMs,
        updatedWallMs: now,
        hello: s.hello,
        chain: s.latestChain,
        stateCount: s.stateRing.totalAdded,
        eventCount: s.eventRing.totalAdded,
      },
      {
        sessionId: s.sessionId,
        chunkIndex,
        savedWallMs: now,
        states: stateSlice.items,
        events: eventSlice.items,
      },
    );
  },

  connectWebSocket: (url = defaultWsUrl()) => {
    let closedByCaller = false;
    let attempt = 0;
    let reconnectTimer: number | null = null;
    let countdownTimer: number | null = null;
    let ws: WebSocket | null = null;

    const clearTimers = (): void => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (countdownTimer !== null) {
        window.clearInterval(countdownTimer);
        countdownTimer = null;
      }
    };

    const connect = (): void => {
      if (closedByCaller) return;
      clearTimers();

      ws = new WebSocket(url);
      activeWs = ws;

      ws.addEventListener('open', () => {
        if (closedByCaller) {
          ws?.close();
          return;
        }
        attempt = 0;
        get().setWsStatus(true, 0);
      });

      ws.addEventListener('message', (evt) => {
        if (typeof evt.data !== 'string') return;
        try {
          const parsed = JSON.parse(evt.data) as ServerMsg;
          get().ingestMessage(parsed);
        } catch {
          // Ignore invalid JSON from transport.
        }
      });

      ws.addEventListener('close', () => {
        if (activeWs === ws) {
          activeWs = null;
        }
        if (closedByCaller) return;

        const delayMs = Math.min(5000, Math.round(250 * Math.pow(2, attempt)));
        attempt += 1;
        const targetTime = Date.now() + delayMs;
        get().setWsStatus(false, delayMs);

        countdownTimer = window.setInterval(() => {
          const rem = Math.max(0, targetTime - Date.now());
          set((s) => (s.wsConnected ? s : { wsRetryInMs: rem }));
        }, 250);

        reconnectTimer = window.setTimeout(() => {
          connect();
        }, delayMs);
      });

      ws.addEventListener('error', () => {
        // Close event handles backoff & UI notification cleanly.
      });
    };

    connect();

    // Poll /api/health periodically for bridge-side malformed-line counters.
    const pollHealth = async (): Promise<void> => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) return;
        const body = (await res.json()) as BridgeHealth;
        get().setMalformedCount(body.malformed_lines);
      } catch {
        // Ignore when offline/bridge down; WS link state already reflects outage.
      }
    };
    void pollHealth();
    const healthTimer = window.setInterval(() => {
      void pollHealth();
    }, 2000);

    // Persist 60 s chunks to IndexedDB so Replay survives page refreshes.
    const chunkTimer = window.setInterval(() => {
      void get().flushSessionChunk();
    }, CHUNK_FLUSH_INTERVAL_MS);

    const onBeforeUnload = (): void => {
      void get().flushSessionChunk();
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      closedByCaller = true;
      clearTimers();
      window.clearInterval(healthTimer);
      window.clearInterval(chunkTimer);
      window.removeEventListener('beforeunload', onBeforeUnload);
      if (ws) {
        ws.close();
      }
      if (activeWs === ws) {
        activeWs = null;
      }
    };
  },

  resetStore: () => {
    set(createInitialData());
  },
}));

export function useLiveDisplaySnapshot() {
  const wsConnected = useTickguardStore((s) => s.wsConnected);
  const bridgeConnected = useTickguardStore((s) => s.bridgeConnected);
  const viewFrozen = useTickguardStore((s) => s.viewFrozen);
  const frozenSnapshot = useTickguardStore((s) => s.frozenSnapshot);
  const hello = useTickguardStore((s) => s.hello);
  const latestState = useTickguardStore((s) => s.latestState);
  const latestChain = useTickguardStore((s) => s.latestChain);
  const latestDecision = useTickguardStore((s) => s.latestDecision);
  const latestModeEvent = useTickguardStore((s) => s.latestModeEvent);
  const eventVersion = useTickguardStore((s) => s.eventVersion);
  const eventRing = useTickguardStore((s) => s.eventRing);

  return useMemo(() => {
    const isLive = wsConnected && bridgeConnected;
    const stale = !isLive;
    if (viewFrozen && frozenSnapshot) {
      return {
        isLive,
        stale,
        viewFrozen: true,
        hello,
        state: frozenSnapshot.latestState,
        chain: frozenSnapshot.latestChain,
        latestDecision: frozenSnapshot.latestDecision,
        latestModeEvent: frozenSnapshot.latestModeEvent,
        latencyStats: frozenSnapshot.latencyStats,
        verdictCounts: frozenSnapshot.verdictCounts,
        decisionRates: frozenSnapshot.decisionRates,
        recentEvents: frozenSnapshot.recentEvents,
      };
    }

    // Recompute lightweight selectors only when eventVersion changes.
    void eventVersion;
    return {
      isLive,
      stale,
      viewFrozen: false,
      hello,
      state: latestState,
      chain: latestChain,
      latestDecision,
      latestModeEvent,
      latencyStats: computeLatencyStats(eventRing),
      verdictCounts: computeVerdictCounts(eventRing),
      decisionRates: computeDecisionRates(eventRing),
      recentEvents: eventRing.getRecentEvents(100),
    };
  }, [
    wsConnected,
    bridgeConnected,
    viewFrozen,
    frozenSnapshot,
    hello,
    latestState,
    latestChain,
    latestDecision,
    latestModeEvent,
    eventVersion,
    eventRing,
  ]);
}

declare global {
  interface Window {
    __TICKGUARD_STORE__?: typeof useTickguardStore;
  }
}

if (typeof window !== 'undefined') {
  window.__TICKGUARD_STORE__ = useTickguardStore;
}
