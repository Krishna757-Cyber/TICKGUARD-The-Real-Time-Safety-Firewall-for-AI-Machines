import * as THREE from 'three';

export interface HospitalFloorTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

/**
 * Generates offline procedural PBR textures for a glossy clinical epoxy-terrazzo hospital hallway.
 * No external URLs or image requests.
 */
export function createHospitalFloorTextures(repeatU: number): HospitalFloorTextureSet {
  const size = 512;

  // 1. Albedo / diffuse map (slate terrazzo + tile seams + corridor lane guide stripes)
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d');
  if (cctx) {
    cctx.fillStyle = '#0D192B';
    cctx.fillRect(0, 0, size, size);

    // Subtle specular central walkway sheen band + metallic grate side framing
    const walkGrad = cctx.createLinearGradient(0, size * 0.14, 0, size * 0.86);
    walkGrad.addColorStop(0, 'rgba(0, 217, 255, 0.05)');
    walkGrad.addColorStop(0.5, 'rgba(140, 205, 255, 0.11)');
    walkGrad.addColorStop(1, 'rgba(0, 217, 255, 0.05)');
    cctx.fillStyle = walkGrad;
    cctx.fillRect(0, 0, size, size);

    // Architectural grating ventilation slots along left/right outer floor bays
    cctx.fillStyle = 'rgba(3, 7, 14, 0.72)';
    for (let x = 10; x < size; x += 22) {
      cctx.fillRect(x, 18, 13, 36);
      cctx.fillRect(x, size - 54, 13, 36);
    }

    // Deterministic terrazzo mineral flecks
    let seed = 1337;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 1800; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.7 + rand() * 1.4;
      cctx.fillStyle =
        rand() > 0.6
          ? 'rgba(140, 185, 225, 0.08)'
          : rand() > 0.3
            ? 'rgba(45, 226, 230, 0.05)'
            : 'rgba(5, 10, 18, 0.25)';
      cctx.fillRect(x, y, r, r);
    }

    // Clinical tile grid seams (4x2 along corridor U/V)
    cctx.strokeStyle = 'rgba(4, 8, 14, 0.72)';
    cctx.lineWidth = 3;
    for (const gx of [0, 128, 256, 384]) {
      cctx.beginPath();
      cctx.moveTo(gx, 0);
      cctx.lineTo(gx, size);
      cctx.stroke();
    }
    for (const gy of [0, 256]) {
      cctx.beginPath();
      cctx.moveTo(0, gy);
      cctx.lineTo(size, gy);
      cctx.stroke();
    }

    // Subtle safety corridor lane stripes along outer edges (V near 0.08 & 0.92)
    cctx.fillStyle = 'rgba(0, 217, 255, 0.36)';
    cctx.fillRect(0, Math.round(size * 0.06), size, 6);
    cctx.fillRect(0, Math.round(size * 0.93), size, 6);

    // Soft dashed centerline navigation guide
    cctx.fillStyle = 'rgba(143, 164, 189, 0.16)';
    for (let x = 14; x < size; x += 64) {
      cctx.fillRect(x, size / 2 - 2, 32, 4);
    }
  }

  // 2. Roughness map (polished glossy tiles with matte seams and micro-wear variation)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d');
  if (rctx) {
    rctx.fillStyle = '#383838'; // ~0.22 low roughness glossy epoxy
    rctx.fillRect(0, 0, size, size);

    // Slightly worn center tire path
    const pathGrad = rctx.createLinearGradient(0, size * 0.2, 0, size * 0.8);
    pathGrad.addColorStop(0, 'rgba(95,95,95,0)');
    pathGrad.addColorStop(0.5, 'rgba(110,110,110,0.28)');
    pathGrad.addColorStop(1, 'rgba(95,95,95,0)');
    rctx.fillStyle = pathGrad;
    rctx.fillRect(0, 0, size, size);

    // Matte tile grout joints & grate recesses
    rctx.strokeStyle = '#C8C8C8';
    rctx.lineWidth = 4;
    for (const gx of [0, 128, 256, 384]) {
      rctx.beginPath();
      rctx.moveTo(gx, 0);
      rctx.lineTo(gx, size);
      rctx.stroke();
    }
    for (const gy of [0, 256]) {
      rctx.beginPath();
      rctx.moveTo(0, gy);
      rctx.lineTo(size, gy);
      rctx.stroke();
    }
    rctx.fillStyle = '#D8D8D8';
    for (let x = 10; x < size; x += 22) {
      rctx.fillRect(x, 18, 13, 36);
      rctx.fillRect(x, size - 54, 13, 36);
    }
  }

  // 3. Bump map (clean recessed tile seams)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');
  if (bctx) {
    bctx.fillStyle = '#E0E0E0';
    bctx.fillRect(0, 0, size, size);
    bctx.strokeStyle = '#303030';
    bctx.lineWidth = 4;
    for (const gx of [0, 128, 256, 384]) {
      bctx.beginPath();
      bctx.moveTo(gx, 0);
      bctx.lineTo(gx, size);
      bctx.stroke();
    }
    for (const gy of [0, 256]) {
      bctx.beginPath();
      bctx.moveTo(0, gy);
      bctx.lineTo(size, gy);
      bctx.stroke();
    }
  }

  const setup = (tex: THREE.CanvasTexture, isSRGB: boolean) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(repeatU, 1);
    tex.anisotropy = 8;
    if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: setup(new THREE.CanvasTexture(colorCanvas), true),
    roughnessMap: setup(new THREE.CanvasTexture(roughCanvas), false),
    bumpMap: setup(new THREE.CanvasTexture(bumpCanvas), false),
  };
}

