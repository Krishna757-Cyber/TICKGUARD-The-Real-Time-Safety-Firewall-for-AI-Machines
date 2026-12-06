import * as THREE from 'three';
import { getStadiumDims, sampleStadium } from './corridorMath.js';

/**
 * Signed distance from world point (x, z) to the stadium loop centerline.
 * Exact closed-form O(1) distance used to bound visual lidar scan rays to corridor walls.
 */
export function distToStadiumCenterline(x: number, z: number, corridorM: number): number {
  const { straightLen: S, radius: R } = getStadiumDims(corridorM);
  const halfS = S * 0.5;
  if (Math.abs(x) <= halfS) {
    return Math.abs(Math.abs(z) - R);
  }
  const cx = x >= 0 ? halfS : -halfS;
  return Math.abs(Math.hypot(x - cx, z) - R);
}

/**
 * Computes visual ray termination length from the robot turret inside the modeled 3D corridor,
 * stopping cleanly on corridor walls or on an active pedestrian silhouette while honoring target obstacle_m.
 */
export function raycastCorridorRay(
  originX: number,
  originZ: number,
  dirX: number,
  dirZ: number,
  maxRayM: number,
  corridorM: number,
  trackHalfW: number,
  pedActive: boolean,
  pedX: number,
  pedZ: number,
): number {
  const stepM = 0.14;
  const maxSteps = Math.ceil(maxRayM / stepM);
  let prevT = 0.18;

  for (let s = 1; s <= maxSteps; s++) {
    const t = Math.min(maxRayM, s * stepM);
    const wx = originX + dirX * t;
    const wz = originZ + dirZ * t;

    const hitWall = distToStadiumCenterline(wx, wz, corridorM) >= trackHalfW - 0.03;
    const hitPed = pedActive && Math.hypot(wx - pedX, wz - pedZ) <= 0.28;

    if (hitWall || hitPed) {
      // 3-step binary refinement for crisp ray contact against wall glass or pedestrian
      let lo = prevT;
      let hi = t;
      for (let k = 0; k < 3; k++) {
        const mid = (lo + hi) * 0.5;
        const mx = originX + dirX * mid;
        const mz = originZ + dirZ * mid;
        const mHit =
          distToStadiumCenterline(mx, mz, corridorM) >= trackHalfW - 0.03 ||
          (pedActive && Math.hypot(mx - pedX, mz - pedZ) <= 0.28);
        if (mHit) hi = mid;
        else lo = mid;
      }
      return lo;
    }
    prevT = t;
  }

  return maxRayM;
}

/**
 * Builds the stadium corridor floor BufferGeometry with smooth longitudinal/transverse UVs
 * so epoxy terrazzo tiles and lane guides wrap continuously around curves.
 */
export function createStadiumFloorGeometry(
  corridorM: number,
  trackWidthM: number,
  segs = 160,
  xyReflectorPlane = false,
): THREE.BufferGeometry {
  const hw = trackWidthM * 0.5;
  const positions = new Float32Array((segs + 1) * 2 * 3);
  const normals = new Float32Array((segs + 1) * 2 * 3);
  const uvs = new Float32Array((segs + 1) * 2 * 2);
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    const s = sampleStadium(u * corridorM, corridorM);
    const base = i * 6;
    positions[base] = s.x - s.nx * hw;
    positions[base + 1] = 0;
    positions[base + 2] = s.z - s.nz * hw;
    positions[base + 3] = s.x + s.nx * hw;
    positions[base + 4] = 0;
    positions[base + 5] = s.z + s.nz * hw;

    normals[base + 1] = 1;
    normals[base + 4] = 1;

    const uBase = i * 4;
    uvs[uBase] = u;
    uvs[uBase + 1] = 0;
    uvs[uBase + 2] = u;
    uvs[uBase + 3] = 1;

    if (i < segs) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  if (xyReflectorPlane) {
    // Orient local surface normal along +Z so MeshReflectorMaterial aligns cleanly when rotated -pi/2 on X.
    geo.rotateX(Math.PI * 0.5);
    geo.computeVertexNormals();
  }
  return geo;
}

/**
 * Builds a vertical architectural band extruded along the inner or outer perimeter of the stadium track.
 */
