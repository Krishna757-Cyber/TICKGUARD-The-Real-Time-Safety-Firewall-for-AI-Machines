/**
 * Visual interpolation helpers — strictly FOR 3D DIGITAL TWIN RENDERING ONLY.
 * Never use interpolation for charts, tables, or numeric telemetry readouts.
 */

export function wrapCorridorPos(posM: number, corridorM: number): number {
  if (corridorM <= 0 || !Number.isFinite(posM)) return 0;
  const mod = posM % corridorM;
  return mod < 0 ? mod + corridorM : mod;
}

export function lerpCorridorPos(prevPosM: number, nextPosM: number, alpha: number, corridorM: number): number {
  const t = Math.min(1, Math.max(0, alpha));
  if (corridorM <= 0) return nextPosM;
  let delta = wrapCorridorPos(nextPosM, corridorM) - wrapCorridorPos(prevPosM, corridorM);
  if (delta > corridorM * 0.5) delta -= corridorM;
  if (delta < -corridorM * 0.5) delta += corridorM;
  return wrapCorridorPos(prevPosM + delta * t, corridorM);
}
