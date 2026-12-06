import type { DecisionEvent, Policy, State } from '@tickguard/protocol';
import {
  computeDisplayStoppingDistance,
  forwardCorridorDistance,
  getModeHexColor,
  getStadiumDims,
  sampleStadium,
} from '../../utils/corridorMath.js';
import { GHOST_PROJECTION_HORIZON_S } from '../../utils/twinConstants.js';

export interface TwinFallback2DProps {
  state: State | null;
  policy: Policy;
  latestDecision: DecisionEvent | null;
  stale: boolean;
}

export function TwinFallback2D({ state, policy, latestDecision, stale }: TwinFallback2DProps) {
  const corridorM = policy.corridor_m;
  const dims = getStadiumDims(corridorM);
  const padX = dims.straightLen * 0.5 + dims.radius + 1.8;
  const padZ = dims.radius + 1.8;
  const scale = 55;
  const vbW = padX * 2 * scale;
  const vbH = padZ * 2 * scale;
  const cx = vbW * 0.5;
  const cy = vbH * 0.5;

  const toSvg = (x: number, z: number) => ({
    x: cx + x * scale,
    y: cy + z * scale,
  });

  // Sample centerline path
  const trackSamples = 80;
  const trackPts = Array.from({ length: trackSamples }, (_, i) => {
    const s = sampleStadium((i / trackSamples) * corridorM, corridorM);
    const p = toSvg(s.x, s.z);
    return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }).join(' ') + ' Z';

  const tickCount = Math.floor(corridorM);
  const robotPosM = state?.robot.pos_m ?? 0;
  const robotSample = sampleStadium(robotPosM, corridorM);
  const robotSvg = toSvg(robotSample.x, robotSample.z);

  const reqSpeed = latestDecision?.req ?? 0;
  const ghostPosM = robotPosM + reqSpeed * GHOST_PROJECTION_HORIZON_S;
  const ghostSample = sampleStadium(ghostPosM, corridorM);
  const ghostSvg = toSvg(ghostSample.x, ghostSample.z);

  const envelopeLen = state ? computeDisplayStoppingDistance(state.robot.speed_mps, policy) : policy.margin_m;
  const pedActive = state?.ped.active === 1;
  const pedPosM = state?.ped.pos_m ?? 0;
  const pedDist = pedActive ? forwardCorridorDistance(robotPosM, pedPosM, corridorM) : Infinity;
  const pedInsideEnvelope = pedActive && pedDist <= envelopeLen;
  const envelopeColor = pedInsideEnvelope ? '#FF3B5C' : getModeHexColor(state?.gov.mode);

  const envSegments = 16;
  const envPath = Array.from({ length: envSegments + 1 }, (_, i) => {
    const s = sampleStadium(robotPosM + (i / envSegments) * envelopeLen, corridorM);
    const p = toSvg(s.x, s.z);
    return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }).join(' ');

  const leaseFrac =
    state && policy.lease_ms > 0 ? Math.min(1, Math.max(0, state.robot.lease_left_ms / policy.lease_ms)) : 0;
  const leaseCirc = 2 * Math.PI * 16;

  const pedSample = pedActive ? sampleStadium(pedPosM, corridorM) : null;
  const pedSvg = pedSample ? toSvg(pedSample.x, pedSample.z) : null;

  const nurseSample = sampleStadium(0, corridorM);
  const nurseSvg = toSvg(nurseSample.x + nurseSample.nx * 1.15, nurseSample.z + nurseSample.nz * 1.15);

  return (
    <div className="relative flex h-full min-h-[340px] w-full items-center justify-center rounded-lg bg-void/90 p-3">
      <svg
        viewBox={`0 0 ${vbW} ${vbH}`}
        className="h-full max-h-[360px] w-full"
        role="img"
        aria-label="2D top-down corridor digital twin"
      >
        {/* Corridor track */}
        <path d={trackPts} fill="none" stroke="rgba(120,200,255,0.16)" strokeWidth={scale * 1.4} />
        <path d={trackPts} fill="none" stroke="#0B121D" strokeWidth={scale * 1.25} />
        <path d={trackPts} fill="none" stroke="rgba(45,226,230,0.22)" strokeWidth="1.5" strokeDasharray="4 4" />

        {/* 1 m ticks */}
        {Array.from({ length: tickCount }, (_, m) => {
          const s = sampleStadium(m, corridorM);
          const p1 = toSvg(s.x - s.nx * 0.55, s.z - s.nz * 0.55);
          const p2 = toSvg(s.x + s.nx * 0.55, s.z + s.nz * 0.55);
          return (
            <line
              key={m}
              x1={p1.x}
              y1={p1.y}
              x2={p2.x}
              y2={p2.y}
              stroke="rgba(143,164,189,0.35)"
              strokeWidth="1"
            />
          );
        })}

        {/* Nurse station landmark */}
        <g transform={`translate(${nurseSvg.x}, ${nurseSvg.y})`}>
          <rect x="-28" y="-9" width="56" height="18" rx="4" fill="#101824" stroke="#2DE2E6" strokeOpacity="0.45" />
          <text x="0" y="3" textAnchor="middle" fill="#8FA4BD" fontSize="8" fontFamily="JetBrains Mono, monospace">
            NURSE STN
          </text>
        </g>

        {/* Stopping envelope ribbon */}
        {state && (
          <path
            d={envPath}
            fill="none"
            stroke={stale ? '#5B6B80' : envelopeColor}
            strokeWidth="12"
            strokeOpacity="0.42"
            strokeLinecap="round"
            data-testid="twin-envelope-2d"
          />
        )}

        {/* AI ghost (violet) */}
        {state && (
          <g
            transform={`translate(${ghostSvg.x}, ${ghostSvg.y}) rotate(${(Math.atan2(ghostSample.tz, ghostSample.tx) * 180) / Math.PI})`}
            opacity={stale ? 0.25 : 0.6}
            data-testid="twin-ghost-2d"
          >
            <rect x="-10" y="-7" width="20" height="14" rx="3" fill="#A78BFA" fillOpacity="0.32" stroke="#A78BFA" strokeWidth="1.6" />
          </g>
        )}

        {/* Pedestrian */}
        {pedSvg && (
          <g transform={`translate(${pedSvg.x}, ${pedSvg.y})`} data-testid="twin-pedestrian-2d">
            <circle r="14" fill={pedInsideEnvelope ? '#FF3B5C' : '#FFC24B'} fillOpacity="0.22" />
            <circle r="7" fill={pedInsideEnvelope ? '#FF3B5C' : '#FFC24B'} stroke="#04060A" strokeWidth="1.5" />
          </g>
        )}

        {/* Real Robot (cyan) + Lease ring */}
        {state && (
          <g transform={`translate(${robotSvg.x}, ${robotSvg.y})`} data-testid="twin-robot-2d">
            <circle r="16" fill="none" stroke="#5B6B80" strokeWidth="2.5" strokeOpacity="0.4" />
            {leaseFrac > 0 && (
              <circle
                r="16"
                fill="none"
                stroke={stale ? '#5B6B80' : '#2DE2E6'}
                strokeWidth="2.5"
                strokeDasharray={`${(leaseFrac * leaseCirc).toFixed(1)} ${leaseCirc.toFixed(1)}`}
                transform="rotate(-90)"
              />
            )}
            <g transform={`rotate(${(Math.atan2(robotSample.tz, robotSample.tx) * 180) / Math.PI})`}>
              <rect x="-11" y="-8" width="22" height="16" rx="4" fill={stale ? '#5B6B80' : '#2DE2E6'} />
              <circle cx="4" cy="0" r="3" fill="#04060A" />
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}
