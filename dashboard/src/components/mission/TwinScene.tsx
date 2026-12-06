import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, MeshReflectorMaterial, OrbitControls, Sparkles } from '@react-three/drei';
import { Bloom, EffectComposer, SMAA, Vignette } from '@react-three/postprocessing';
import type { DecisionEvent, Policy, State } from '@tickguard/protocol';
import {
  computeDisplayStoppingDistance,
  forwardCorridorDistance,
  getModeHexColor,
  sampleStadium,
  sampleStadiumCurvature,
} from '../../utils/corridorMath.js';
import { lerpCorridorPos } from '../../utils/interpolation.js';
import {
  CORRIDOR_CEILING_HEIGHT_M,
  CORRIDOR_TRACK_WIDTH_M,
  CORRIDOR_WALL_HEIGHT_M,
  GHOST_PROJECTION_HORIZON_S,
  LIDAR_RAY_COUNT,
  LIDAR_SPREAD_RAD,
} from '../../utils/twinConstants.js';
import {
  createRoverBodyGeometry,
  createRoverCanopyGeometry,
  createRoverLightbarGeometry,
  createRoverLowerSkirtGeometry,
  createRoverRearLightGeometry,
  createRoverShoulderPipeGeometry,
  createStadiumFloorGeometry,
  createStadiumTubeGeometry,
  createStadiumWallStripGeometry,
  raycastCorridorRay,
} from '../../utils/twinGeometry.js';
import {
  createExteriorDeckTextures,
  createHospitalFloorTextures,
  createLaserFlareTexture,
  createNurseMonitorTexture,
  createNurseSignTexture,
  createRadarDiscTexture,
  createRobotDisplayTexture,
  createRoverShellTextures,
  createSoftGlowTexture,
  createTireTreadTextures,
} from '../../utils/twinTextures.js';

export type CameraPreset = 'chase' | 'top' | 'orbit' | 'auto';
export type TwinQuality = 'high' | 'perf';

export interface TwinSceneProps {
  state: State | null;
  prevState: State | null;
  policy: Policy;
  latestDecision: DecisionEvent | null;
  lastStateRxWallMs: number | null;
  prevStateRxWallMs: number | null;
  cameraPreset: CameraPreset;
  quality: TwinQuality;
  stale: boolean;
  isReplay?: boolean;
  onWebGlLost?: () => void;
}

// Pre-allocated scratch objects — zero per-frame allocations inside useFrame.
const _mat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);
const _col = new THREE.Color();
const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();
const _lookCurr = new THREE.Vector3();

const LEASE_SEGMENTS = 48;
const ENVELOPE_SLICES = 24;
const RAIL_POST_SPACING_M = 2.0;

