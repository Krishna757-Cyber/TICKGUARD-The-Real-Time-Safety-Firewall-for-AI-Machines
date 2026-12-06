import type { GovEvent, Mode, Reason, State, Verdict } from '@tickguard/protocol';

export const STATE_BUFFER_CAPACITY = 36_000; // 30 min @ 20 Hz
export const EVENT_BUFFER_CAPACITY = 20_000;

export const MODE_ORDER: readonly Mode[] = ['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP'] as const;
const MODE_TO_IDX: Record<Mode, number> = {
  NORMAL: 0,
  CAUTION: 1,
  RESTRICTED: 2,
  PROTECTIVE_STOP: 3,
};

export const VERDICT_ORDER: readonly Verdict[] = ['allow', 'clamp', 'reject'] as const;
const VERDICT_TO_IDX: Record<Verdict, number> = {
  allow: 0,
  clamp: 1,
  reject: 2,
};

export const REASON_ORDER: readonly Reason[] = [
  'fresh_and_clear',
  'stop_accepted',
  'clamped_by_stopping_envelope',
  'clamped_by_operating_mode',
  'invalid_command',
  'speed_over_hard_limit',
  'protective_stop_active',
  'sensor_basis_unknown',
  'command_expired',
  'sensor_data_stale',
  'obstacle_inside_stopping_envelope',
] as const;

const REASON_TO_IDX: Record<Reason, number> = {
  fresh_and_clear: 0,
  stop_accepted: 1,
  clamped_by_stopping_envelope: 2,
  clamped_by_operating_mode: 3,
  invalid_command: 4,
  speed_over_hard_limit: 5,
  protective_stop_active: 6,
  sensor_basis_unknown: 7,
  command_expired: 8,
  sensor_data_stale: 9,
  obstacle_inside_stopping_envelope: 10,
};

export class StateRingBuffer {
  readonly capacity: number;
  readonly tMs: Float64Array;
  readonly posM: Float32Array;
  readonly speedMps: Float32Array;
  readonly targetMps: Float32Array;
  readonly capMps: Float32Array;
  readonly leaseLeftMs: Int32Array;
  readonly governorAlive: Uint8Array;
  readonly mode: Uint8Array;
  readonly sensorAgeMs: Float32Array;
  readonly obstacleM: Float32Array;
  readonly allowed: Uint32Array;
  readonly clamped: Uint32Array;
  readonly rejected: Uint32Array;
  readonly lastDecisionUs: Float32Array;
  readonly maxDecisionUs: Float32Array;
  readonly ticks: Uint32Array;
  readonly pedActive: Uint8Array;
  readonly pedPosM: Float32Array;
  readonly faults: Uint32Array;
  readonly aiRestarts: Uint32Array;
  readonly govRestarts: Uint32Array;
  readonly hogActive: Uint8Array;

  private head = 0;
  private count = 0;
  private added = 0;

  constructor(capacity = STATE_BUFFER_CAPACITY) {
    this.capacity = capacity;
    this.tMs = new Float64Array(capacity);
    this.posM = new Float32Array(capacity);
    this.speedMps = new Float32Array(capacity);
    this.targetMps = new Float32Array(capacity);
    this.capMps = new Float32Array(capacity);
    this.leaseLeftMs = new Int32Array(capacity);
    this.governorAlive = new Uint8Array(capacity);
    this.mode = new Uint8Array(capacity);
    this.sensorAgeMs = new Float32Array(capacity);
    this.obstacleM = new Float32Array(capacity);
    this.allowed = new Uint32Array(capacity);
    this.clamped = new Uint32Array(capacity);
    this.rejected = new Uint32Array(capacity);
    this.lastDecisionUs = new Float32Array(capacity);
    this.maxDecisionUs = new Float32Array(capacity);
    this.ticks = new Uint32Array(capacity);
    this.pedActive = new Uint8Array(capacity);
    this.pedPosM = new Float32Array(capacity);
    this.faults = new Uint32Array(capacity);
    this.aiRestarts = new Uint32Array(capacity);
    this.govRestarts = new Uint32Array(capacity);
    this.hogActive = new Uint8Array(capacity);
  }

  get length(): number {
    return this.count;
  }

  get totalAdded(): number {
    return this.added;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.added = 0;
  }

