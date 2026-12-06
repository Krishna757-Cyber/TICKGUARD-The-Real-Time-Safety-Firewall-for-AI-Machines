import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ChainMsg, GovEvent, Hello, State } from '@tickguard/protocol';

export interface StoredChaosScenarioResult {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'not_meaningful' | 'aborted';
  summary: string;
  durationMs: number;
  evidenceTMs: number | null;
  metrics: Record<string, string | number>;
}

export interface StoredChaosReport {
  reportId: string;
  sessionId: string;
  createdWallMs: number;
  platformSysname: string;
  platformRelease: string;
  results: StoredChaosScenarioResult[];
}

export interface SessionMetaRecord {
  sessionId: string;
  startedWallMs: number;
  updatedWallMs: number;
  hello: Hello | null;
  chain: ChainMsg | null;
  stateCount: number;
  eventCount: number;
  chaosReports?: StoredChaosReport[];
}

export interface SessionChunkRecord {
  sessionId: string;
  chunkIndex: number;
  savedWallMs: number;
  states: State[];
  events: GovEvent[];
}

interface TickguardDb extends DBSchema {
  sessions: {
    key: string;
    value: SessionMetaRecord;
    indexes: { 'by-updated': number };
  };
  chunks: {
    key: [string, number];
    value: SessionChunkRecord;
    indexes: { 'by-session': string };
  };
}

const DB_NAME = 'tickguard-sessions';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<TickguardDb>> | null = null;

function getDb(): Promise<IDBPDatabase<TickguardDb>> | null {
  if (typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbPromise) {
    dbPromise = openDB<TickguardDb>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sessions')) {
          const store = db.createObjectStore('sessions', { keyPath: 'sessionId' });
          store.createIndex('by-updated', 'updatedWallMs');
        }
        if (!db.objectStoreNames.contains('chunks')) {
          const store = db.createObjectStore('chunks', { keyPath: ['sessionId', 'chunkIndex'] });
          store.createIndex('by-session', 'sessionId');
        }
      },
    });
  }
  return dbPromise;
}

export async function saveSessionChunk(meta: SessionMetaRecord, chunk: SessionChunkRecord | null): Promise<void> {
  const promise = getDb();
  if (!promise) return;
  try {
    const db = await promise;
    const tx = db.transaction(['sessions', 'chunks'], 'readwrite');
    await tx.objectStore('sessions').put(meta);
    if (chunk && (chunk.states.length > 0 || chunk.events.length > 0)) {
      await tx.objectStore('chunks').put(chunk);
    }
    await tx.done;
  } catch {
    // Graceful no-op when browser storage quota/private mode blocks IndexedDB.
  }
}

export async function listStoredSessions(): Promise<SessionMetaRecord[]> {
  const promise = getDb();
  if (!promise) return [];
  try {
    const db = await promise;
    const all = await db.getAllFromIndex('sessions', 'by-updated');
    return all.sort((a, b) => b.updatedWallMs - a.updatedWallMs);
  } catch {
    return [];
  }
}

export async function loadStoredSession(
  sessionId: string,
): Promise<{ meta: SessionMetaRecord; states: State[]; events: GovEvent[] } | null> {
  const promise = getDb();
  if (!promise) return null;
  try {
    const db = await promise;
    const meta = await db.get('sessions', sessionId);
    if (!meta) return null;
    const chunks = await db.getAllFromIndex('chunks', 'by-session', sessionId);
    chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
    const states: State[] = [];
    const events: GovEvent[] = [];
    for (const c of chunks) {
      states.push(...c.states);
      events.push(...c.events);
    }
    return { meta, states, events };
  } catch {
    return null;
  }
}

export async function appendChaosReportToSession(
  sessionId: string,
  report: StoredChaosReport,
  fallbackMeta: Omit<SessionMetaRecord, 'chaosReports'>,
): Promise<void> {
  const promise = getDb();
  if (!promise) return;
  try {
    const db = await promise;
    const tx = db.transaction('sessions', 'readwrite');
    const existing = await tx.objectStore('sessions').get(sessionId);
    const meta: SessionMetaRecord = existing ?? { ...fallbackMeta, chaosReports: [] };
    const reports = [...(meta.chaosReports ?? []), report];
    await tx.objectStore('sessions').put({
      ...meta,
      updatedWallMs: Date.now(),
      chaosReports: reports,
    });
    await tx.done;
  } catch {
    // Graceful no-op in private mode.
  }
}

export function resetPersistenceDbForTests(): void {
  dbPromise = null;
}
