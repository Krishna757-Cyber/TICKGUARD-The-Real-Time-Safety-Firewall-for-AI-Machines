/**
 * TICKGUARD protocol v1 - TypeScript types. Mirrors docs/PROTOCOL.md and docs/protocol.types.ts exactly.
 * Shared across `bridge` and `dashboard` via `@tickguard/protocol`.
 */

export type Mode = 'NORMAL' | 'CAUTION' | 'RESTRICTED' | 'PROTECTIVE_STOP';
export type Verdict = 'allow' | 'clamp' | 'reject';

export type Reason =
  | 'fresh_and_clear'
  | 'stop_accepted'
  | 'clamped_by_stopping_envelope'
  | 'clamped_by_operating_mode'
  | 'invalid_command'
  | 'speed_over_hard_limit'
  | 'protective_stop_active'
  | 'sensor_basis_unknown'
  | 'command_expired'
  | 'sensor_data_stale'
  | 'obstacle_inside_stopping_envelope';

export type FaultName =
  | 'sensor_freeze'
  | 'ai_delay'
  | 'ai_malicious'
  | 'ai_blind'
  | 'ai_freeze'
  | 'ai_crash'
  | 'governor_kill'
  | 'cpu_hog';

/** Bit n of `state.faults` corresponds to FAULT_BITS[n]. */
export const FAULT_BITS: readonly FaultName[] = [
  'sensor_freeze',
  'ai_delay',
  'ai_malicious',
  'ai_blind',
  'ai_freeze',
  'ai_crash',
  'governor_kill',
  'cpu_hog',
] as const;

export interface Policy {
  max_speed_mps: number;
  max_data_age_ms: number;
  max_sensor_age_ms: number;
  reaction_s: number;
  brake_decel_mps2: number;
  accel_mps2: number;
  margin_m: number;
  lease_ms: number;
  recover_ms: number;
  sensor_range_m: number;
  corridor_m: number;
  near_stop_m: number;
  caution_distance_m: number;
  cap_keepalive_ms: number;
  mode_caps_mps: [number, number, number, number];
}

export interface PlatformInfo {
  sysname: string;
  release: string;
  machine: string;
  node: string;
}

export interface Hello {
  type: 'hello';
  protocol: 1;
  platform: PlatformInfo;
  policy: Policy;
  modes: Mode[];
  faults: FaultName[];
  fault_injection: 0 | 1;
}

export interface State {
  type: 'state';
  t_ms: number;
  robot: {
    pos_m: number;
    speed_mps: number;
    target_mps: number;
    cap_mps: number;
    lease_left_ms: number;
    governor_alive: 0 | 1;
  };
  gov: {
    mode: Mode;
    sensor_age_ms: number;
    obstacle_m: number;
    allowed: number;
    clamped: number;
    rejected: number;
    last_decision_us: number;
    max_decision_us: number;
    ticks: number;
  };
  ped: {
    active: 0 | 1;
    pos_m: number;
  };
  faults: number;
  ai_restarts: number;
  gov_restarts: number;
  hog_active: 0 | 1;
}

export interface DecisionEvent {
  type: 'event';
  ev: 'decision';
  n: number;
  t_ms: number;
  cmd: number;
  verdict: Verdict;
  reason: Reason;
  req: number;
  granted: number;
  basis_age_ms: number;
  sensor_age_ms: number;
  obstacle_m: number;
  stopping_m: number;
  mode: Mode;
  decision_us: number;
}

export interface ModeEvent {
  type: 'event';
  ev: 'mode';
  n: number;
  t_ms: number;
  from: Mode;
  to: Mode;
  sensor_age_ms: number;
  obstacle_m: number;
}

export type GovEvent = DecisionEvent | ModeEvent;

export interface FaultMsg {
  type: 'fault';
  t_ms: number;
  flags: number;
  active: FaultName[];
}

export interface RestartMsg {
  type: 'ai_restart' | 'governor_restart';
  t_ms: number;
  count: number;
}

export interface ChainMsg {
  type: 'chain';
  count: number;
  head: string;
}