  push(s: State): void {
    const idx = this.head;
    this.tMs[idx] = s.t_ms;
    this.posM[idx] = s.robot.pos_m;
    this.speedMps[idx] = s.robot.speed_mps;
    this.targetMps[idx] = s.robot.target_mps;
    this.capMps[idx] = s.robot.cap_mps;
    this.leaseLeftMs[idx] = s.robot.lease_left_ms;
    this.governorAlive[idx] = s.robot.governor_alive;
    this.mode[idx] = MODE_TO_IDX[s.gov.mode] ?? 3;
    this.sensorAgeMs[idx] = s.gov.sensor_age_ms;
    this.obstacleM[idx] = s.gov.obstacle_m;
    this.allowed[idx] = s.gov.allowed;
    this.clamped[idx] = s.gov.clamped;
    this.rejected[idx] = s.gov.rejected;
    this.lastDecisionUs[idx] = s.gov.last_decision_us;
    this.maxDecisionUs[idx] = s.gov.max_decision_us;
    this.ticks[idx] = s.gov.ticks;
    this.pedActive[idx] = s.ped.active;
    this.pedPosM[idx] = s.ped.pos_m;
    this.faults[idx] = s.faults;
    this.aiRestarts[idx] = s.ai_restarts;
    this.govRestarts[idx] = s.gov_restarts;
    this.hogActive[idx] = s.hog_active;

    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
    this.added += 1;
  }

  private physicalIndex(logicalIndex: number): number {
    if (logicalIndex < 0 || logicalIndex >= this.count) {
      return -1;
    }
    const start = (this.head - this.count + this.capacity) % this.capacity;
    return (start + logicalIndex) % this.capacity;
  }

  at(logicalIndex: number): State | null {
    const idx = this.physicalIndex(logicalIndex);
    if (idx < 0) return null;
    const modeIdx = this.mode[idx] ?? 3;
    return {
      type: 'state',
      t_ms: this.tMs[idx] ?? 0,
      robot: {
        pos_m: this.posM[idx] ?? 0,
        speed_mps: this.speedMps[idx] ?? 0,
        target_mps: this.targetMps[idx] ?? 0,
        cap_mps: this.capMps[idx] ?? 0,
        lease_left_ms: this.leaseLeftMs[idx] ?? 0,
        governor_alive: (this.governorAlive[idx] ?? 0) === 1 ? 1 : 0,
      },
      gov: {
        mode: MODE_ORDER[modeIdx] ?? 'PROTECTIVE_STOP',
        sensor_age_ms: this.sensorAgeMs[idx] ?? 0,
        obstacle_m: this.obstacleM[idx] ?? 0,
        allowed: this.allowed[idx] ?? 0,
        clamped: this.clamped[idx] ?? 0,
        rejected: this.rejected[idx] ?? 0,
        last_decision_us: this.lastDecisionUs[idx] ?? 0,
        max_decision_us: this.maxDecisionUs[idx] ?? 0,
        ticks: this.ticks[idx] ?? 0,
      },
      ped: {
        active: (this.pedActive[idx] ?? 0) === 1 ? 1 : 0,
        pos_m: this.pedPosM[idx] ?? 0,
      },
      faults: this.faults[idx] ?? 0,
      ai_restarts: this.aiRestarts[idx] ?? 0,
      gov_restarts: this.govRestarts[idx] ?? 0,
      hog_active: (this.hogActive[idx] ?? 0) === 1 ? 1 : 0,
    };
  }

  getAllStates(): State[] {
    const out: State[] = new Array(this.count);
    for (let i = 0; i < this.count; i++) {
      out[i] = this.at(i)!;
    }
    return out;
  }

  getRecentSeries(limit: number, selector: (physIdx: number) => number): number[] {
    const take = Math.min(limit, this.count);
    const out: number[] = new Array(take);
    const startLogical = this.count - take;
    for (let i = 0; i < take; i++) {
      const phys = this.physicalIndex(startLogical + i);
      out[i] = selector(phys);
    }
    return out;
  }

  sliceSince(fromTotalIdx: number): { nextTotalIdx: number; items: State[] } {
    const oldestTotalIdx = this.added - this.count;
    const effectiveFrom = Math.max(fromTotalIdx, oldestTotalIdx);
    const toTake = this.added - effectiveFrom;
    if (toTake <= 0) {
      return { nextTotalIdx: this.added, items: [] };
    }
    const items: State[] = new Array(toTake);
    const startLogical = effectiveFrom - oldestTotalIdx;
    for (let i = 0; i < toTake; i++) {
      items[i] = this.at(startLogical + i)!;
    }
    return { nextTotalIdx: this.added, items };
  }
}

