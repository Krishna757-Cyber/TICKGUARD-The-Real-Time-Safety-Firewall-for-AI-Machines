import {
  COMMAND_LIMITS,
  COMMAND_WHITELIST,
  type AckMsg,
  type ChainMsg,
  type Command,
  type ErrorMsg,
  type FaultMsg,
  type FaultName,
  type GovEvent,
  type Hello,
  type LogEndMsg,
  type LostMsg,
  type Mode,
  type PongMsg,
  type Reason,
  type RestartMsg,
  type State,
  type Verdict,
} from '@tickguard/protocol';

const LOG_SPLICE_PREFIX = '{"type":"log",';
const LOG_FLEX_PREFIX_RE = /^\{\s*"type"\s*:\s*"log"\s*,/;

const MODES = new Set<string>(['NORMAL', 'CAUTION', 'RESTRICTED', 'PROTECTIVE_STOP']);
const VERDICTS = new Set<string>(['allow', 'clamp', 'reject']);
const REASONS = new Set<string>([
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
]);

export interface RawTargetLogMsg {
  type: 'log';
  rawOriginal: string;
}

export type ParsedTargetMessage =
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
  | RawTargetLogMsg;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && MODES.has(value);
}

function isVerdict(value: unknown): value is Verdict {
  return typeof value === 'string' && VERDICTS.has(value);
}

function isReason(value: unknown): value is Reason {
  return typeof value === 'string' && REASONS.has(value);
}

/**
 * Reconstructs the original JSONL evidence line from a gateway `log` frame without re-serialising.
 * Mirrors PROTOCOL.md §1/§4: `original = "{" + line.slice('{"type":"log",'.length)`.
 */
export function reconstructLogLine(rawLine: string): string | null {
  if (rawLine.startsWith(LOG_SPLICE_PREFIX)) {
    return `{${rawLine.slice(LOG_SPLICE_PREFIX.length)}`;
  }
  const m = LOG_FLEX_PREFIX_RE.exec(rawLine);
  if (m) {
    return `{${rawLine.slice(m[0].length)}`;
  }
  return null;
}

export type TargetParseResult =
  | { ok: true; msg: ParsedTargetMessage; rawLine: string }
  | { ok: false; error: string };