export function createNurseSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#08101A';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle metallic bezel + illuminated cyan top strip
    ctx.fillStyle = '#2DE2E6';
    ctx.fillRect(0, 0, canvas.width, 8);
    ctx.strokeStyle = 'rgba(120, 200, 255, 0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

    // Minimal geometric medical cross emblem (non-trademark)
    ctx.fillStyle = '#2DE2E6';
    ctx.fillRect(36, 44, 12, 40);
    ctx.fillRect(22, 58, 40, 12);

    ctx.fillStyle = '#E6F1FF';
    ctx.font = '700 34px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('NURSE STATION', 82, 52);

    ctx.fillStyle = '#8FA4BD';
    ctx.font = '600 18px monospace';
    ctx.fillText('WARD B · AUTONOMOUS TRANSIT ZONE', 82, 92);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createNurseMonitorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#050B12';
    ctx.fillRect(0, 0, 256, 160);
    ctx.strokeStyle = '#1E3A50';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, 252, 156);

    ctx.fillStyle = '#0E2030';
    ctx.fillRect(8, 8, 240, 24);
    ctx.fillStyle = '#2DE2E6';
    ctx.font = '700 12px monospace';
    ctx.fillText('WARD MONITOR', 16, 24);

    // Clean abstract corridor ECG/waveform motif
    ctx.strokeStyle = '#34F5A1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 14; x < 240; x += 6) {
      const y = 78 + Math.sin(x * 0.14) * 14 + (x % 36 === 0 ? -16 : 0);
      if (x === 14) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(45, 226, 230, 0.25)';
    ctx.fillRect(14, 114, 102, 30);
    ctx.fillStyle = 'rgba(167, 139, 250, 0.25)';
    ctx.fillRect(128, 114, 112, 30);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createRobotDisplayTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#040B16';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#00D9FF';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 248, 120);

    const glow = ctx.createLinearGradient(0, 0, 256, 0);
    glow.addColorStop(0, 'rgba(0, 217, 255, 0.05)');
    glow.addColorStop(0.5, 'rgba(0, 217, 255, 0.22)');
    glow.addColorStop(1, 'rgba(0, 245, 160, 0.08)');
    ctx.fillStyle = glow;
    ctx.fillRect(8, 8, 240, 112);

    ctx.fillStyle = '#F4F8FF';
    ctx.font = '800 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TICKGUARD', 128, 48);

    ctx.fillStyle = '#00D9FF';
    ctx.font = '600 13px monospace';
    ctx.fillText('AUTONOMOUS COURIER · QNX LEASE', 128, 82);

    ctx.fillStyle = '#00F5A0';
    ctx.fillRect(24, 102, 208, 7);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createRadarDiscTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Soft sonar radial halo
    const grad = ctx.createRadialGradient(cx, cy, 24, cx, cy, size * 0.48);
    grad.addColorStop(0, 'rgba(0, 217, 255, 0.28)');
    grad.addColorStop(0.55, 'rgba(0, 140, 255, 0.14)');
    grad.addColorStop(0.92, 'rgba(0, 217, 255, 0.04)');
    grad.addColorStop(1, 'rgba(0, 217, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    // Concentric LiDAR detection rings
    for (const frac of [0.22, 0.34, 0.45]) {
      ctx.strokeStyle = frac > 0.4 ? 'rgba(0, 217, 255, 0.65)' : 'rgba(0, 217, 255, 0.35)';
      ctx.lineWidth = frac > 0.4 ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, size * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Azimuth radial degree ticks
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg * Math.PI) / 180;
      const rIn = deg % 45 === 0 ? size * 0.19 : size * 0.42;
      const rOut = size * 0.47;
      ctx.strokeStyle = deg % 45 === 0 ? 'rgba(0, 245, 160, 0.45)' : 'rgba(0, 217, 255, 0.35)';
      ctx.lineWidth = deg % 45 === 0 ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
      ctx.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
      ctx.stroke();
    }

    // Forward radar sweep wedge (+X is 0 deg in local plane before rotation)
    const sweepGrad = ctx.createRadialGradient(cx, cy, 10, cx, cy, size * 0.45);
    sweepGrad.addColorStop(0, 'rgba(0, 217, 255, 0.42)');
    sweepGrad.addColorStop(1, 'rgba(0, 217, 255, 0.04)');
    ctx.fillStyle = sweepGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, size * 0.45, -0.42, 0.42);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Knobby directional chevron tread bump & roughness maps for exposed rover wheels.
 */