export class EventRingBuffer {
  readonly capacity: number;
  readonly n: Uint32Array;
  readonly tMs: Float64Array;
  readonly evType: Uint8Array; // 0 = decision, 1 = mode
  readonly verdict: Uint8Array; // 0 = allow, 1 = clamp, 2 = reject
  readonly reason: Uint8Array;
  readonly mode: Uint8Array;
  readonly req: Float32Array;
  readonly granted: Float32Array;
  readonly basisAgeMs: Float32Array;
  readonly sensorAgeMs: Float32Array;
  readonly obstacleM: Float32Array;
  readonly stoppingM: Float32Array;
  readonly decisionUs: Float32Array;
  private readonly raw: Array<GovEvent | undefined>;

  private head = 0;
  private count = 0;
  private added = 0;

  constructor(capacity = EVENT_BUFFER_CAPACITY) {
    this.capacity = capacity;
    this.n = new Uint32Array(capacity);
    this.tMs = new Float64Array(capacity);
    this.evType = new Uint8Array(capacity);
    this.verdict = new Uint8Array(capacity);
    this.reason = new Uint8Array(capacity);
    this.mode = new Uint8Array(capacity);
    this.req = new Float32Array(capacity);
    this.granted = new Float32Array(capacity);
    this.basisAgeMs = new Float32Array(capacity);
    this.sensorAgeMs = new Float32Array(capacity);
    this.obstacleM = new Float32Array(capacity);
    this.stoppingM = new Float32Array(capacity);
    this.decisionUs = new Float32Array(capacity);
    this.raw = new Array<GovEvent | undefined>(capacity);
  }

  get length(): number {
    return this.count;
  }

  get totalAdded(): number {
    return this.added;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.added = 0;
    this.raw.fill(undefined);
  }

  push(ev: GovEvent): void {
    const idx = this.head;
    this.n[idx] = ev.n;
    this.tMs[idx] = ev.t_ms;
    this.raw[idx] = ev;

    if (ev.ev === 'decision') {
      this.evType[idx] = 0;
      this.verdict[idx] = VERDICT_TO_IDX[ev.verdict] ?? 2;
      this.reason[idx] = REASON_TO_IDX[ev.reason] ?? 4;
      this.mode[idx] = MODE_TO_IDX[ev.mode] ?? 3;
      this.req[idx] = ev.req;
      this.granted[idx] = ev.granted;
      this.basisAgeMs[idx] = ev.basis_age_ms;
      this.sensorAgeMs[idx] = ev.sensor_age_ms;
      this.obstacleM[idx] = ev.obstacle_m;
      this.stoppingM[idx] = ev.stopping_m;
      this.decisionUs[idx] = ev.decision_us;
    } else {
      this.evType[idx] = 1;
      this.verdict[idx] = 0;
      this.reason[idx] = 0;
      this.mode[idx] = MODE_TO_IDX[ev.to] ?? 3;
      this.req[idx] = 0;
      this.granted[idx] = 0;
      this.basisAgeMs[idx] = 0;
      this.sensorAgeMs[idx] = ev.sensor_age_ms;
      this.obstacleM[idx] = ev.obstacle_m;
      this.stoppingM[idx] = 0;
      this.decisionUs[idx] = 0;
    }

    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
    this.added += 1;
  }

  physicalIndex(logicalIndex: number): number {
    if (logicalIndex < 0 || logicalIndex >= this.count) {
      return -1;
    }
    const start = (this.head - this.count + this.capacity) % this.capacity;
    return (start + logicalIndex) % this.capacity;
  }

  at(logicalIndex: number): GovEvent | null {
    const idx = this.physicalIndex(logicalIndex);
    if (idx < 0) return null;
    return this.raw[idx] ?? null;
  }

  getAllEvents(): GovEvent[] {
    const out: GovEvent[] = new Array(this.count);
    for (let i = 0; i < this.count; i++) {
      out[i] = this.at(i)!;
    }
    return out;
  }

  getRecentEvents(limit: number): GovEvent[] {
    const take = Math.min(limit, this.count);
    const out: GovEvent[] = new Array(take);
    const startLogical = this.count - take;
    for (let i = 0; i < take; i++) {
      out[i] = this.at(startLogical + i)!;
    }
    return out;
  }

  sliceSince(fromTotalIdx: number): { nextTotalIdx: number; items: GovEvent[] } {
    const oldestTotalIdx = this.added - this.count;
    const effectiveFrom = Math.max(fromTotalIdx, oldestTotalIdx);
    const toTake = this.added - effectiveFrom;
    if (toTake <= 0) {
      return { nextTotalIdx: this.added, items: [] };
    }
    const items: GovEvent[] = new Array(toTake);
    const startLogical = effectiveFrom - oldestTotalIdx;
    for (let i = 0; i < toTake; i++) {
      items[i] = this.at(startLogical + i)!;
    }
    return { nextTotalIdx: this.added, items };
  }
}