export function parseTargetMessage(rawLine: string): TargetParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawLine);
  } catch (err) {
    return { ok: false, error: `invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'message must be a JSON object' };
  }

  const type = parsed['type'];
  if (typeof type !== 'string') {
    return { ok: false, error: 'missing string type field' };
  }

  switch (type) {
    case 'hello': {
      const platform = parsed['platform'];
      const policy = parsed['policy'];
      const modes = parsed['modes'];
      const faults = parsed['faults'];
      const fi = parsed['fault_injection'];
      if (
        parsed['protocol'] !== 1 ||
        !isPlainObject(platform) ||
        typeof platform['sysname'] !== 'string' ||
        typeof platform['release'] !== 'string' ||
        typeof platform['machine'] !== 'string' ||
        typeof platform['node'] !== 'string' ||
        !isPlainObject(policy) ||
        !isStringArray(modes) ||
        !isStringArray(faults) ||
        (fi !== 0 && fi !== 1)
      ) {
        return { ok: false, error: 'malformed hello message' };
      }
      return { ok: true, msg: parsed as unknown as Hello, rawLine };
    }

    case 'state': {
      const robot = parsed['robot'];
      const gov = parsed['gov'];
      const ped = parsed['ped'];
      if (
        !isFiniteNum(parsed['t_ms']) ||
        !isPlainObject(robot) ||
        !isFiniteNum(robot['pos_m']) ||
        !isFiniteNum(robot['speed_mps']) ||
        !isFiniteNum(robot['target_mps']) ||
        !isFiniteNum(robot['cap_mps']) ||
        !isFiniteNum(robot['lease_left_ms']) ||
        (robot['governor_alive'] !== 0 && robot['governor_alive'] !== 1) ||
        !isPlainObject(gov) ||
        !isMode(gov['mode']) ||
        !isFiniteNum(gov['sensor_age_ms']) ||
        !isFiniteNum(gov['obstacle_m']) ||
        !isFiniteNum(gov['allowed']) ||
        !isFiniteNum(gov['clamped']) ||
        !isFiniteNum(gov['rejected']) ||
        !isFiniteNum(gov['last_decision_us']) ||
        !isFiniteNum(gov['max_decision_us']) ||
        !isFiniteNum(gov['ticks']) ||
        !isPlainObject(ped) ||
        (ped['active'] !== 0 && ped['active'] !== 1) ||
        !isFiniteNum(ped['pos_m']) ||
        !isFiniteNum(parsed['faults']) ||
        !isFiniteNum(parsed['ai_restarts']) ||
        !isFiniteNum(parsed['gov_restarts']) ||
        (parsed['hog_active'] !== 0 && parsed['hog_active'] !== 1)
      ) {
        return { ok: false, error: 'malformed state message' };
      }
      return { ok: true, msg: parsed as unknown as State, rawLine };
    }

    case 'event': {
      const ev = parsed['ev'];
      if (!isFiniteNum(parsed['n']) || !isFiniteNum(parsed['t_ms'])) {
        return { ok: false, error: 'malformed event header' };
      }
      if (ev === 'decision') {
        if (
          !isFiniteNum(parsed['cmd']) ||
          !isVerdict(parsed['verdict']) ||
          !isReason(parsed['reason']) ||
          !isFiniteNum(parsed['req']) ||
          !isFiniteNum(parsed['granted']) ||
          !isFiniteNum(parsed['basis_age_ms']) ||
          !isFiniteNum(parsed['sensor_age_ms']) ||
          !isFiniteNum(parsed['obstacle_m']) ||
          !isFiniteNum(parsed['stopping_m']) ||
          !isMode(parsed['mode']) ||
          !isFiniteNum(parsed['decision_us'])
        ) {
          return { ok: false, error: 'malformed decision event' };
        }
        return { ok: true, msg: parsed as unknown as GovEvent, rawLine };
      }
      if (ev === 'mode') {
        if (
          !isMode(parsed['from']) ||
          !isMode(parsed['to']) ||
          !isFiniteNum(parsed['sensor_age_ms']) ||
          !isFiniteNum(parsed['obstacle_m'])
        ) {
          return { ok: false, error: 'malformed mode event' };
        }
        return { ok: true, msg: parsed as unknown as GovEvent, rawLine };
      }
      return { ok: false, error: `unknown event subtype: ${String(ev)}` };
    }

    case 'fault': {
      if (!isFiniteNum(parsed['t_ms']) || !isFiniteNum(parsed['flags']) || !isStringArray(parsed['active'])) {
        return { ok: false, error: 'malformed fault message' };
      }
      return { ok: true, msg: parsed as unknown as FaultMsg, rawLine };
    }

    case 'ai_restart':
    case 'governor_restart': {
      if (!isFiniteNum(parsed['t_ms']) || !isFiniteNum(parsed['count'])) {
        return { ok: false, error: `malformed ${type} message` };
      }
      return { ok: true, msg: parsed as unknown as RestartMsg, rawLine };
    }

    case 'chain': {
      if (!isFiniteNum(parsed['count']) || typeof parsed['head'] !== 'string') {
        return { ok: false, error: 'malformed chain message' };
      }
      return { ok: true, msg: parsed as unknown as ChainMsg, rawLine };
    }

    case 'lost':
    case 'pong':
      return { ok: true, msg: parsed as unknown as LostMsg | PongMsg, rawLine };

    case 'ack': {
      if (typeof parsed['cmd'] !== 'string' || parsed['ok'] !== true) {
        return { ok: false, error: 'malformed ack message' };
      }
      return { ok: true, msg: parsed as unknown as AckMsg, rawLine };
    }

    case 'error': {
      if (typeof parsed['msg'] !== 'string') {
        return { ok: false, error: 'malformed error message' };
      }
      return { ok: true, msg: parsed as unknown as ErrorMsg, rawLine };
    }

    case 'log': {
      const rawOriginal = reconstructLogLine(rawLine);
      if (!rawOriginal) {
        return { ok: false, error: 'malformed log line prefix' };
      }
      return { ok: true, msg: { type: 'log', rawOriginal }, rawLine };
    }

    case 'log_end': {
      if (!isFiniteNum(parsed['lines'])) {
        return { ok: false, error: 'malformed log_end message' };
      }
      return { ok: true, msg: parsed as unknown as LogEndMsg, rawLine };
    }

    default:
      return { ok: false, error: `unknown target message type: ${type}` };
  }
}

export type CommandValidationResult =
  | { ok: true; command: Command }
  | { ok: false; error: string };

const MAX_COMMAND_BYTES = 2048;
const ALLOWED_CMD_SET = new Set<string>(COMMAND_WHITELIST);

function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: readonly string[]): string | null {
  const allowSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowSet.has(key)) {
      return `unexpected field "${key}"`;
    }
  }
  return null;
}

export function validateBrowserCommand(
  rawText: string,
  allowedFaults?: readonly string[] | null,
): CommandValidationResult {
  if (Buffer.byteLength(rawText, 'utf8') > MAX_COMMAND_BYTES) {
    return { ok: false, error: `command exceeds ${MAX_COMMAND_BYTES} bytes` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'invalid JSON command' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'command must be a JSON object' };
  }

  const cmd = parsed['cmd'];
  if (typeof cmd !== 'string' || !ALLOWED_CMD_SET.has(cmd)) {
    return { ok: false, error: 'unknown or missing cmd' };
  }

  switch (cmd) {
    case 'ping': {
      const extra = hasOnlyAllowedKeys(parsed, ['cmd']);
      if (extra) return { ok: false, error: extra };
      return { ok: true, command: { cmd: 'ping' } };
    }

    case 'clear_faults': {
      const extra = hasOnlyAllowedKeys(parsed, ['cmd']);
      if (extra) return { ok: false, error: extra };
      return { ok: true, command: { cmd: 'clear_faults' } };
    }

    case 'fault': {
      const extra = hasOnlyAllowedKeys(parsed, ['cmd', 'name', 'enable']);
      if (extra) return { ok: false, error: extra };

      const name = parsed['name'];
      if (typeof name !== 'string' || name.length === 0) {
        return { ok: false, error: 'fault name must be a non-empty string' };
      }

      const enableRaw = parsed['enable'];
      if (enableRaw !== undefined && typeof enableRaw !== 'boolean') {
        return { ok: false, error: 'fault enable must be a boolean' };
      }
      const enable = enableRaw ?? true;

      if (allowedFaults !== undefined && allowedFaults !== null) {
        if (!allowedFaults.includes(name)) {
          return { ok: false, error: `unknown fault: ${name}` };
        }
      }

      return { ok: true, command: { cmd: 'fault', name: name as FaultName, enable } };
    }

    case 'pedestrian': {
      const extra = hasOnlyAllowedKeys(parsed, ['cmd', 'active', 'ahead_m', 'pos_m']);
      if (extra) return { ok: false, error: extra };

      const active = parsed['active'];
      if (typeof active !== 'boolean') {
        return { ok: false, error: 'pedestrian active must be a boolean' };
      }

      const ahead = parsed['ahead_m'];
      const pos = parsed['pos_m'];

      if (!active) {
        if (ahead !== undefined || pos !== undefined) {
          return { ok: false, error: 'ahead_m/pos_m not allowed when pedestrian active is false' };
        }
        return { ok: true, command: { cmd: 'pedestrian', active: false } };
      }

      if (ahead !== undefined && pos !== undefined) {
        return { ok: false, error: 'specify either ahead_m or pos_m, not both' };
      }
      if (ahead === undefined && pos === undefined) {
        return { ok: false, error: 'pedestrian active=true requires ahead_m or pos_m' };
      }

      if (ahead !== undefined) {
        if (!isFiniteNum(ahead) || ahead < COMMAND_LIMITS.AHEAD_MIN_M || ahead > COMMAND_LIMITS.AHEAD_MAX_M) {
          return {
            ok: false,
            error: `ahead_m must be between ${COMMAND_LIMITS.AHEAD_MIN_M} and ${COMMAND_LIMITS.AHEAD_MAX_M}`,
          };
        }
        return { ok: true, command: { cmd: 'pedestrian', active: true, ahead_m: ahead } };
      }

      if (!isFiniteNum(pos) || pos < COMMAND_LIMITS.POS_MIN_M || pos > COMMAND_LIMITS.POS_MAX_M) {
        return {
          ok: false,
          error: `pos_m must be between ${COMMAND_LIMITS.POS_MIN_M} and ${COMMAND_LIMITS.POS_MAX_M}`,
        };
      }
      return { ok: true, command: { cmd: 'pedestrian', active: true, pos_m: pos } };
    }

    case 'get_log': {
      const extra = hasOnlyAllowedKeys(parsed, ['cmd', 'max']);
      if (extra) return { ok: false, error: extra };

      const max = parsed['max'];
      if (
        typeof max !== 'number' ||
        !Number.isInteger(max) ||
        max < COMMAND_LIMITS.LOG_MAX_MIN ||
        max > COMMAND_LIMITS.LOG_MAX_MAX
      ) {
        return {
          ok: false,
          error: `max must be an integer between ${COMMAND_LIMITS.LOG_MAX_MIN} and ${COMMAND_LIMITS.LOG_MAX_MAX}`,
        };
      }
      return { ok: true, command: { cmd: 'get_log', max } };
    }

    default:
      return { ok: false, error: 'unknown cmd' };
  }
}

export class SlidingWindowRateLimiter {
  private readonly maxPerWindow: number;
  private readonly windowMs: number;
  private readonly timestamps: number[] = [];

  constructor(maxPerWindow: number = COMMAND_LIMITS.MAX_CMDS_PER_SEC, windowMs = 1000) {
    this.maxPerWindow = maxPerWindow;
    this.windowMs = windowMs;
  }

  allow(nowMs: number = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    while (this.timestamps.length > 0 && (this.timestamps[0] ?? 0) <= cutoff) {
      this.timestamps.shift();
    }
    if (this.timestamps.length >= this.maxPerWindow) {
      return false;
    }
    this.timestamps.push(nowMs);
    return true;
  }
}