export function createStadiumWallStripGeometry(
  corridorM: number,
  offsetFromCenterM: number,
  yBottom: number,
  yTop: number,
  segs = 160,
): THREE.BufferGeometry {
  const positions = new Float32Array((segs + 1) * 2 * 3);
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const s = sampleStadium((i / segs) * corridorM, corridorM);
    const wx = s.x + s.nx * offsetFromCenterM;
    const wz = s.z + s.nz * offsetFromCenterM;
    const b = i * 6;
    positions[b] = wx;
    positions[b + 1] = yBottom;
    positions[b + 2] = wz;
    positions[b + 3] = wx;
    positions[b + 4] = yTop;
    positions[b + 5] = wz;
    if (i < segs) {
      const v = i * 2;
      indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/**
 * Builds a continuous extruded cylindrical rail following the corridor loop (handrails, bumper rails, trim).
 */
export function createStadiumTubeGeometry(
  corridorM: number,
  offsetFromCenterM: number,
  heightY: number,
  radius: number,
  tubularSegments = 160,
): THREE.TubeGeometry {
  const pts: THREE.Vector3[] = [];
  const count = 96;
  for (let i = 0; i < count; i++) {
    const s = sampleStadium((i / count) * corridorM, corridorM);
    pts.push(new THREE.Vector3(s.x + s.nx * offsetFromCenterM, heightY, s.z + s.nz * offsetFromCenterM));
  }
  const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.25);
  return new THREE.TubeGeometry(curve, tubularSegments, radius, 8, true);
}

/**
 * Chamfered beveled octagonal footprint for the AMR drive chassis & cargo shell.
 */
export function createChamferedHullGeometry(
  lengthX: number,
  widthZ: number,
  heightY: number,
  chamfer = 0.08,
  bevelSize = 0.025,
): THREE.ExtrudeGeometry {
  const hx = lengthX * 0.5;
  const hz = widthZ * 0.5;
  const c = Math.min(chamfer, hx * 0.45, hz * 0.45);

  const shape = new THREE.Shape();
  shape.moveTo(-hx + c, -hz);
  shape.lineTo(hx - c, -hz);
  shape.lineTo(hx, -hz + c);
  shape.lineTo(hx, hz - c);
  shape.lineTo(hx - c, hz);
  shape.lineTo(-hx + c, hz);
  shape.lineTo(-hx, hz - c);
  shape.lineTo(-hx, -hz + c);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, heightY - bevelSize * 2),
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 2,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bevelSize, 0);
  geo.computeVertexNormals();
  return geo;
}

interface RoverStation {
  x: number;
  yBot: number;
  yChine: number;
  yBelt: number;
  yRoof: number;
  wBot: number;
  wBelt: number;
  wRoof: number;
  camber: number;
}

