import type { Mode, Policy } from '@tickguard/protocol';
import { wrapCorridorPos } from './interpolation.js';

export interface StadiumSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  yaw: number;
}

export interface StadiumDims {
  corridorM: number;
  straightLen: number;
  radius: number;
}

export function getStadiumDims(corridorM: number): StadiumDims {
  const L = Math.max(4, corridorM);
  // 60% of perimeter in the two semicircles, 40% in the two straight runs -> open inner court.
  const radius = (0.6 * L) / (2 * Math.PI);
  const straightLen = 0.2 * L;
  return { corridorM: L, straightLen, radius };
}

/**
 * C1-continuous stadium track parameterization with exact arc length = corridorM.
 * Right-handed XZ plane; y is up. yaw = Math.atan2(tx, tz) orients +Z forward along tangent,
 * or Math.atan2(-tz, tx) orients +X forward along tangent.
 */
export function sampleStadium(posM: number, corridorM: number): StadiumSample {
  const { straightLen: S, radius: R } = getStadiumDims(corridorM);
  const halfS = S * 0.5;
  const arcLen = Math.PI * R;
  const s = wrapCorridorPos(posM, corridorM);

  let x = 0;
  let z = 0;
  let tx = 1;
  let tz = 0;

  if (s < S) {
    // Bottom straight (+X direction)
    x = -halfS + s;
    z = R;
    tx = 1;
    tz = 0;
  } else if (s < S + arcLen) {
    // Right semicircle (from +Z around +X to -Z)
    const theta = (s - S) / R;
    x = halfS + R * Math.sin(theta);
    z = R * Math.cos(theta);
    tx = Math.cos(theta);
    tz = -Math.sin(theta);
  } else if (s < 2 * S + arcLen) {
    // Top straight (-X direction)
    const u = s - (S + arcLen);
    x = halfS - u;
    z = -R;
    tx = -1;
    tz = 0;
  } else {
    // Left semicircle (from -Z around -X to +Z)
    const theta = (s - (2 * S + arcLen)) / R;
    x = -halfS - R * Math.sin(theta);
    z = -R * Math.cos(theta);
    tx = -Math.cos(theta);
    tz = Math.sin(theta);
  }

  // Outward normal on right side of travel direction
  const nx = -tz;
  const nz = tx;
  // Local +X axis aligned to tangent (tx, tz) around Y axis: rotation.y = atan2(-tz, tx)
  const yaw = Math.atan2(-tz, tx);

  return { x, z, tx, tz, nx, nz, yaw };
}

export function forwardCorridorDistance(fromPosM: number, toPosM: number, corridorM: number): number {
  if (corridorM <= 0) return 0;
  const d = (toPosM - fromPosM) % corridorM;
  return d < 0 ? d + corridorM : d;
}

/**
 * Display-only stopping distance from actual speed `v` and policy constants from `hello`.
 */
export function computeDisplayStoppingDistance(speedMps: number, policy: Policy): number {
  const v = Number.isFinite(speedMps) && speedMps > 0 ? speedMps : 0;
  if (v === 0) return policy.margin_m;
  return v * policy.reaction_s + (v * v) / (2 * policy.brake_decel_mps2) + policy.margin_m;
}

export function getModeCeilingFromPolicy(mode: Mode, policy: Policy): number {
  switch (mode) {
    case 'NORMAL':
      return policy.mode_caps_mps[0];
    case 'CAUTION':
      return policy.mode_caps_mps[1];
    case 'RESTRICTED':
      return policy.mode_caps_mps[2];
    case 'PROTECTIVE_STOP':
      return policy.mode_caps_mps[3];
  }
}

export function getModeHexColor(mode: Mode | null | undefined): string {
  switch (mode) {
    case 'NORMAL':
      return '#34F5A1';
    case 'CAUTION':
      return '#FFC24B';
    case 'RESTRICTED':
      return '#FF8A3D';
    case 'PROTECTIVE_STOP':
      return '#FF3B5C';
    default:
      return '#5B6B80';
  }
}

/**
 * Signed path curvature (rad/m) around posM via finite-difference tangent sweep.
 * Positive values indicate a left turn (+yaw rate in vehicle frame).
 */
export function sampleStadiumCurvature(posM: number, corridorM: number): number {
  const ds = 0.2;
  const p0 = sampleStadium(posM - ds, corridorM);
  const p1 = sampleStadium(posM + ds, corridorM);
  let dYaw = p1.yaw - p0.yaw;
  while (dYaw > Math.PI) dYaw -= Math.PI * 2;
  while (dYaw < -Math.PI) dYaw += Math.PI * 2;
  return dYaw / (2 * ds);
}
