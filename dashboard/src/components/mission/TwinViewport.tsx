import { useEffect, useRef, useState } from 'react';
import { Box, Camera, Compass, Eye, Layers, Maximize2, Minimize2 } from 'lucide-react';
import type { DecisionEvent, Policy, State } from '@tickguard/protocol';
import { computeDisplayStoppingDistance, forwardCorridorDistance } from '../../utils/corridorMath.js';
import { GHOST_PROJECTION_HORIZON_S } from '../../utils/twinConstants.js';
import { useLiveDisplaySnapshot, useTickguardStore } from '../../store/useTickguardStore.js';
import { EmptyState, ErrorBoundary, Panel } from '../ui/index.js';
import { TwinFallback2D } from './TwinFallback2D.js';
import { TwinScene, type CameraPreset, type TwinQuality } from './TwinScene.js';

export interface TwinViewportProps {
  overrideState?: State | null;
  overridePrevState?: State | null;
  overridePolicy?: Policy | null;
  overrideDecision?: DecisionEvent | null;
  isReplay?: boolean;
}

function detectWebGlSupport(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'chase', label: 'Chase' },
  { id: 'top', label: 'Top-down' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'auto', label: 'Auto-Incident' },
];

export function TwinViewport({
  overrideState,
  overridePrevState,
  overridePolicy,
  overrideDecision,
  isReplay = false,
}: TwinViewportProps) {
  const storePrevState = useTickguardStore((s) => s.prevState);
  const lastStateRxWallMs = useTickguardStore((s) => s.lastStateRxWallMs);
  const prevStateRxWallMs = useTickguardStore((s) => s.prevStateRxWallMs);
  const live = useLiveDisplaySnapshot();

  const state = overrideState !== undefined ? overrideState : live.state;
  const prevState = overridePrevState !== undefined ? overridePrevState : storePrevState;
  const policy = overridePolicy !== undefined ? overridePolicy : live.hello?.policy ?? null;
  const latestDecision = overrideDecision !== undefined ? overrideDecision : live.latestDecision;
  const stale = isReplay ? false : live.stale && state !== null;

  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('auto');
  const [quality, setQuality] = useState<TwinQuality>('high');
  const [force2d, setForce2d] = useState(false);
  const [webglOk, setWebglOk] = useState<boolean>(() => detectWebGlSupport());
  const [expanded, setExpanded] = useState(false);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const suppressLossRef = useRef(false);

  useEffect(() => {
    setWebglOk(detectWebGlSupport());
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setExpanded(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const show2d = force2d || !webglOk;

  const handleToggleDimension = () => {
    if (show2d) {
      const hasWebGl = detectWebGlSupport();
      setWebglOk(hasWebGl);
      if (hasWebGl) {
        suppressLossRef.current = false;
        setForce2d(false);
      }
    } else {
      suppressLossRef.current = true;
      setForce2d(true);
    }
  };

  const handleToggleFullscreen = async () => {
    const el = stageContainerRef.current;
    if (!expanded) {
      setExpanded(true);
      if (el && typeof el.requestFullscreen === 'function') {
        try {
          await el.requestFullscreen();
        } catch {
          // Graceful CSS fixed-overlay fallback stays active via `expanded`
        }
      }
    } else {
      setExpanded(false);
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        try {
          await document.exitFullscreen();
        } catch {
          // Ignore exit errors
        }
      }
    }
  };

  const envelopeM = state && policy ? computeDisplayStoppingDistance(state.robot.speed_mps, policy) : null;
  const pedActive = state?.ped.active === 1;
  const pedGap =
    state && policy && pedActive
      ? forwardCorridorDistance(state.robot.pos_m, state.ped.pos_m, policy.corridor_m)
      : null;
  const pedInsideEnvelope = envelopeM !== null && pedGap !== null && pedGap <= envelopeM;

  return (
    <Panel
      title="3D Environment – Hospital Corridor"
      subtitle={
        policy
          ? `Loop ${policy.corridor_m.toFixed(1)} m · Cyan = reality · Violet = AI ${GHOST_PROJECTION_HORIZON_S}s`
          : 'Awaiting target hello policy'
      }
      icon={<Box className="h-4 w-4" aria-hidden="true" />}
      glow={pedInsideEnvelope && !stale ? 'alert' : state && !stale ? 'live' : 'none'}
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          {/* 2D | 3D quick pill switcher */}
          <button
            type="button"
            data-testid="twin-dimension-toggle"
            onClick={handleToggleDimension}
            aria-pressed={show2d}
            aria-label={show2d ? 'Switch to 3D corridor view' : 'Switch to 2D corridor view'}
            title={show2d ? 'Showing 2D map — click to switch back to 3D' : 'Showing 3D twin — click to switch to 2D'}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-semibold transition-all ${
              show2d
                ? 'border-ai/50 bg-ai/15 text-ai'
                : 'border-qnx/45 bg-qnx/12 text-qnx shadow-[0_0_12px_-4px_rgba(0,217,255,0.45)]'
            }`}
          >
            <Eye className="h-3 w-3" aria-hidden="true" />
            <span>{show2d ? '2D' : '3D'}</span>
          </button>

          {/* Quality selector */}
          <button
            type="button"
            onClick={() => setQuality((q) => (q === 'high' ? 'perf' : 'high'))}
            aria-label="Toggle rendering quality"
            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-surface-2 px-2 py-1 font-mono text-[11px] text-ink-secondary transition-colors hover:border-hairline-strong hover:text-ink-primary"
          >
            <Layers className="h-3 w-3 text-qnx" aria-hidden="true" />
            <span>{quality === 'high' ? 'High' : 'Fast'}</span>
          </button>

          {/* Fullscreen expand toggle */}
          <button
            type="button"
            data-testid="twin-fullscreen-toggle"
            onClick={() => void handleToggleFullscreen()}
            aria-pressed={expanded}
            aria-label={expanded ? 'Exit fullscreen twin view' : 'Expand fullscreen twin view'}
            title={expanded ? 'Exit fullscreen' : 'Fullscreen 3D environment'}
            className="inline-flex items-center justify-center rounded-lg border border-hairline bg-surface-2 p-1.5 text-ink-secondary transition-colors hover:border-qnx/45 hover:text-qnx"
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        </div>
      }
    >
      {/* Camera controls strip */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex flex-wrap items-center rounded-lg border border-hairline bg-surface-1/80 p-0.5"
          role="group"
          aria-label="Camera preset"
        >
          <Camera className="mx-2 h-3.5 w-3.5 text-qnx" aria-hidden="true" />
          {CAMERA_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setCameraPreset(p.id)}
              aria-pressed={cameraPreset === p.id}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-all ${
                cameraPreset === p.id
                  ? 'bg-qnx/20 font-semibold text-qnx shadow-[inset_0_0_0_1px_rgba(0,217,255,0.35)]'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="hidden items-center gap-2 font-mono text-[10px] text-ink-secondary sm:flex">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#A78BFA]" aria-hidden="true" /> AI Trajectory
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-qnx" aria-hidden="true" /> Safe Path
          </span>
        </div>
      </div>

      {!policy ? (
        <div className="flex min-h-[360px] items-center justify-center rounded-xl border border-hairline bg-void/70">
          <EmptyState
            icon={Compass}
            title="Awaiting target policy"
            description="Corridor geometry, stopping envelope, and lease ring initialize once the target sends `hello`."
          />
        </div>
      ) : (
        <div
          ref={stageContainerRef}
          data-testid="twin-viewport-stage"
          className={
            expanded
              ? 'fixed inset-4 z-50 overflow-hidden rounded-2xl border border-qnx/50 bg-void shadow-2xl'
              : 'relative h-[320px] w-full overflow-hidden rounded-xl border border-hairline bg-[#020712] xl:h-[340px] 2xl:h-[430px]'
          }
        >
          {expanded && (
            <button
              type="button"
              onClick={() => void handleToggleFullscreen()}
              aria-label="Close expanded view"
              className="absolute right-3 top-3 z-30 inline-flex items-center gap-1.5 rounded-lg border border-qnx/50 bg-surface-2/90 px-2.5 py-1 font-mono text-xs text-qnx backdrop-blur-md hover:bg-surface-3"
            >
              <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Exit Fullscreen</span>
            </button>
          )}

          {isReplay && (
            <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-md border border-ai/50 bg-ai/20 px-2.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-ai backdrop-blur-sm">
              REPLAY
            </div>
          )}

          {pedInsideEnvelope && !stale && (
            <div
              data-testid="envelope-breach-badge"
              className="pointer-events-none absolute right-3 top-3 z-20 rounded-lg border border-[#FF3B5C]/70 bg-[#FF3B5C]/25 px-3 py-1 font-mono text-[11px] font-semibold text-[#FF92A5] shadow-[0_0_24px_-4px_rgba(255,59,92,0.75)] backdrop-blur-md"
            >
              OBSTACLE IN STOPPING ENVELOPE
            </div>
          )}

          <ErrorBoundary name="3D Viewport">
            {show2d ? (
              <TwinFallback2D state={state} policy={policy} latestDecision={latestDecision} stale={stale} />
            ) : (
              <TwinScene
                state={state}
                prevState={prevState}
                policy={policy}
                latestDecision={latestDecision}
                lastStateRxWallMs={lastStateRxWallMs}
                prevStateRxWallMs={prevStateRxWallMs}
                cameraPreset={cameraPreset}
                quality={quality}
                stale={stale}
                isReplay={isReplay}
                onWebGlLost={() => {
                  if (!suppressLossRef.current) {
                    setWebglOk(false);
                  }
                }}
              />
            )}
          </ErrorBoundary>

          {/* Compact translucent HUD telemetry overlay */}
          <div className="pointer-events-none absolute bottom-2 left-2.5 right-2.5 z-10 flex flex-wrap items-center justify-between gap-x-2.5 gap-y-0.5 rounded-lg border border-hairline bg-[#040B1A]/85 px-2.5 py-1 font-mono text-[10px] backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
              <span className="text-qnx tabular-nums">
                v: {state ? state.robot.speed_mps.toFixed(2) : '—'} m/s
              </span>
              <span className="text-ai tabular-nums">
                ghost: {latestDecision ? latestDecision.req.toFixed(2) : '—'} m/s
              </span>
              <span className="text-ink-secondary tabular-nums">
                env: {envelopeM !== null ? envelopeM.toFixed(2) : '—'} m
              </span>
              <span className="text-ink-secondary tabular-nums">
                lease: {state ? `${state.robot.lease_left_ms}/${policy.lease_ms} ms` : '—'}
              </span>
            </div>
            <div className={`tabular-nums ${pedInsideEnvelope ? 'font-semibold text-[#FF6B85]' : 'text-ink-secondary'}`}>
              {pedActive && pedGap !== null ? `ped gap: ${pedGap.toFixed(2)} m` : 'path clear'}
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}