export interface LostMsg {
  type: 'lost';
}

export interface AckMsg {
  type: 'ack';
  cmd: string;
  ok: true;
}

export interface ErrorMsg {
  type: 'error';
  msg: string;
}

export interface PongMsg {
  type: 'pong';
}

export interface LogEndMsg {
  type: 'log_end';
  lines: number;
}

/** Bridge -> browser only. `raw` is the ORIGINAL evidence line (see PROTOCOL.md section 1 `log` and section 4). */
export interface LogMsg {
  type: 'log';
  raw: string;
}

export interface BridgeMsg {
  type: 'bridge';
  connected: boolean;
  target: string;
  since_ms: number;
  retry_in_ms: number;
}

export interface SnapshotMsg {
  type: 'snapshot';
  hello: Hello | null;
  state: State | null;
  chain: ChainMsg | null;
  events: GovEvent[];
}

export type ServerMsg =
  | Hello
  | State
  | GovEvent
  | FaultMsg
  | RestartMsg
  | ChainMsg
  | LostMsg
  | AckMsg
  | ErrorMsg
  | PongMsg
  | LogEndMsg
  | LogMsg
  | BridgeMsg
  | SnapshotMsg;

export type Command =
  | { cmd: 'ping' }
  | { cmd: 'fault'; name: FaultName; enable: boolean }
  | { cmd: 'clear_faults' }
  | { cmd: 'pedestrian'; active: true; ahead_m: number }
  | { cmd: 'pedestrian'; active: true; pos_m: number }
  | { cmd: 'pedestrian'; active: false }
  | { cmd: 'get_log'; max: number };

export const COMMAND_WHITELIST = ['ping', 'fault', 'clear_faults', 'pedestrian', 'get_log'] as const;
export type CommandName = (typeof COMMAND_WHITELIST)[number];

export const COMMAND_LIMITS = {
  AHEAD_MIN_M: 0.3,
  AHEAD_MAX_M: 8,
  POS_MIN_M: 0,
  POS_MAX_M: 20,
  LOG_MAX_MIN: 1,
  LOG_MAX_MAX: 5000,
  MAX_CMDS_PER_SEC: 20,
} as const;

export interface BridgeHealth {
  ok: boolean;
  connected: boolean;
  tcp_connected: boolean;
  hello_received: boolean;
  target: string;
  since_ms: number;
  retry_in_ms: number;
  last_state_age_ms: number | null;
  malformed_lines: number;
  last_malformed_error: string | null;
  counters: {
    target_messages: number;
    state_messages: number;
    event_messages: number;
    commands_forwarded: number;
    commands_rejected: number;
    ws_clients: number;
    session_bytes: number;
  };
  platform: PlatformInfo | null;
  session_id: string | null;
}

export interface SessionInfo {
  id: string;
  size_bytes: number;
  created_at: string;
  modified_at: string;
}

export interface SessionsResponse {
  sessions: SessionInfo[];
}

/** Human explanations the UI must show next to every `reason` (single source for tooltips / "Why?" panel). */
export const REASON_TEXT: Record<Reason, string> = {
  fresh_and_clear: 'The command was fresh, the path was clear and the speed was inside the mode ceiling.',
  stop_accepted: 'A request to stop is always honoured, in every mode.',
  clamped_by_stopping_envelope:
    'At this distance the requested speed could not stop in time, so QNX reduced it to the highest safe speed.',
  clamped_by_operating_mode: 'The current operating mode caps the speed below what the AI asked for.',
  invalid_command: 'The command was malformed (NaN, infinite or negative speed).',
  speed_over_hard_limit: 'The AI asked for more than the 1.5 m/s hard limit.',
  protective_stop_active: 'Protective stop is active: no movement is permitted until recovery.',
  sensor_basis_unknown: 'The AI cited a sensor sample the governor never saw.',
  command_expired: 'The sensor snapshot behind this command was too old to trust.',
  sensor_data_stale: 'The newest trusted sensor sample was too old.',
  obstacle_inside_stopping_envelope: 'The obstacle is inside the stopping envelope: no useful speed is safe.',
};