export function createTireTreadTextures(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const w = 256;
  const h = 128;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;

  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  if (bCtx && rCtx) {
    // Deep recessed rubber grooves
    bCtx.fillStyle = '#242424';
    bCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = '#EAEAEA';
    rCtx.fillRect(0, 0, w, h);

    // Repeating raised angular tread lugs across tire circumference (u)
    const lugs = 16;
    const step = w / lugs;
    for (let i = 0; i < lugs; i++) {
      const x0 = i * step;
      // Left & right angled tread blocks with central drainage siping channel
      bCtx.fillStyle = '#E6E6E6';
      rCtx.fillStyle = '#BDBDBD';
      bCtx.beginPath();
      bCtx.moveTo(x0 + 2, 10);
      bCtx.lineTo(x0 + step * 0.62, 10);
      bCtx.lineTo(x0 + step * 0.85, h * 0.45);
      bCtx.lineTo(x0 + step * 0.25, h * 0.45);
      bCtx.closePath();
      bCtx.fill();

      rCtx.beginPath();
      rCtx.moveTo(x0 + 2, 10);
      rCtx.lineTo(x0 + step * 0.62, 10);
      rCtx.lineTo(x0 + step * 0.85, h * 0.45);
      rCtx.lineTo(x0 + step * 0.25, h * 0.45);
      rCtx.closePath();
      rCtx.fill();

      bCtx.beginPath();
      bCtx.moveTo(x0 + step * 0.25, h * 0.55);
      bCtx.lineTo(x0 + step * 0.85, h * 0.55);
      bCtx.lineTo(x0 + step * 0.62, h - 10);
      bCtx.lineTo(x0 + 2, h - 10);
      bCtx.closePath();
      bCtx.fill();

      rCtx.beginPath();
      rCtx.moveTo(x0 + step * 0.25, h * 0.55);
      rCtx.lineTo(x0 + step * 0.85, h * 0.55);
      rCtx.lineTo(x0 + step * 0.62, h - 10);
      rCtx.lineTo(x0 + 2, h - 10);
      rCtx.closePath();
      rCtx.fill();
    }
  }

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;
  bumpMap.anisotropy = 4;
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.needsUpdate = true;

  return { bumpMap, roughnessMap };
}

/**
 * Aerospace brushed-titanium shell finish with recessed panel seams for the lofted rover body.
 */