function CorridorEnvironment({ corridorM, quality }: { corridorM: number; quality: TwinQuality }) {
  const ticksRef = useRef<THREE.InstancedMesh>(null);
  const lightsRef = useRef<THREE.InstancedMesh>(null);
  const archBeamsRef = useRef<THREE.InstancedMesh>(null);
  const mullionsRef = useRef<THREE.InstancedMesh>(null);
  const stanchionsRef = useRef<THREE.InstancedMesh>(null);
  const doorsRef = useRef<THREE.InstancedMesh>(null);
  const doorFramesRef = useRef<THREE.InstancedMesh>(null);
  const amberBarsRef = useRef<THREE.InstancedMesh>(null);
  const pillarsRef = useRef<THREE.InstancedMesh>(null);

  const hw = CORRIDOR_TRACK_WIDTH_M * 0.5;
  const wallHeightOuter = Math.max(CORRIDOR_WALL_HEIGHT_M, 1.92);
  const wainscotTop = 0.16;
  const glassTop = wallHeightOuter;
  const innerGlassTop = 0.84;

  const repeatU = Math.max(4, Math.round(corridorM / 2));
  const floorTex = useMemo(() => createHospitalFloorTextures(repeatU), [repeatU]);
  const exteriorDeckTex = useMemo(() => createExteriorDeckTextures(), []);
  const nurseSignTex = useMemo(() => createNurseSignTexture(), []);
  const monitorTex = useMemo(() => createNurseMonitorTexture(), []);
  const nursePose = useMemo(() => sampleStadium(0, corridorM), [corridorM]);

  const geos = useMemo(() => {
    const floor = createStadiumFloorGeometry(corridorM, CORRIDOR_TRACK_WIDTH_M, 160, true);
    const outerWainscot = createStadiumWallStripGeometry(corridorM, hw + 0.02, 0.0, wainscotTop, 160);
    const outerGlass = createStadiumWallStripGeometry(corridorM, hw + 0.02, wainscotTop, glassTop, 160);
    const innerCurb = createStadiumWallStripGeometry(corridorM, -hw - 0.01, 0.0, 0.14, 160);
    const innerGlass = createStadiumWallStripGeometry(corridorM, -hw - 0.01, 0.14, innerGlassTop, 160);
    const innerRail = createStadiumTubeGeometry(corridorM, -hw - 0.01, innerGlassTop + 0.015, 0.022);
    const outerHandrail = createStadiumTubeGeometry(corridorM, hw - 0.03, 0.37, 0.022);
    const innerCoveLed = createStadiumTubeGeometry(corridorM, -hw + 0.01, 0.045, 0.012);
    const outerCoveLed = createStadiumTubeGeometry(corridorM, hw - 0.01, 0.045, 0.012);
    return {
      floor,
      outerWainscot,
      outerGlass,
      innerCurb,
      innerGlass,
      innerRail,
      outerHandrail,
      innerCoveLed,
      outerCoveLed,
    };
  }, [corridorM, hw, wainscotTop, glassTop, innerGlassTop]);

  useEffect(() => {
    return () => {
      floorTex.map.dispose();
      floorTex.roughnessMap.dispose();
      floorTex.bumpMap.dispose();
      exteriorDeckTex.map.dispose();
      exteriorDeckTex.roughnessMap.dispose();
      exteriorDeckTex.bumpMap.dispose();
      nurseSignTex.dispose();
      monitorTex.dispose();
      geos.floor.dispose();
      geos.outerWainscot.dispose();
      geos.outerGlass.dispose();
      geos.innerCurb.dispose();
      geos.innerGlass.dispose();
      geos.innerRail.dispose();
      geos.outerHandrail.dispose();
      geos.innerCoveLed.dispose();
      geos.outerCoveLed.dispose();
    };
  }, [floorTex, exteriorDeckTex, nurseSignTex, monitorTex, geos]);

  const tickCount = Math.max(4, Math.floor(corridorM));
  const bayCount = Math.max(4, Math.floor(corridorM / RAIL_POST_SPACING_M));
  const doorCount = Math.max(2, Math.floor(corridorM / 4));

  useEffect(() => {
    if (ticksRef.current) {
      for (let i = 0; i < tickCount; i++) {
        const s = sampleStadium(i, corridorM);
        _pos.set(s.x - s.nx * (hw - 0.14), 0.005, s.z - s.nz * (hw - 0.14));
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.035, 1, 0.18);
        _mat.compose(_pos, _quat, _scale);
        ticksRef.current.setMatrixAt(i, _mat);
      }
      ticksRef.current.instanceMatrix.needsUpdate = true;
    }

    if (lightsRef.current && archBeamsRef.current) {
      for (let i = 0; i < bayCount; i++) {
        const s = sampleStadium((i + 0.5) * (corridorM / bayCount), corridorM);
        // Linear recessed LED luminaire
        _pos.set(s.x, CORRIDOR_CEILING_HEIGHT_M - 0.04, s.z);
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.76, 0.03, 0.12);
        _mat.compose(_pos, _quat, _scale);
        lightsRef.current.setMatrixAt(i, _mat);

        // Ceiling structural rib cross-beam
        _pos.set(s.x, CORRIDOR_CEILING_HEIGHT_M, s.z);
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.08, 0.07, CORRIDOR_TRACK_WIDTH_M + 0.16);
        _mat.compose(_pos, _quat, _scale);
        archBeamsRef.current.setMatrixAt(i, _mat);
      }
      lightsRef.current.instanceMatrix.needsUpdate = true;
      archBeamsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (mullionsRef.current && stanchionsRef.current) {
      for (let i = 0; i < bayCount; i++) {
        const s = sampleStadium(i * (corridorM / bayCount), corridorM);
        // Outer glass wall vertical aluminum mullion
        _pos.set(s.x + s.nx * (hw + 0.03), glassTop * 0.5, s.z + s.nz * (hw + 0.03));
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.045, glassTop, 0.045);
        _mat.compose(_pos, _quat, _scale);
        mullionsRef.current.setMatrixAt(i, _mat);

        // Inner atrium balustrade stainless post
        _pos.set(s.x - s.nx * (hw + 0.01), innerGlassTop * 0.5, s.z - s.nz * (hw + 0.01));
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.035, innerGlassTop, 0.035);
        _mat.compose(_pos, _quat, _scale);
        stanchionsRef.current.setMatrixAt(i, _mat);
      }
      mullionsRef.current.instanceMatrix.needsUpdate = true;
      stanchionsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (doorsRef.current && doorFramesRef.current) {
      for (let i = 0; i < doorCount; i++) {
        // Place room doors spaced away from Nurse Station at s = 0
        const dist = (i + 0.65) * (corridorM / doorCount);
        const s = sampleStadium(dist, corridorM);
        const wallOff = hw + 0.045;
        // Flush architectural door leaf
        _pos.set(s.x + s.nx * wallOff, 0.94, s.z + s.nz * wallOff);
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.84, 1.88, 0.03);
        _mat.compose(_pos, _quat, _scale);
        doorsRef.current.setMatrixAt(i, _mat);

        // Steel frame + kickplate molding around the door bay
        _pos.set(s.x + s.nx * (wallOff - 0.01), 0.16, s.z + s.nz * (wallOff - 0.01));
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.86, 0.32, 0.04);
        _mat.compose(_pos, _quat, _scale);
        doorFramesRef.current.setMatrixAt(i, _mat);
      }
      doorsRef.current.instanceMatrix.needsUpdate = true;
      doorFramesRef.current.instanceMatrix.needsUpdate = true;
    }

    if (amberBarsRef.current) {
      for (let i = 0; i < bayCount; i++) {
        const s = sampleStadium((i + 0.35) * (corridorM / bayCount), corridorM);
        _pos.set(s.x + s.nx * (hw + 0.01), 1.05, s.z + s.nz * (hw + 0.01));
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.54, 0.024, 0.018);
        _mat.compose(_pos, _quat, _scale);
        amberBarsRef.current.setMatrixAt(i, _mat);
      }
      amberBarsRef.current.instanceMatrix.needsUpdate = true;
    }

    if (pillarsRef.current) {
      for (let i = 0; i < bayCount; i++) {
        const s = sampleStadium((i + 0.15) * (corridorM / bayCount), corridorM);
        _pos.set(s.x + s.nx * (hw + 0.42), 0.23, s.z + s.nz * (hw + 0.42));
        _quat.setFromAxisAngle(_up, s.yaw);
        _scale.set(0.16, 0.46, 0.24);
        _mat.compose(_pos, _quat, _scale);
        pillarsRef.current.setMatrixAt(i, _mat);
      }
      pillarsRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [corridorM, hw, tickCount, bayCount, doorCount, glassTop, innerGlassTop]);

  return (
    <group>
      {/* Architectural basalt/slate surround deck (replaces bare grid void) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.045, 0]} receiveShadow>
        <planeGeometry args={[56, 56]} />
        <meshStandardMaterial
          map={exteriorDeckTex.map}
          roughnessMap={exteriorDeckTex.roughnessMap}
          bumpMap={exteriorDeckTex.bumpMap}
          bumpScale={0.012}
          roughness={0.44}
          metalness={0.34}
        />
      </mesh>

      {/* Central Robotics Atrium Architectural Core inside the oval courtyard */}
      <group position={[0, 0, 0]}>
        <mesh position={[0, 0.02, 0]} receiveShadow>
          <cylinderGeometry args={[0.58, 0.68, 0.09, 32]} />
          <meshStandardMaterial color="#0A1422" roughness={0.42} metalness={0.52} />
        </mesh>
        <mesh position={[0, 0.072, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.56, 0.01, 8, 48]} />
          <meshStandardMaterial color="#00E5FF" emissive="#00E5FF" emissiveIntensity={1.15} />
        </mesh>
        <mesh position={[0, 0.82, 0]}>
          <cylinderGeometry args={[0.24, 0.24, 1.52, 24]} />
          <meshPhysicalMaterial
            color="#0B2338"
            roughness={0.14}
            metalness={0.22}
            transparent
            opacity={0.44}
            depthWrite={false}
          />
        </mesh>
        {[0, 1, 2, 3, 4, 5].map((idx) => {
          const ang = (idx * Math.PI) / 3;
          return (
            <mesh
              key={idx}
              position={[Math.cos(ang) * 0.44, 0.82, Math.sin(ang) * 0.44]}
              rotation={[0, -ang, 0]}
              castShadow
            >
              <boxGeometry args={[0.045, 1.52, 0.085]} />
              <meshStandardMaterial color="#182A3E" roughness={0.35} metalness={0.72} />
            </mesh>
          );
        })}
        <mesh position={[0, 1.58, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.52, 0.022, 10, 48]} />
          <meshStandardMaterial color="#1A3248" roughness={0.32} metalness={0.75} />
        </mesh>
        <mesh position={[0, 1.55, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.49, 0.008, 8, 48]} />
          <meshStandardMaterial color="#00E5FF" emissive="#00E5FF" emissiveIntensity={1.25} />
        </mesh>
      </group>

      {/* True planar floor reflections on high quality; clearcoat specular fallback on perf */}
      <mesh geometry={geos.floor} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        {quality === 'high' ? (
          <MeshReflectorMaterial
            resolution={256}
            blur={[0, 0]}
            mirror={0.62}
            mixBlur={0.35}
            mixStrength={1.65}
            mixContrast={1.08}
            depthScale={0.22}
            minDepthThreshold={0.45}
            maxDepthThreshold={1.35}
            map={floorTex.map}
            roughnessMap={floorTex.roughnessMap}
            bumpMap={floorTex.bumpMap}
            bumpScale={0.008}
            color="#A8C4E0"
            roughness={0.22}
            metalness={0.34}
          />
        ) : (
          <meshPhysicalMaterial
            map={floorTex.map}
            roughnessMap={floorTex.roughnessMap}
            bumpMap={floorTex.bumpMap}
            bumpScale={0.008}
            roughness={0.22}
            metalness={0.26}
            clearcoat={0.92}
            clearcoatRoughness={0.11}
          />
        )}
      </mesh>

      {/* Outer corridor structural wing buttress columns */}
      <instancedMesh ref={pillarsRef} args={[undefined, undefined, bayCount]} castShadow receiveShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#0D1927" roughness={0.48} metalness={0.42} />
      </instancedMesh>

      {/* Outer corridor wall lower architectural cove curb + tall clear clerestory glazing */}
      <mesh geometry={geos.outerWainscot} receiveShadow>
        <meshStandardMaterial color="#182A3E" roughness={0.45} metalness={0.35} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geos.outerGlass}>
        <meshPhysicalMaterial
          color="#244260"
          roughness={0.12}
          metalness={0.1}
          transparent
          opacity={0.12}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Inner atrium curb & tempered glass guardrail */}
      <mesh geometry={geos.innerCurb} receiveShadow>
        <meshStandardMaterial color="#18273A" roughness={0.4} metalness={0.45} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={geos.innerGlass}>
        <meshPhysicalMaterial
          color="#24405A"
          roughness={0.1}
          metalness={0.15}
          transparent
          opacity={0.22}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Brushed stainless rails */}
      <mesh geometry={geos.innerRail}>
        <meshStandardMaterial color="#7C94AD" roughness={0.25} metalness={0.82} />
      </mesh>
      <mesh geometry={geos.outerHandrail}>
        <meshStandardMaterial color="#8BA2BA" roughness={0.25} metalness={0.85} />
      </mesh>
      {/* Glowing lower cyan baseboard cove LED strips + horizontal amber architectural accents */}
      <mesh geometry={geos.innerCoveLed}>
        <meshStandardMaterial color="#00E5FF" emissive="#00E5FF" emissiveIntensity={1.25} />
      </mesh>
      <mesh geometry={geos.outerCoveLed}>
        <meshStandardMaterial color="#00E5FF" emissive="#00E5FF" emissiveIntensity={1.25} />
      </mesh>
      <instancedMesh ref={amberBarsRef} args={[undefined, undefined, bayCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#FF922B" emissive="#FF922B" emissiveIntensity={1.2} />
      </instancedMesh>

      {/* Aluminum vertical wall mullions & balustrade stanchions */}
      <instancedMesh ref={mullionsRef} args={[undefined, undefined, bayCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#273D54" roughness={0.32} metalness={0.75} />
      </instancedMesh>
      <instancedMesh ref={stanchionsRef} args={[undefined, undefined, bayCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#6D849C" roughness={0.28} metalness={0.82} />
      </instancedMesh>

      {/* 1-metre inlaid distance markers */}
      <instancedMesh ref={ticksRef} args={[undefined, undefined, tickCount]}>
        <boxGeometry args={[1, 0.004, 1]} />
        <meshStandardMaterial color="#4A6B88" emissive="#2DE2E6" emissiveIntensity={0.22} />
      </instancedMesh>

      {/* Overhead structural ceiling portal ribs + linear LED troffers */}
      <instancedMesh ref={archBeamsRef} args={[undefined, undefined, bayCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#132131" roughness={0.42} metalness={0.65} />
      </instancedMesh>
      <instancedMesh ref={lightsRef} args={[undefined, undefined, bayCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#E6F4FF" emissive="#9FD6FF" emissiveIntensity={1.1} />
      </instancedMesh>

      {/* Architectural frosted-glass hospital room doors + stainless kickplates */}
      <instancedMesh ref={doorsRef} args={[undefined, undefined, doorCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshPhysicalMaterial
          color="#243D56"
          roughness={0.22}
          metalness={0.25}
          transparent
          opacity={0.46}
          depthWrite={false}
        />
      </instancedMesh>
      <instancedMesh ref={doorFramesRef} args={[undefined, undefined, doorCount]}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#587088" roughness={0.28} metalness={0.8} />
      </instancedMesh>

      {/* Architectural Nurse Triage Station outside s = 0 */}
      <group
        position={[nursePose.x + nursePose.nx * (hw + 0.56), 0, nursePose.z + nursePose.nz * (hw + 0.56)]}
        rotation={[0, nursePose.yaw, 0]}
      >
        {/* Main reception cabinet base */}
        <mesh position={[0, 0.44, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.9, 0.88, 0.62]} />
          <meshStandardMaterial color="#0F1926" roughness={0.42} metalness={0.3} />
        </mesh>
        {/* Under-counter cyan cove accent strip */}
        <mesh position={[0, 0.06, -0.32]}>
          <boxGeometry args={[1.82, 0.04, 0.02]} />
          <meshStandardMaterial color="#2DE2E6" emissive="#2DE2E6" emissiveIntensity={0.75} />
        </mesh>
        {/* Worktop composite surface */}
        <mesh position={[0, 0.9, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.98, 0.05, 0.72]} />
          <meshPhysicalMaterial color="#1B2A3B" roughness={0.22} metalness={0.2} clearcoat={0.58} />
        </mesh>
        {/* Raised glass patient transaction lip */}
        <mesh position={[0, 1.07, -0.22]}>
          <boxGeometry args={[1.86, 0.03, 0.24]} />
          <meshPhysicalMaterial color="#7CC4DB" roughness={0.1} metalness={0.1} transparent opacity={0.42} />
        </mesh>
        {/* Dual clinical triage workstation monitors */}
        {[-0.42, 0.42].map((mx, idx) => (
          <group key={idx} position={[mx, 0.93, 0.06]} rotation={[0, idx === 0 ? 0.18 : -0.18, 0]}>
            <mesh position={[0, 0.12, 0.04]}>
              <boxGeometry args={[0.04, 0.24, 0.04]} />
              <meshStandardMaterial color="#465C73" roughness={0.3} metalness={0.75} />
            </mesh>
            <mesh position={[0, 0.24, 0]} rotation={[-0.14, 0, 0]}>
              <boxGeometry args={[0.42, 0.26, 0.024]} />
              <meshStandardMaterial color="#0C141E" roughness={0.35} metalness={0.6} />
            </mesh>
            <mesh position={[0, 0.24, 0.016]} rotation={[-0.14, 0, 0]}>
              <planeGeometry args={[0.38, 0.22]} />
              <meshBasicMaterial map={monitorTex} side={THREE.DoubleSide} />
            </mesh>
          </group>
        ))}
        {/* Ergonomic clinician stool silhouette */}
        <mesh position={[0, 0.52, 0.56]}>
          <cylinderGeometry args={[0.19, 0.19, 0.06, 16]} />
          <meshStandardMaterial color="#162232" roughness={0.6} />
        </mesh>
        <mesh position={[0, 0.26, 0.56]}>
          <cylinderGeometry args={[0.03, 0.03, 0.48, 10]} />
          <meshStandardMaterial color="#587088" metalness={0.8} roughness={0.25} />
        </mesh>
        {/* Suspended Nurse Station wayfinding gantry */}
        <mesh position={[-0.86, 1.38, -0.24]}>
          <cylinderGeometry args={[0.015, 0.015, 0.72, 8]} />
          <meshStandardMaterial color="#587088" metalness={0.85} roughness={0.2} />
        </mesh>
        <mesh position={[0.86, 1.38, -0.24]}>
          <cylinderGeometry args={[0.015, 0.015, 0.72, 8]} />
          <meshStandardMaterial color="#587088" metalness={0.85} roughness={0.2} />
        </mesh>
        <mesh position={[0, 1.72, -0.24]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[1.76, 0.44]} />
          <meshBasicMaterial map={nurseSignTex} side={THREE.DoubleSide} />
        </mesh>
      </group>
    </group>
  );
}

function TwinEntities({
  state,
  prevState,
  policy,
  latestDecision,
  lastStateRxWallMs,
  prevStateRxWallMs,
  cameraPreset,
  quality,
  stale,
  isReplay,
}: Omit<TwinSceneProps, 'onWebGlLost'>) {
  const robotRef = useRef<THREE.Group>(null);
  const chassisRef = useRef<THREE.Group>(null);
  const ghostRef = useRef<THREE.Group>(null);
  const pedRef = useRef<THREE.Group>(null);
  const lidarGroupRef = useRef<THREE.Group>(null);
  const leaseRingRef = useRef<THREE.InstancedMesh>(null);
  const lidarDotsRef = useRef<THREE.InstancedMesh>(null);
  const pedHaloMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const pedBoxMatRef = useRef<THREE.LineBasicMaterial>(null);
  const envelopeMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const envelopeCoreMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const aiTrajMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const lidarLineMatRef = useRef<THREE.LineBasicMaterial>(null);
  const lidarDotMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const radarDiscRef = useRef<THREE.Mesh>(null);
  const radarMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const wheelsRef = useRef<Array<THREE.Group | null>>([null, null, null, null]);
  const frontSteerRefs = useRef<Array<THREE.Group | null>>([null, null]);

  const lastDecisionSeqRef = useRef<number>(0);
  const ghostSnapRef = useRef<number>(0);
  const smoothLeadRef = useRef<number>(0);
  const wheelSpinRef = useRef<number>(0);
  const steerRef = useRef<number>(0);
  const prevSpeedRef = useRef<number>(0);
  const pitchRef = useRef<number>(0);
  const rollRef = useRef<number>(0);
  const camInitRef = useRef<boolean>(false);
  const { camera } = useThree();
  const controlsRef = useRef<React.ComponentRef<typeof OrbitControls>>(null);

  const robotDisplayTex = useMemo(() => createRobotDisplayTexture(), []);
  const radarTex = useMemo(() => createRadarDiscTexture(), []);
  const roverShellTex = useMemo(() => createRoverShellTextures(), []);
  const tireTex = useMemo(() => createTireTreadTextures(), []);
  const laserFlareTex = useMemo(() => createLaserFlareTexture(), []);
  const softGlowTex = useMemo(() => createSoftGlowTexture(), []);

  const roverBodyGeo = useMemo(() => createRoverBodyGeometry(), []);
  const roverLowerGeo = useMemo(() => createRoverLowerSkirtGeometry(), []);
  const roverCanopyGeo = useMemo(() => createRoverCanopyGeometry(), []);
  const roverLightbarGeo = useMemo(() => createRoverLightbarGeometry(), []);
  const roverRearLightGeo = useMemo(() => createRoverRearLightGeometry(), []);
  const roverLeftPipeGeo = useMemo(() => createRoverShoulderPipeGeometry(-1), []);
  const roverRightPipeGeo = useMemo(() => createRoverShoulderPipeGeometry(1), []);
  const wheelGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.126, 0.126, 0.096, 32);
    g.rotateX(Math.PI * 0.5);
    return g;
  }, []);
  const wheelHubGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.078, 0.078, 0.098, 20);
    g.rotateX(Math.PI * 0.5);
    return g;
  }, []);
  const wheelRimGeo = useMemo(() => new THREE.TorusGeometry(0.088, 0.0045, 10, 32), []);
  const pedBoxGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(0.52, 1.72, 0.52)), []);

  // Pre-allocated stopping-envelope (halo + core laser beam) & AI trajectory ribbon geometries
  const envelopeGeo = useMemo(() => {
    const verts = new Float32Array((ENVELOPE_SLICES + 1) * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i < ENVELOPE_SLICES; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.setIndex(idx);
    return g;
  }, []);

  const envelopeCoreGeo = useMemo(() => {
    const verts = new Float32Array((ENVELOPE_SLICES + 1) * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i < ENVELOPE_SLICES; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.setIndex(idx);
    return g;
  }, []);

  const aiTrajGeo = useMemo(() => {
    const verts = new Float32Array((ENVELOPE_SLICES + 1) * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i < ENVELOPE_SLICES; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.setIndex(idx);
    return g;
  }, []);

  // Pre-allocated lidar fan rays
  const lidarGeo = useMemo(() => {
    const verts = new Float32Array(LIDAR_RAY_COUNT * 2 * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    return g;
  }, []);

  useEffect(() => {
    return () => {
      robotDisplayTex.dispose();
      radarTex.dispose();
      roverShellTex.map.dispose();
      roverShellTex.bumpMap.dispose();
      roverShellTex.roughnessMap.dispose();
      tireTex.bumpMap.dispose();
      tireTex.roughnessMap.dispose();
      laserFlareTex.dispose();
      softGlowTex.dispose();
      roverBodyGeo.dispose();
      roverLowerGeo.dispose();
      roverCanopyGeo.dispose();
      roverLightbarGeo.dispose();
      roverRearLightGeo.dispose();
      roverLeftPipeGeo.dispose();
      roverRightPipeGeo.dispose();
      wheelGeo.dispose();
      wheelHubGeo.dispose();
      wheelRimGeo.dispose();
      pedBoxGeo.dispose();
      envelopeGeo.dispose();
      envelopeCoreGeo.dispose();
      aiTrajGeo.dispose();
      lidarGeo.dispose();
    };
  }, [
    robotDisplayTex,
    radarTex,
    roverShellTex,
    tireTex,
    laserFlareTex,
    softGlowTex,
    roverBodyGeo,
    roverLowerGeo,
    roverCanopyGeo,
    roverLightbarGeo,
    roverRearLightGeo,
    roverLeftPipeGeo,
    roverRightPipeGeo,
    wheelGeo,
    wheelHubGeo,
    wheelRimGeo,
    pedBoxGeo,
    envelopeGeo,
    envelopeCoreGeo,
    aiTrajGeo,
    lidarGeo,
  ]);

  // Initialize lease ring segment transforms once
  useEffect(() => {
    const ring = leaseRingRef.current;
    if (!ring) return;
    const radius = 0.58;
    for (let i = 0; i < LEASE_SEGMENTS; i++) {
      const angle = (i / LEASE_SEGMENTS) * Math.PI * 2;
      _pos.set(Math.cos(angle) * radius, 0.032, Math.sin(angle) * radius);
      _quat.setFromAxisAngle(_up, -angle);
      _scale.set(0.028, 1, 0.064);
      _mat.compose(_pos, _quat, _scale);
      ring.setMatrixAt(i, _mat);
    }
    ring.instanceMatrix.needsUpdate = true;
  }, []);

  useEffect(() => {
    if (latestDecision && latestDecision.n !== lastDecisionSeqRef.current) {
      lastDecisionSeqRef.current = latestDecision.n;
      ghostSnapRef.current = 1.0;
    }
  }, [latestDecision]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    const corridorM = policy.corridor_m;
    const hw = CORRIDOR_TRACK_WIDTH_M * 0.5;
    const nowWall = performance.timeOrigin + performance.now();

    let robotPosM = state?.robot.pos_m ?? 0;
    if (
      !isReplay &&
      !stale &&
      state &&
      prevState &&
      lastStateRxWallMs !== null &&
      prevStateRxWallMs !== null &&
      lastStateRxWallMs > prevStateRxWallMs
    ) {
      const period = Math.min(200, Math.max(16, lastStateRxWallMs - prevStateRxWallMs));
      const alpha = Math.min(1, Math.max(0, (nowWall - lastStateRxWallMs) / period));
      robotPosM = lerpCorridorPos(prevState.robot.pos_m, state.robot.pos_m, alpha, corridorM);
    }

    const rPose = sampleStadium(robotPosM, corridorM);
    const kappa = sampleStadiumCurvature(robotPosM, corridorM);
    if (robotRef.current) {
      robotRef.current.position.set(rPose.x, 0, rPose.z);
      robotRef.current.rotation.set(0, rPose.yaw, 0);
    }

    // Spin rugged exposed rover wheels + Ackermann front-wheel curve steering + sprung suspension dynamics
    const spd = stale ? 0 : (state?.robot.speed_mps ?? 0);
    wheelSpinRef.current = (wheelSpinRef.current + (spd * dt) / 0.126) % (Math.PI * 2);
    for (const w of wheelsRef.current) {
      if (w) w.rotation.z = -wheelSpinRef.current;
    }

    const targetSteer = Math.max(-0.42, Math.min(0.42, Math.atan(0.51 * kappa)));
    steerRef.current += (targetSteer - steerRef.current) * Math.min(1, dt * 11);
    for (const st of frontSteerRefs.current) {
      if (st) st.rotation.y = steerRef.current;
    }

    const accel = dt > 0.004 ? (spd - prevSpeedRef.current) / dt : 0;
    prevSpeedRef.current = spd;
    const targetPitch = Math.max(-0.042, Math.min(0.042, accel * 0.016));
    const targetRoll = Math.max(-0.048, Math.min(0.048, kappa * spd * spd * 0.032));
    pitchRef.current += (targetPitch - pitchRef.current) * Math.min(1, dt * 9);
    rollRef.current += (targetRoll - rollRef.current) * Math.min(1, dt * 8);
    const heaveY = spd > 0.05 ? Math.sin(wheelSpinRef.current * 4) * 0.0022 : 0;
    if (chassisRef.current) {
      chassisRef.current.position.y = heaveY;
      chassisRef.current.rotation.set(rollRef.current, 0, pitchRef.current);
    }

    const pedActive = state?.ped.active === 1;
    const pedPosM = state?.ped.pos_m ?? 0;
    const pPose = pedActive ? sampleStadium(pedPosM, corridorM) : null;

    // Corridor-bounded dual-fan lidar raycast + glowing surface impact dots
    const lidarPosAttr = lidarGeo.getAttribute('position') as THREE.BufferAttribute;
    const lidarArr = lidarPosAttr.array as Float32Array;
    const obstacleM = Math.min(
      policy.sensor_range_m,
      Math.max(0.22, state?.gov.obstacle_m ?? policy.sensor_range_m),
    );
    const turretOriginLocalX = 0.02;
    const turretOriginLocalY = 0.54;
    const originWorldX = rPose.x + rPose.tx * turretOriginLocalX;
    const originWorldZ = rPose.z + rPose.tz * turretOriginLocalX;
    const cosY = Math.cos(rPose.yaw);
    const sinY = Math.sin(rPose.yaw);

    if (lidarGroupRef.current) {
      lidarGroupRef.current.rotation.y = (lidarGroupRef.current.rotation.y + dt * 4.2) % (Math.PI * 2);
    }

    const dots = lidarDotsRef.current;
    for (let i = 0; i < LIDAR_RAY_COUNT; i++) {
      const frac = i / (LIDAR_RAY_COUNT - 1) - 0.5;
      const a = frac * LIDAR_SPREAD_RAD;
      const localDx = Math.cos(a);
      const localDz = -Math.sin(a);
      const worldDx = localDx * cosY + localDz * sinY;
      const worldDz = -localDx * sinY + localDz * cosY;

      const maxRay = Math.abs(frac) < 0.25 ? obstacleM : Math.min(policy.sensor_range_m, obstacleM * 1.24);
      const rayLen = raycastCorridorRay(
        originWorldX,
        originWorldZ,
        worldDx,
        worldDz,
        maxRay,
        corridorM,
        hw,
        pedActive,
        pPose?.x ?? 0,
        pPose?.z ?? 0,
      );

      const ex = turretOriginLocalX + localDx * rayLen;
      const ey = 0.34 + ((i % 3) - 1) * 0.15;
      const ez = localDz * rayLen;
      const base = i * 6;
      lidarArr[base] = turretOriginLocalX;
      lidarArr[base + 1] = turretOriginLocalY;
      lidarArr[base + 2] = 0;
      lidarArr[base + 3] = ex;
      lidarArr[base + 4] = ey;
      lidarArr[base + 5] = ez;

      if (dots) {
        _pos.set(ex, ey, ez);
        _quat.copy(camera.quaternion);
        _scale.set(1, 1, 1);
        _mat.compose(_pos, _quat, _scale);
        dots.setMatrixAt(i, _mat);
      }
    }
    lidarPosAttr.needsUpdate = true;
    if (dots) dots.instanceMatrix.needsUpdate = true;

    const beamAlert = Boolean(pedActive || (state && state.gov.mode !== 'NORMAL'));
    if (lidarLineMatRef.current) {
      lidarLineMatRef.current.color.set(stale ? '#5B6B80' : beamAlert ? '#FF3B5C' : '#00E5FF');
      lidarLineMatRef.current.opacity = stale ? 0.14 : beamAlert ? 0.46 : 0.34;
    }
    if (lidarDotMatRef.current) {
      lidarDotMatRef.current.color.set(stale ? '#5B6B80' : beamAlert ? '#FF5973' : '#7CF8FC');
    }

    // Lease ring segments
    const ring = leaseRingRef.current;
    if (ring) {
      const leaseFrac =
        state && policy.lease_ms > 0
          ? Math.min(1, Math.max(0, state.robot.lease_left_ms / policy.lease_ms))
          : 0;
      const activeCount = Math.round(leaseFrac * LEASE_SEGMENTS);
      for (let i = 0; i < LEASE_SEGMENTS; i++) {
        _col.set(i < activeCount && !stale ? '#2DE2E6' : '#2C3847');
        ring.setColorAt(i, _col);
      }
      if (ring.instanceColor) ring.instanceColor.needsUpdate = true;
    }

    // Stopping-envelope floor ribbon (outer soft aura + central bright guidance beam)
    const envLen = state ? computeDisplayStoppingDistance(state.robot.speed_mps, policy) : policy.margin_m;
    const pedForwardDist = pedActive ? forwardCorridorDistance(robotPosM, pedPosM, corridorM) : Infinity;
    const pedInEnvelope = pedActive && pedForwardDist <= envLen;

    const envAttr = envelopeGeo.getAttribute('position') as THREE.BufferAttribute;
    const envArr = envAttr.array as Float32Array;
    const coreAttr = envelopeCoreGeo.getAttribute('position') as THREE.BufferAttribute;
    const coreArr = coreAttr.array as Float32Array;
    const ribbonHalfW = 0.38;
    const coreHalfW = 0.068;
    for (let i = 0; i <= ENVELOPE_SLICES; i++) {
      const dist = (i / ENVELOPE_SLICES) * envLen;
      const s = sampleStadium(robotPosM + dist, corridorM);
      const b = i * 6;
      envArr[b] = s.x - s.nx * ribbonHalfW;
      envArr[b + 1] = 0.011;
      envArr[b + 2] = s.z - s.nz * ribbonHalfW;
      envArr[b + 3] = s.x + s.nx * ribbonHalfW;
      envArr[b + 4] = 0.011;
      envArr[b + 5] = s.z + s.nz * ribbonHalfW;

      coreArr[b] = s.x - s.nx * coreHalfW;
      coreArr[b + 1] = 0.015;
      coreArr[b + 2] = s.z - s.nz * coreHalfW;
      coreArr[b + 3] = s.x + s.nx * coreHalfW;
      coreArr[b + 4] = 0.015;
      coreArr[b + 5] = s.z + s.nz * coreHalfW;
    }
    envAttr.needsUpdate = true;
    coreAttr.needsUpdate = true;

    const envHex = stale ? '#5B6B80' : pedInEnvelope ? '#FF3B5C' : getModeHexColor(state?.gov.mode);
    if (envelopeMatRef.current) {
      envelopeMatRef.current.color.set(envHex);
      envelopeMatRef.current.opacity = stale ? 0.12 : pedInEnvelope ? 0.44 : 0.24;
    }
    if (envelopeCoreMatRef.current) {
      envelopeCoreMatRef.current.color.set(envHex);
      envelopeCoreMatRef.current.opacity = stale ? 0.22 : pedInEnvelope ? 0.92 : 0.78;
    }

    // Rotate floor radar disc slowly & tint on breach
    if (radarDiscRef.current && !stale) {
      radarDiscRef.current.rotation.z = (radarDiscRef.current.rotation.z - dt * 1.1) % (Math.PI * 2);
    }
    if (radarMatRef.current) {
      radarMatRef.current.color.set(stale ? '#5B6B80' : pedInEnvelope ? '#FF3B5C' : '#00D9FF');
      radarMatRef.current.opacity = stale ? 0.18 : 0.78;
    }

    // Holographic AI ghost projected ahead by GHOST_PROJECTION_HORIZON_S
    const targetLeadM = Math.max(0, latestDecision?.req ?? 0) * GHOST_PROJECTION_HORIZON_S;
    if (ghostSnapRef.current > 0) {
      ghostSnapRef.current = Math.max(0, ghostSnapRef.current - dt * 4.5);
    }
    const snapScale = 1 - 0.55 * ghostSnapRef.current;
    smoothLeadRef.current += (targetLeadM * snapScale - smoothLeadRef.current) * Math.min(1, dt * 10);
    const gPose = sampleStadium(robotPosM + smoothLeadRef.current, corridorM);
    if (ghostRef.current) {
      ghostRef.current.visible = Boolean(state && latestDecision);
      ghostRef.current.position.set(gPose.x, 0, gPose.z);
      ghostRef.current.rotation.set(0, gPose.yaw, 0);
    }

    // Update Violet AI-Proposed Trajectory Strip along curved track to AI ghost
    const aiAttr = aiTrajGeo.getAttribute('position') as THREE.BufferAttribute;
    const aiArr = aiAttr.array as Float32Array;
    const aiSpan = Math.max(0.05, smoothLeadRef.current);
    const aiHalfW = 0.16;
    for (let i = 0; i <= ENVELOPE_SLICES; i++) {
      const dist = (i / ENVELOPE_SLICES) * aiSpan;
      const s = sampleStadium(robotPosM + dist, corridorM);
      const b = i * 6;
      aiArr[b] = s.x - s.nx * aiHalfW;
      aiArr[b + 1] = 0.015;
      aiArr[b + 2] = s.z - s.nz * aiHalfW;
      aiArr[b + 3] = s.x + s.nx * aiHalfW;
      aiArr[b + 4] = 0.015;
      aiArr[b + 5] = s.z + s.nz * aiHalfW;
    }
    aiAttr.needsUpdate = true;
    if (aiTrajMatRef.current) {
      aiTrajMatRef.current.opacity = stale || !latestDecision || smoothLeadRef.current < 0.05 ? 0 : 0.34;
    }

    // Articulated clinical pedestrian + AR holographic obstacle detection cage
    if (pedRef.current) {
      pedRef.current.visible = pedActive;
      if (pedActive && pPose) {
        pedRef.current.position.set(pPose.x, 0, pPose.z);
        pedRef.current.rotation.set(0, pPose.yaw, 0);
      }
    }
    const isAlertPed = pedInEnvelope || state?.gov.mode === 'PROTECTIVE_STOP';
    const isWarnPed = state?.gov.mode === 'CAUTION' || state?.gov.mode === 'RESTRICTED';
    const pedAccent = isAlertPed ? '#FF3B5C' : isWarnPed ? '#FFC24B' : '#00F5A0';
    if (pedHaloMatRef.current) {
      pedHaloMatRef.current.color.set(pedAccent);
    }
    if (pedBoxMatRef.current) {
      pedBoxMatRef.current.color.set(pedAccent);
      pedBoxMatRef.current.opacity = isAlertPed ? 0.94 : isWarnPed ? 0.78 : 0.65;
    }

    // Curved-corridor-aligned low 3/4 hero chase & unobstructed escalation camera presets
    const wrapS = (d: number) => ((d % corridorM) + corridorM) % corridorM;
    if (cameraPreset === 'chase') {
      const cPose = sampleStadium(wrapS(robotPosM - 1.88), corridorM);
      _camGoal.set(cPose.x + cPose.nx * 0.65, 1.06, cPose.z + cPose.nz * 0.65);
      _lookGoal.set(rPose.x + rPose.tx * 1.42, 0.34, rPose.z + rPose.tz * 1.42);
      if (!camInitRef.current) {
        camera.position.copy(_camGoal);
        _lookCurr.copy(_lookGoal);
        camInitRef.current = true;
      } else {
        camera.position.lerp(_camGoal, Math.min(1, dt * 5));
        _lookCurr.lerp(_lookGoal, Math.min(1, dt * 6));
      }
      camera.lookAt(_lookCurr);
    } else if (cameraPreset === 'top') {
      _camGoal.set(0, 12.2, 0.05);
      _lookGoal.set(0, 0, 0);
      camera.position.lerp(_camGoal, Math.min(1, dt * 5));
      _lookCurr.lerp(_lookGoal, Math.min(1, dt * 6));
      camera.lookAt(_lookCurr);
    } else if (cameraPreset === 'auto') {
      const escalated = state?.gov.mode !== undefined && state.gov.mode !== 'NORMAL';
      if (escalated && pedActive && pPose) {
        const mx = (rPose.x + pPose.x) * 0.5;
        const mz = (rPose.z + pPose.z) * 0.5;
        const span = Math.max(2.2, Math.hypot(pPose.x - rPose.x, pPose.z - rPose.z));
        const cPose = sampleStadium(wrapS(robotPosM - 2.25), corridorM);
        _camGoal.set(cPose.x + cPose.nx * 0.66, 1.98 + span * 0.22, cPose.z + cPose.nz * 0.66);
        _lookGoal.set(mx, 0.48, mz);
      } else {
        const cPose = sampleStadium(wrapS(robotPosM - 1.88), corridorM);
        _camGoal.set(cPose.x + cPose.nx * 0.65, 1.06, cPose.z + cPose.nz * 0.65);
        _lookGoal.set(rPose.x + rPose.tx * 1.42, 0.34, rPose.z + rPose.tz * 1.42);
      }
      if (!camInitRef.current) {
        camera.position.copy(_camGoal);
        _lookCurr.copy(_lookGoal);
        camInitRef.current = true;
      } else {
        camera.position.lerp(_camGoal, Math.min(1, dt * 4));
        _lookCurr.lerp(_lookGoal, Math.min(1, dt * 5));
      }
      camera.lookAt(_lookCurr);
    } else if (cameraPreset === 'orbit' && controlsRef.current) {
      camInitRef.current = true;
      controlsRef.current.update();
    }
  });

  const accentHex = stale
    ? '#5B6B80'
    : state?.gov.mode === 'PROTECTIVE_STOP'
      ? '#FF3B5C'
      : '#2DE2E6';

  return (
    <>
      <CorridorEnvironment corridorM={policy.corridor_m} quality={quality} />

      {/* Dual-layer stopping-envelope guidance laser path */}
      <mesh geometry={envelopeGeo}>
        <meshBasicMaterial
          ref={envelopeMatRef}
          color="#00F5A0"
          transparent
          opacity={0.24}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh geometry={envelopeCoreGeo}>
        <meshBasicMaterial
          ref={envelopeCoreMatRef}
          color="#34F5A1"
          transparent
          opacity={0.78}
          side={THREE.DoubleSide}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </mesh>

      {/* AI-proposed trajectory guide ribbon (violet) */}
      <mesh geometry={aiTrajGeo}>
        <meshBasicMaterial
          ref={aiTrajMatRef}
          color="#A78BFA"
          transparent
          opacity={0.32}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Sculpted Compound Autonomous Rover Vehicle + Live Steering & Suspension Dynamics */}
      <group ref={robotRef}>
        {/* Rotating floor concentric LiDAR detection zone radar */}
        <mesh ref={radarDiscRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
          <circleGeometry args={[1.28, 36]} />
          <meshBasicMaterial
            ref={radarMatRef}
            map={radarTex}
            color="#00D9FF"
            transparent
            opacity={0.78}
            depthWrite={false}
          />
        </mesh>

        {/* Ground contact shadow + additive neon underglow reflection pool */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.009, 0]}>
          <circleGeometry args={[0.48, 24]} />
          <meshBasicMaterial color="#020408" transparent opacity={0.7} depthWrite={false} />
        </mesh>
        {!stale && (
          <>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0.04, 0.011, 0]}>
              <planeGeometry args={[1.38, 1.05]} />
              <meshBasicMaterial
                map={softGlowTex}
                color={accentHex}
                transparent
                opacity={0.34}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </mesh>
            {/* Forward headlight beam wash spilled across wet track surface */}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[1.02, 0.013, 0]}>
              <planeGeometry args={[1.65, 0.72]} />
              <meshBasicMaterial
                map={softGlowTex}
                color="#7EF4FF"
                transparent
                opacity={0.24}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </mesh>
          </>
        )}

        {/* Exposed independent double-wishbone suspension arms & tie-rod struts */}
        {[-0.255, 0.255].map((ax, aIdx) =>
          [-1, 1].map((sideSign, sIdx) => (
            <group key={`${aIdx}-${sIdx}`}>
              <mesh position={[ax, 0.128, sideSign * 0.172]} castShadow>
                <boxGeometry args={[0.044, 0.018, 0.13]} />
                <meshStandardMaterial color="#1A2634" roughness={0.38} metalness={0.82} />
              </mesh>
              <mesh
                position={[ax, 0.178, sideSign * 0.165]}
                rotation={[sideSign * 0.48, 0, 0]}
              >
                <cylinderGeometry args={[0.012, 0.012, 0.11, 10]} />
                <meshStandardMaterial color={accentHex} roughness={0.28} metalness={0.72} />
              </mesh>
            </group>
          )),
        )}

        {/* Four exposed rugged treaded tires with 5-spoke titanium rims & glowing edge rings */}
        {[
          { pos: [-0.255, 0.126, -0.275] as [number, number, number], front: false, steerIdx: -1, sideSign: -1 },
          { pos: [0.255, 0.126, -0.275] as [number, number, number], front: true, steerIdx: 0, sideSign: -1 },
          { pos: [-0.255, 0.126, 0.275] as [number, number, number], front: false, steerIdx: -1, sideSign: 1 },
          { pos: [0.255, 0.126, 0.275] as [number, number, number], front: true, steerIdx: 1, sideSign: 1 },
        ].map(({ pos, front, steerIdx, sideSign }, idx) => (
          <group
            key={idx}
            position={pos}
            ref={(el) => {
              if (steerIdx >= 0) frontSteerRefs.current[steerIdx] = el;
            }}
          >
            <group
              ref={(el) => {
                wheelsRef.current[idx] = el;
              }}
            >
              <mesh geometry={wheelGeo} castShadow>
                <meshStandardMaterial
                  color="#0B0F17"
                  bumpMap={tireTex.bumpMap}
                  bumpScale={0.018}
                  roughnessMap={tireTex.roughnessMap}
                  roughness={0.88}
                  metalness={0.14}
                />
              </mesh>
              <mesh geometry={wheelHubGeo}>
                <meshStandardMaterial color="#182433" roughness={0.28} metalness={0.85} />
              </mesh>
              {/* Five rotating brushed-titanium spokes + hubcap */}
              {[0, 1, 2, 3, 4].map((sp) => {
                const ang = (sp * Math.PI * 2) / 5;
                return (
                  <mesh
                    key={sp}
                    position={[Math.cos(ang) * 0.042, Math.sin(ang) * 0.042, sideSign * 0.048]}
                    rotation={[0, 0, ang]}
                  >
                    <boxGeometry args={[0.068, 0.014, 0.009]} />
                    <meshStandardMaterial color="#7C94AD" roughness={0.22} metalness={0.88} />
                  </mesh>
                );
              })}
              <mesh position={[0, 0, sideSign * 0.049]} rotation={[Math.PI * 0.5, 0, 0]}>
                <cylinderGeometry args={[0.022, 0.022, 0.012, 12]} />
                <meshStandardMaterial color="#384C63" roughness={0.25} metalness={0.88} />
              </mesh>
              {/* Glowing cyan front / warm-amber rear thin rim halo ring */}
              <mesh position={[0, 0, sideSign * 0.049]} geometry={wheelRimGeo}>
                <meshBasicMaterial color={stale ? '#5B6B80' : front ? '#00E5FF' : '#FF922B'} />
              </mesh>
            </group>
          </group>
        ))}

        {/* Sprung Chassis Assembly (pitch, roll, heave suspension dynamics) */}
        <group ref={chassisRef}>
          {/* Matte dark carbon-fiber lower aero chassis, front splitter & rear diffuser */}
          <mesh geometry={roverLowerGeo} castShadow receiveShadow>
            <meshPhysicalMaterial
              color={stale ? '#1D2633' : '#0E1622'}
              roughness={0.42}
              metalness={0.42}
              clearcoat={0.38}
            />
          </mesh>

          {/* Lofted brushed-titanium sculpted upper aerospace hull */}
          <mesh geometry={roverBodyGeo} castShadow receiveShadow>
            <meshPhysicalMaterial
              map={roverShellTex.map}
              bumpMap={roverShellTex.bumpMap}
              bumpScale={0.004}
              roughnessMap={roverShellTex.roughnessMap}
              color={stale ? '#566478' : '#F2F7FF'}
              roughness={0.23}
              metalness={0.38}
              clearcoat={0.94}
              clearcoatRoughness={0.11}
            />
          </mesh>

          {/* Smoked dark polycarbonate compound wraparound canopy */}
          <mesh geometry={roverCanopyGeo} castShadow>
            <meshPhysicalMaterial
              color="#050C16"
              roughness={0.08}
              metalness={0.34}
              clearcoat={1.0}
              clearcoatRoughness={0.05}
            />
          </mesh>

          {/* Curved wraparound Cyan LED Nose Lightbar & Amber Side Shoulder Pipes & Rear Taillight Blade */}
          <mesh geometry={roverLightbarGeo}>
            <meshStandardMaterial
              color={accentHex}
              emissive={accentHex}
              emissiveIntensity={stale ? 0.05 : 1.75}
            />
          </mesh>
          <mesh geometry={roverLeftPipeGeo}>
            <meshStandardMaterial color="#FF8E2B" emissive="#FF8E2B" emissiveIntensity={stale ? 0.05 : 1.48} />
          </mesh>
          <mesh geometry={roverRightPipeGeo}>
            <meshStandardMaterial color="#FF8E2B" emissive="#FF8E2B" emissiveIntensity={stale ? 0.05 : 1.48} />
          </mesh>
          <mesh geometry={roverRearLightGeo}>
            <meshStandardMaterial
              color={stale ? '#5B6B80' : '#FF3B5C'}
              emissive={stale ? '#1E2734' : '#FF3B5C'}
              emissiveIntensity={stale ? 0.05 : 1.45}
            />
          </mesh>

          {/* Front TICKGUARD illuminated nameplate recessed neatly below nose lightbar */}
          <mesh position={[0.424, 0.195, 0]} rotation={[0, Math.PI * 0.5, -0.18]}>
            <planeGeometry args={[0.19, 0.072]} />
            <meshBasicMaterial map={robotDisplayTex} />
          </mesh>

          {/* Rooftop precision multi-ring LiDAR beacon tower */}
          <mesh position={[-0.01, 0.502, 0]} castShadow>
            <cylinderGeometry args={[0.098, 0.118, 0.04, 24]} />
            <meshStandardMaterial color="#364A5E" roughness={0.24} metalness={0.88} />
          </mesh>
          <mesh position={[-0.01, 0.552, 0]}>
            <cylinderGeometry args={[0.086, 0.09, 0.068, 24]} />
            <meshPhysicalMaterial
              color="#07101C"
              roughness={0.08}
              metalness={0.28}
              clearcoat={1.0}
              transparent
              opacity={0.85}
            />
          </mesh>
          <mesh position={[-0.01, 0.594, 0]}>
            <cylinderGeometry args={[0.082, 0.086, 0.018, 24]} />
            <meshStandardMaterial color="#1D2E40" roughness={0.28} metalness={0.78} />
          </mesh>
          {/* Glowing crimson/cyan optical beacon rings */}
          {[0.532, 0.566].map((ry, idx) => (
            <mesh key={idx} position={[-0.01, ry, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.091, 0.0065, 8, 24]} />
              <meshBasicMaterial color={stale ? '#5B6B80' : state?.ped.active === 1 || (state && state.gov.mode !== 'NORMAL') ? '#FF3B5C' : accentHex} />
            </mesh>
          ))}

          {/* Rotating internal laser mirror prism */}
          <group ref={lidarGroupRef} position={[-0.01, 0.552, 0]}>
            <mesh>
              <boxGeometry args={[0.135, 0.028, 0.024]} />
              <meshBasicMaterial color={stale ? '#5B6B80' : '#FF3B5C'} />
            </mesh>
          </group>
        </group>

        {/* Subtle ground aura down-light pool */}
        {!stale && <pointLight position={[0.25, 0.31, 0]} color={accentHex} intensity={0.62} distance={3.8} />}

        {/* Dual-fan corridor-bounded lidar rays + optical pinhole contact diffraction flares */}
        <lineSegments geometry={lidarGeo}>
          <lineBasicMaterial ref={lidarLineMatRef} color={stale ? '#5B6B80' : '#00E5FF'} transparent opacity={0.34} />
        </lineSegments>
        <instancedMesh ref={lidarDotsRef} args={[undefined, undefined, LIDAR_RAY_COUNT]}>
          <planeGeometry args={[0.072, 0.072]} />
          <meshBasicMaterial
            ref={lidarDotMatRef}
            map={laserFlareTex}
            color={stale ? '#5B6B80' : '#7CF8FC'}
            transparent
            blending={THREE.AdditiveBlending}
            depthWrite={false}
          />
        </instancedMesh>

        {/* Segmented temporal lease ring */}
        <instancedMesh ref={leaseRingRef} args={[undefined, undefined, LEASE_SEGMENTS]}>
          <boxGeometry args={[1, 0.018, 1]} />
          <meshBasicMaterial />
        </instancedMesh>
      </group>

      {/* Sculpted Translucent Hologram Violet AI Ghost (matching sculpted rover silhouette) */}
      <group ref={ghostRef} visible={false}>
        <mesh geometry={roverBodyGeo}>
          <meshBasicMaterial color="#A78BFA" transparent opacity={0.22} depthWrite={false} />
        </mesh>
        <mesh geometry={roverBodyGeo}>
          <meshBasicMaterial color="#C4B5FD" wireframe transparent opacity={0.42} />
        </mesh>
        <mesh geometry={roverCanopyGeo}>
          <meshBasicMaterial color="#A78BFA" wireframe transparent opacity={0.45} />
        </mesh>
        <mesh position={[-0.01, 0.552, 0]}>
          <cylinderGeometry args={[0.088, 0.095, 0.08, 14]} />
          <meshBasicMaterial color="#A78BFA" wireframe transparent opacity={0.72} />
        </mesh>
      </group>

      {/* Articulated Clinical Corridor Pedestrian (1.72 m proportional silhouette) */}
      <group ref={pedRef} visible={false}>
        {/* Floor contact shadow */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
          <circleGeometry args={[0.24, 16]} />
          <meshBasicMaterial color="#020408" transparent opacity={0.55} depthWrite={false} />
        </mesh>
        {/* Left & Right legs in dark clinical trousers + footwear */}
        {[-0.085, 0.085].map((lz, idx) => (
          <group key={idx} position={[0, 0, lz]}>
            <mesh position={[0.02, 0.04, 0]} castShadow>
              <boxGeometry args={[0.18, 0.08, 0.09]} />
              <meshStandardMaterial color="#0D131D" roughness={0.75} />
            </mesh>
            <mesh position={[0, 0.45, 0]} castShadow>
              <cylinderGeometry args={[0.058, 0.048, 0.78, 12]} />
              <meshStandardMaterial color="#1A2636" roughness={0.65} />
            </mesh>
          </group>
        ))}
        {/* Tailored upper torso & clinical coat */}
        <mesh position={[0, 1.1, 0]} castShadow>
          <cylinderGeometry args={[0.155, 0.135, 0.56, 14]} />
          <meshStandardMaterial color="#DCE6F2" roughness={0.55} metalness={0.08} />
        </mesh>
        {/* Shoulder yoke + left/right articulated arms */}
        <mesh position={[0, 1.32, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <capsuleGeometry args={[0.075, 0.28, 6, 10]} />
          <meshStandardMaterial color="#DCE6F2" roughness={0.55} />
        </mesh>
        {[-0.2, 0.2].map((az, idx) => (
          <mesh key={idx} position={[0, 1.07, az]} castShadow>
            <capsuleGeometry args={[0.045, 0.38, 6, 10]} />
            <meshStandardMaterial color="#CFDBE8" roughness={0.58} />
          </mesh>
        ))}
        {/* High-visibility clinical ID lanyard badge on chest */}
        <mesh position={[0.145, 1.18, 0]}>
          <boxGeometry args={[0.015, 0.08, 0.055]} />
          <meshStandardMaterial color="#2DE2E6" emissive="#2DE2E6" emissiveIntensity={0.4} />
        </mesh>
        {/* Neck & head */}
        <mesh position={[0, 1.43, 0]} castShadow>
          <cylinderGeometry args={[0.045, 0.05, 0.09, 10]} />
          <meshStandardMaterial color="#B9C7D8" roughness={0.5} />
        </mesh>
        <mesh position={[0, 1.56, 0]} castShadow>
          <sphereGeometry args={[0.105, 16, 16]} />
          <meshStandardMaterial color="#DCE6F2" roughness={0.42} />
        </mesh>
        {/* Floor proximity safety ripple ring + AR holographic detection cage */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.018, 0]}>
          <ringGeometry args={[0.28, 0.44, 28]} />
          <meshBasicMaterial ref={pedHaloMatRef} color="#00F5A0" transparent opacity={0.72} side={THREE.DoubleSide} />
        </mesh>
        <lineSegments geometry={pedBoxGeo} position={[0, 0.88, 0]}>
          <lineBasicMaterial ref={pedBoxMatRef} color="#00F5A0" transparent opacity={0.72} />
        </lineSegments>
      </group>

      {cameraPreset === 'orbit' && (
        <OrbitControls
          ref={controlsRef}
          enableDamping
          dampingFactor={0.08}
          autoRotate
          autoRotateSpeed={0.55}
          maxPolarAngle={Math.PI * 0.47}
          minDistance={2.2}
          maxDistance={18}
        />
      )}
    </>
  );
}

export function TwinScene(props: TwinSceneProps) {
  const { quality, onWebGlLost } = props;
  const unmountingRef = useRef(false);
  const cleanupContextLossRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    unmountingRef.current = false;
    return () => {
      // Detach listener and mark unmounting before R3F calls gl.forceContextLoss().
      unmountingRef.current = true;
      cleanupContextLossRef.current?.();
      cleanupContextLossRef.current = null;
    };
  }, []);

  return (
    <Canvas
      shadows={quality === 'high' ? 'soft' : false}
      dpr={quality === 'high' ? [1, 1.45] : [1, 1.25]}
      camera={{ position: [0, 5.2, 6.4], fov: 40, near: 0.1, far: 100 }}
      gl={{
        antialias: quality === 'perf',
        powerPreference: 'high-performance',
        toneMapping: THREE.ACESFilmicToneMapping,
        toneMappingExposure: 1.22,
      }}
      onCreated={({ gl }) => {
        cleanupContextLossRef.current?.();
        const canvasEl = gl.domElement;
        const handleContextLost = (e: Event) => {
          e.preventDefault();
          if (!unmountingRef.current && canvasEl.isConnected) {
            onWebGlLost?.();
          }
        };
        canvasEl.addEventListener('webglcontextlost', handleContextLost);
        cleanupContextLossRef.current = () => {
          canvasEl.removeEventListener('webglcontextlost', handleContextLost);
        };
      }}
    >
      <color attach="background" args={['#040A16']} />
      <fog attach="fog" args={['#040A16', 11, 27]} />

      {/* Studio Three-Point Key + Cool Atrium Fill + Warm Edge Accent */}
      <hemisphereLight args={['#E2F0FF', '#102036', 1.18]} />
      <directionalLight
        position={[5, 10, 6]}
        intensity={1.52}
        color="#EEF7FF"
        castShadow={quality === 'high'}
        shadow-mapSize={[1024, 1024]}
        shadow-camera-near={1}
        shadow-camera-far={28}
        shadow-camera-left={-9}
        shadow-camera-right={9}
        shadow-camera-top={9}
        shadow-camera-bottom={-9}
        shadow-bias={-0.0004}
      />
      <directionalLight position={[-4, 5, -5]} intensity={0.68} color="#9CD8FF" />
      <pointLight position={[0, 2.25, 0]} intensity={0.95} color="#00E5FF" distance={13} />
      <pointLight position={[-4, 2.4, -3]} intensity={0.52} color="#A78BFA" distance={12} />

      {/* Procedural offline IBL reflections (no CDN fetch!) */}
      <Environment resolution={128} frames={1}>
        <Lightformer
          form="rect"
          intensity={3.4}
          color="#E4F2FF"
          position={[0, 5, 0]}
          rotation={[Math.PI / 2, 0, 0]}
          scale={[16, 4.5, 1]}
        />
        <Lightformer
          form="rect"
          intensity={2.2}
          color="#2DE2E6"
          position={[6, 2, 4]}
          rotation={[0, -Math.PI / 3, 0]}
          scale={[8, 2.2, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.35}
          color="#FF922B"
          position={[-6, 1.8, -4]}
          rotation={[0, Math.PI / 3, 0]}
          scale={[8, 1.8, 1]}
        />
      </Environment>

      <TwinEntities {...props} />

      {quality === 'high' && (
        <>
          <Sparkles
            count={48}
            scale={[14, 3.2, 10]}
            position={[0, 1.4, 0]}
            size={1.15}
            speed={0.28}
            opacity={0.26}
            color="#9CE8FF"
          />
          <EffectComposer multisampling={0}>
            <Bloom mipmapBlur luminanceThreshold={0.78} intensity={0.48} radius={0.68} />
            <Vignette offset={0.28} darkness={0.42} />
            <SMAA />
          </EffectComposer>
        </>
      )}
    </Canvas>
  );
}
