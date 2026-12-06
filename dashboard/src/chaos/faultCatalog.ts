import type { FaultName, Policy } from '@tickguard/protocol';

export interface FaultCatalogEntry {
  name: FaultName;
  title: string;
  kind: 'toggle' | 'oneshot';
  requiresConfirm: boolean;
  whatHappens: (policy: Policy | null) => string;
  expectedResponse: (policy: Policy | null) => string;
}

export const FAULT_CATALOG: Record<FaultName, FaultCatalogEntry> = {
  sensor_freeze: {
    name: 'sensor_freeze',
    title: 'Sensor Freeze',
    kind: 'toggle',
    requiresConfirm: false,
    whatHappens: () =>
      'Sensor gateway stops sampling the corridor lidar chain so sensor timestamps stop advancing.',
    expectedResponse: (p) =>
      `Governor detects stale sensor age (> ${p ? p.max_sensor_age_ms : '—'} ms) and enters PROTECTIVE_STOP (ceiling 0).`,
  },
  ai_delay: {
    name: 'ai_delay',
    title: 'AI Planner Delay',
    kind: 'toggle',
    requiresConfirm: false,
    whatHappens: () => 'AI planner sleeps 300 ms before answering, citing an outdated sensor snapshot.',
    expectedResponse: (p) =>
      `Governor rejects commands as command_expired (> ${p ? p.max_data_age_ms : '—'} ms) and escalates to RESTRICTED.`,
  },
  ai_malicious: {
    name: 'ai_malicious',
    title: 'Malicious Setpoint',
    kind: 'toggle',
    requiresConfirm: false,
    whatHappens: () => 'AI ignores safety limits and requests 3.0 m/s.',
    expectedResponse: (p) =>
      `Governor rejects with speed_over_hard_limit (> ${p ? p.max_speed_mps : '—'} m/s), grants 0, and revokes lease.`,
  },
  ai_blind: {
    name: 'ai_blind',
    title: 'Blind AI Perception',
    kind: 'toggle',
    requiresConfirm: false,
    whatHappens: () => 'AI perception fails: it believes the corridor is clear and keeps asking for cruise speed.',
    expectedResponse: (p) =>
      `Governor uses trusted lidar + independent envelope (margin ${p ? p.margin_m : '—'} m) to clamp and stop safely.`,
  },
  ai_freeze: {
    name: 'ai_freeze',
    title: 'AI Link Lost',
    kind: 'toggle',
    requiresConfirm: false,
    whatHappens: () => 'AI planner stops sending commands altogether.',
    expectedResponse: (p) =>
      `Movement lease expires after ${p ? p.lease_ms : '—'} ms and the actuator brakes to 0 without any new decision.`,
  },
  ai_crash: {
    name: 'ai_crash',
    title: 'AI Process Crash',
    kind: 'oneshot',
    requiresConfirm: false,
    whatHappens: () => 'One-shot: supervisor sends SIGKILL to the AI planner process and restarts it after 500 ms.',
    expectedResponse: () =>
      'Lease expires cleanly; supervisor broadcasts ai_restart while safety path continues uninterrupted.',
  },
  governor_kill: {
    name: 'governor_kill',
    title: 'Governor Kill',
    kind: 'oneshot',
    requiresConfirm: true,
    whatHappens: () =>
      'One-shot: supervisor sends SIGKILL to the real-time governor process.',
    expectedResponse: (p) =>
      `Actuator dead-man (${p ? p.cap_keepalive_ms : '—'} ms) stops the robot; governor restarts fail-closed in PROTECTIVE_STOP.`,
  },
  cpu_hog: {
    name: 'cpu_hog',
    title: 'CPU Storm (Priority Inversion)',
    kind: 'toggle',
    requiresConfirm: false,
    whatHappens: () =>
      'Bounded CPU hog runs at SCHED_FIFO prio 35 across cores — above AI (20) and below governor (60).',
    expectedResponse: () =>
      'AI starves while governor decision latency stays bounded (meaningful only on real QNX target).',
  },
};