export function createRoverShellTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;

  const cCtx = colCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');

  if (cCtx && bCtx && rCtx) {
    // Base titanium gradient (subtle longitudinal value richness)
    const grad = cCtx.createLinearGradient(0, 0, size, 0);
    grad.addColorStop(0, '#9FB1C7');
    grad.addColorStop(0.45, '#CEDBE9');
    grad.addColorStop(0.85, '#DFEAFA');
    grad.addColorStop(1, '#AFC2D9');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#909090';
    bCtx.fillRect(0, 0, size, size);

    rCtx.fillStyle = '#383838';
    rCtx.fillRect(0, 0, size, size);

    // Fine directional brushed-metal streaks along U (front-to-back)
    for (let y = 0; y < size; y += 2) {
      const alpha = ((y * 17) % 19) * 0.0028;
      cCtx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(4)})`;
      cCtx.fillRect(0, y, size, 1);
      rCtx.fillStyle = y % 6 === 0 ? 'rgba(120,120,120,0.22)' : 'rgba(40,40,40,0.12)';
      rCtx.fillRect(0, y, size, 1);
    }

    // Crisp recessed industrial body panel shutlines (U = 0.24, 0.56, 0.78)
    for (const uFrac of [0.24, 0.56, 0.78]) {
      const x = Math.round(uFrac * size);
      cCtx.fillStyle = 'rgba(20, 34, 52, 0.42)';
      cCtx.fillRect(x, 0, 2, size);
      bCtx.fillStyle = '#242424';
      bCtx.fillRect(x, 0, 2, size);
      rCtx.fillStyle = '#B8B8B8';
      rCtx.fillRect(x, 0, 2, size);
    }

    // Longitudinal hood / shoulder seam accents
    for (const vFrac of [0.22, 0.78]) {
      const y = Math.round(vFrac * size);
      cCtx.fillStyle = 'rgba(22, 36, 54, 0.35)';
      cCtx.fillRect(0, y, size, 2);
      bCtx.fillStyle = '#303030';
      bCtx.fillRect(0, y, size, 2);
    }
  }

  const map = new THREE.CanvasTexture(colCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = 4;
  bumpMap.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.needsUpdate = true;

  return { map, bumpMap, roughnessMap };
}

/**
 * Architectural dark basalt/slate perforated deck slabs surrounding the main corridor.
 */
export function createExteriorDeckTextures(): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;

  const cCtx = colCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');

  if (cCtx && rCtx && bCtx) {
    cCtx.fillStyle = '#070F1B';
    cCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#6A6A6A';
    rCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#707070';
    bCtx.fillRect(0, 0, size, size);

    // Modular industrial slate tiles (2x2 per repeat)
    const half = size * 0.5;
    for (let gx = 0; gx < 2; gx++) {
      for (let gy = 0; gy < 2; gy++) {
        const x = gx * half;
        const y = gy * half;
        cCtx.fillStyle = (gx + gy) % 2 === 0 ? '#091322' : '#08101C';
        cCtx.fillRect(x + 4, y + 4, half - 8, half - 8);
        rCtx.fillStyle = (gx + gy) % 2 === 0 ? '#505050' : '#646464';
        rCtx.fillRect(x + 4, y + 4, half - 8, half - 8);
        bCtx.fillStyle = '#A8A8A8';
        bCtx.fillRect(x + 4, y + 4, half - 8, half - 8);

        // Recessed metallic ventilation slot accent along one edge
        cCtx.fillStyle = '#0D1C2E';
        bCtx.fillStyle = '#383838';
        for (let slot = 0; slot < 6; slot++) {
          cCtx.fillRect(x + 28 + slot * 34, y + half - 22, 22, 7);
          bCtx.fillRect(x + 28 + slot * 34, y + half - 22, 22, 7);
        }
      }
    }

    // Crisp recessed dark grout seams
    cCtx.fillStyle = '#03060C';
    bCtx.fillStyle = '#202020';
    cCtx.fillRect(0, 0, size, 4);
    cCtx.fillRect(0, half - 2, size, 4);
    cCtx.fillRect(0, 0, 4, size);
    cCtx.fillRect(half - 2, 0, 4, size);
    bCtx.fillRect(0, 0, size, 4);
    bCtx.fillRect(0, half - 2, size, 4);
    bCtx.fillRect(0, 0, 4, size);
    bCtx.fillRect(half - 2, 0, 4, size);
  }

  const repeat = 16;
  const map = new THREE.CanvasTexture(colCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeat, repeat);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeat, repeat);
  roughnessMap.needsUpdate = true;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(repeat, repeat);
  bumpMap.needsUpdate = true;

  return { map, roughnessMap, bumpMap };
}

/**
 * Crisp optical diffraction pinhole flare texture for LiDAR laser wall/obstacle strikes.
 */
export function createLaserFlareTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cx = size * 0.5;
    const cy = size * 0.5;
    const rad = ctx.createRadialGradient(cx, cy, 1, cx, cy, cx);
    rad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    rad.addColorStop(0.18, 'rgba(255, 255, 255, 0.92)');
    rad.addColorStop(0.45, 'rgba(255, 255, 255, 0.34)');
    rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, size, size);

    // Subtle horizontal lens flare glint
    const glint = ctx.createLinearGradient(8, cy, size - 8, cy);
    glint.addColorStop(0, 'rgba(255,255,255,0)');
    glint.addColorStop(0.5, 'rgba(255,255,255,0.85)');
    glint.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glint;
    ctx.fillRect(8, cy - 3, size - 16, 6);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft additive atmospheric ground halo / light pool falloff texture.
 */
export function createSoftGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const c = size * 0.5;
    const g = ctx.createRadialGradient(c, c, 0, c, c, c);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
    g.addColorStop(0.35, 'rgba(255, 255, 255, 0.36)');
    g.addColorStop(0.72, 'rgba(255, 255, 255, 0.08)');
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