function buildLoftedHull(stations: RoverStation[]): THREE.BufferGeometry {
  const halfPts = (st: RoverStation): Array<[number, number]> => {
    const midY = st.yChine + (st.yBelt - st.yChine) * 0.62;
    const shoulderY = st.yBelt + (st.yRoof - st.yBelt) * 0.46;
    const browY = st.yBelt + (st.yRoof - st.yBelt) * 0.88;
    const skirtW = st.wBot + (st.wBelt - st.wBot) * 0.56;
    return [
      [0, st.yBot],
      [st.wBot * 0.72, st.yBot],
      [st.wBot, st.yBot + 0.015],
      [skirtW, st.yChine],
      [st.wBelt * 0.96, midY],
      [st.wBelt, st.yBelt],
      [st.wBelt + (st.wRoof - st.wBelt) * 0.45, shoulderY],
      [st.wRoof, browY],
      [st.wRoof * 0.52, st.yRoof + st.camber * 0.7],
      [0, st.yRoof + st.camber],
    ];
  };

  const firstSt = stations[0];
  if (!firstSt) return new THREE.BufferGeometry();
  const firstHalf = halfPts(firstSt);
  const ringVerts = firstHalf.length * 2 - 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < stations.length; s++) {
    const st = stations[s];
    if (!st) continue;
    const u = s / (stations.length - 1);
    const r = halfPts(st);
    for (let j = 0; j < ringVerts; j++) {
      const idx = j < r.length ? j : 2 * (r.length - 1) - j;
      const sign = j < r.length ? 1 : -1;
      const pt = r[idx];
      if (!pt) continue;
      positions.push(st.x, pt[1], sign * pt[0]);
      uvs.push(u, j / (ringVerts - 1));
    }
  }

  for (let s = 0; s < stations.length - 1; s++) {
    const row0 = s * ringVerts;
    const row1 = (s + 1) * ringVerts;
    for (let j = 0; j < ringVerts - 1; j++) {
      const v0 = row0 + j;
      const v1 = row1 + j;
      const v2 = row1 + j + 1;
      const v3 = row0 + j + 1;
      indices.push(v0, v1, v2, v0, v2, v3);
    }
  }

  const rearSt = stations[0];
  if (rearSt) {
    const rearCenterIdx = positions.length / 3;
    positions.push(rearSt.x - 0.012, (rearSt.yBot + rearSt.yRoof) * 0.5, 0);
    uvs.push(0, 0.5);
    for (let j = 0; j < ringVerts - 1; j++) {
      indices.push(rearCenterIdx, j, j + 1);
    }
  }

  const frontSt = stations[stations.length - 1];
  if (frontSt) {
    const frontRow = (stations.length - 1) * ringVerts;
    const frontCenterIdx = positions.length / 3;
    positions.push(frontSt.x + 0.015, (frontSt.yBot + frontSt.yRoof) * 0.5, 0);
    uvs.push(1, 0.5);
    for (let j = 0; j < ringVerts - 1; j++) {
      indices.push(frontCenterIdx, frontRow + j + 1, frontRow + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Multi-station compound-curved autonomous rover titanium fuselage (+X forward, +Y up).
 */
export function createRoverBodyGeometry(): THREE.BufferGeometry {
  const stations: RoverStation[] = [
    { x: -0.40, yBot: 0.145, yChine: 0.195, yBelt: 0.258, yRoof: 0.305, wBot: 0.115, wBelt: 0.160, wRoof: 0.115, camber: 0.008 },
    { x: -0.35, yBot: 0.115, yChine: 0.185, yBelt: 0.274, yRoof: 0.382, wBot: 0.118, wBelt: 0.192, wRoof: 0.132, camber: 0.012 },
    { x: -0.26, yBot: 0.110, yChine: 0.195, yBelt: 0.285, yRoof: 0.456, wBot: 0.115, wBelt: 0.214, wRoof: 0.145, camber: 0.016 },
    { x: -0.15, yBot: 0.105, yChine: 0.180, yBelt: 0.284, yRoof: 0.484, wBot: 0.142, wBelt: 0.204, wRoof: 0.148, camber: 0.018 },
    { x: -0.02, yBot: 0.102, yChine: 0.168, yBelt: 0.280, yRoof: 0.488, wBot: 0.156, wBelt: 0.192, wRoof: 0.148, camber: 0.019 },
    { x: 0.11, yBot: 0.102, yChine: 0.172, yBelt: 0.278, yRoof: 0.458, wBot: 0.142, wBelt: 0.202, wRoof: 0.145, camber: 0.018 },
    { x: 0.24, yBot: 0.110, yChine: 0.198, yBelt: 0.280, yRoof: 0.360, wBot: 0.115, wBelt: 0.212, wRoof: 0.142, camber: 0.015 },
    { x: 0.34, yBot: 0.122, yChine: 0.190, yBelt: 0.268, yRoof: 0.305, wBot: 0.125, wBelt: 0.190, wRoof: 0.134, camber: 0.012 },
    { x: 0.41, yBot: 0.135, yChine: 0.178, yBelt: 0.245, yRoof: 0.268, wBot: 0.112, wBelt: 0.156, wRoof: 0.112, camber: 0.008 },
    { x: 0.44, yBot: 0.150, yChine: 0.176, yBelt: 0.215, yRoof: 0.226, wBot: 0.075, wBelt: 0.110, wRoof: 0.078, camber: 0.005 },
  ];
  return buildLoftedHull(stations);
}

/**
 * Dark carbon-fiber lower aero chassis tub, front splitter & rear diffuser tray.
 */
export function createRoverLowerSkirtGeometry(): THREE.BufferGeometry {
  const stations: RoverStation[] = [
    { x: -0.415, yBot: 0.118, yChine: 0.150, yBelt: 0.185, yRoof: 0.205, wBot: 0.108, wBelt: 0.148, wRoof: 0.138, camber: 0.004 },
    { x: -0.26, yBot: 0.088, yChine: 0.115, yBelt: 0.150, yRoof: 0.175, wBot: 0.104, wBelt: 0.114, wRoof: 0.112, camber: 0.004 },
    { x: 0.0, yBot: 0.084, yChine: 0.112, yBelt: 0.158, yRoof: 0.175, wBot: 0.152, wBelt: 0.168, wRoof: 0.160, camber: 0.004 },
    { x: 0.25, yBot: 0.088, yChine: 0.116, yBelt: 0.150, yRoof: 0.175, wBot: 0.104, wBelt: 0.114, wRoof: 0.112, camber: 0.004 },
    { x: 0.445, yBot: 0.122, yChine: 0.142, yBelt: 0.168, yRoof: 0.182, wBot: 0.088, wBelt: 0.118, wRoof: 0.098, camber: 0.004 },
  ];
  return buildLoftedHull(stations);
}

/**
 * Compound wraparound smoked-glass windshield & cockpit glasshouse.
 */
export function createRoverCanopyGeometry(): THREE.BufferGeometry {
  const stations: RoverStation[] = [
    { x: -0.26, yBot: 0.340, yChine: 0.365, yBelt: 0.405, yRoof: 0.460, wBot: 0.145, wBelt: 0.158, wRoof: 0.140, camber: 0.017 },
    { x: -0.14, yBot: 0.325, yChine: 0.365, yBelt: 0.415, yRoof: 0.489, wBot: 0.162, wBelt: 0.166, wRoof: 0.148, camber: 0.019 },
    { x: -0.01, yBot: 0.320, yChine: 0.362, yBelt: 0.418, yRoof: 0.493, wBot: 0.164, wBelt: 0.168, wRoof: 0.150, camber: 0.020 },
    { x: 0.12, yBot: 0.315, yChine: 0.352, yBelt: 0.402, yRoof: 0.462, wBot: 0.166, wBelt: 0.165, wRoof: 0.146, camber: 0.019 },
    { x: 0.24, yBot: 0.305, yChine: 0.325, yBelt: 0.346, yRoof: 0.366, wBot: 0.166, wBelt: 0.158, wRoof: 0.142, camber: 0.016 },
    { x: 0.33, yBot: 0.285, yChine: 0.296, yBelt: 0.304, yRoof: 0.312, wBot: 0.148, wBelt: 0.142, wRoof: 0.126, camber: 0.012 },
  ];
  return buildLoftedHull(stations);
}

/**
 * Curved wraparound front LED lightbar TubeGeometry matching the compound nose arc.
 */
export function createRoverLightbarGeometry(): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.24, 0.278, -0.212),
    new THREE.Vector3(0.35, 0.266, -0.184),
    new THREE.Vector3(0.415, 0.248, -0.120),
    new THREE.Vector3(0.445, 0.236, 0),
    new THREE.Vector3(0.415, 0.248, 0.120),
    new THREE.Vector3(0.35, 0.266, 0.184),
    new THREE.Vector3(0.24, 0.278, 0.212),
  ]);
  return new THREE.TubeGeometry(curve, 32, 0.010, 10, false);
}

/**
 * Swept shoulder contour optical pipe sweeping cleanly along left/right rover flanks.
 */
export function createRoverShoulderPipeGeometry(sideSign: 1 | -1): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.286, sideSign * 0.194),
    new THREE.Vector3(-0.20, 0.296, sideSign * 0.212),
    new THREE.Vector3(0.0, 0.290, sideSign * 0.195),
    new THREE.Vector3(0.20, 0.292, sideSign * 0.212),
  ]);
  return new THREE.TubeGeometry(curve, 24, 0.0085, 8, false);
}

/**
 * Curved rear taillight blade tucked smoothly into the rover's fastback decklip.
 */
export function createRoverRearLightGeometry(): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.382, 0.268, -0.148),
    new THREE.Vector3(-0.402, 0.264, -0.085),
    new THREE.Vector3(-0.408, 0.262, 0),
    new THREE.Vector3(-0.402, 0.264, 0.085),
    new THREE.Vector3(-0.382, 0.268, 0.148),
  ]);
  return new THREE.TubeGeometry(curve, 24, 0.0095, 8, false);
}
