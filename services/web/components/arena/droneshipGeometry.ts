import * as THREE from "three";

import { THEME_COLORS } from "@/lib/constants";

/** Canonical Episode ID for the 4th simulation: Atlantic Ocean ASDS-01 platform landing. */
export const ASDS_OCISLY_RUN_ID = "demo_f9_asds_ocean_70km";

/** Offshore East coordinate of Autonomous Ocean Platform ASDS-01 (120 km East in Atlantic Ocean). */
export const ASDS_OCISLY_X_M = 120_000;
export const ASDS_OCISLY_Y_M = 0;

export interface AsdsDroneshipAssembly {
  group: THREE.Group;
  /** Advance realistic rolling Atlantic Ocean wave normals each frame. */
  update: (dtS: number) => void;
  dispose: () => void;
}

/** Deterministic 2D value-noise helper for organic ocean waves & natural sea foam. */
function hash2(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileableValueNoise(u: number, v: number, period: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const ix0 = ((x0 % period) + period) % period;
  const iy0 = ((y0 % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const n00 = hash2(ix0, iy0);
  const n10 = hash2(ix1, iy0);
  const n01 = hash2(ix0, iy1);
  const n11 = hash2(ix1, iy1);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/** Multi-octave tileable fBm + directional swell heightfield for realistic Atlantic Ocean waves. */
function oceanWaveHeight(u: number, v: number): number {
  const tau = Math.PI * 2;
  // Directional Atlantic ocean swells + cross-chop harmonics (strictly periodic on [0, 1])
  const swell1 = Math.sin((u * 2 + v * 1) * tau) * 0.28;
  const swell2 = Math.sin((u * -1 + v * 3) * tau + 1.1) * 0.18;
  const swell3 = Math.sin((u * 4 + v * 3) * tau + 2.4) * 0.11;
  // Multi-octave organic tileable turbulence for natural wind chop & capillary ripples
  const fbm =
    tileableValueNoise(u, v, 6) * 0.34 +
    tileableValueNoise(u, v, 12) * 0.22 +
    tileableValueNoise(u, v, 24) * 0.14 +
    tileableValueNoise(u, v, 48) * 0.08;
  return swell1 + swell2 + swell3 + fbm;
}

/** Generate paired tileable Atlantic Ocean albedo & tangent-space normal maps. */
function createRealisticOceanTextures(): {
  colorTex: THREE.CanvasTexture;
  normalTex: THREE.CanvasTexture;
  alphaTex: THREE.CanvasTexture;
} {
  const size = 256;
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      heights[y * size + x] = oceanWaveHeight(u, v);
    }
  }

  // 1. Deep North Atlantic color texture (rich navy-indigo troughs, steel-blue wave crests)
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext("2d");
  if (cCtx) {
    const img = cCtx.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const h = Math.max(0, Math.min(1, (heights[i] + 0.55) / 1.55));
      const crest = Math.pow(h, 2.2);
      const r = Math.round(6 + h * 11 + crest * 18);
      const g = Math.round(18 + h * 26 + crest * 32);
      const b = Math.round(38 + h * 44 + crest * 46);
      img.data[i * 4] = Math.min(255, r);
      img.data[i * 4 + 1] = Math.min(255, g);
      img.data[i * 4 + 2] = Math.min(255, b);
      img.data[i * 4 + 3] = 255;
    }
    cCtx.putImageData(img, 0, 0);
  }
  const colorTex = new THREE.CanvasTexture(colorCanvas);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.wrapS = THREE.RepeatWrapping;
  colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.repeat.set(16, 16);
  colorTex.anisotropy = 8;

  // 2. Tangent-space RGB Normal Map computed via central differences on periodic wave heightfield
  const normCanvas = document.createElement("canvas");
  normCanvas.width = size;
  normCanvas.height = size;
  const nCtx = normCanvas.getContext("2d");
  if (nCtx) {
    const img = nCtx.createImageData(size, size);
    const strength = 5.4;
    for (let y = 0; y < size; y++) {
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1 + size) % size;
        const xp = (x + 1) % size;
        const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
        const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
        const invLen = 1 / Math.hypot(dx, dy, 1);
        const nx = -dx * invLen;
        const ny = -dy * invLen;
        const nz = invLen;
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        img.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        img.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        img.data[idx + 3] = 255;
      }
    }
    nCtx.putImageData(img, 0, 0);
  }
  const normalTex = new THREE.CanvasTexture(normCanvas);
  normalTex.wrapS = THREE.RepeatWrapping;
  normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.repeat.set(16, 16);
  normalTex.anisotropy = 8;

  // 3. Smooth cosine radial alpha mask so ocean blends invisibly into the global Earth sphere
  const alphaCanvas = document.createElement("canvas");
  alphaCanvas.width = 256;
  alphaCanvas.height = 256;
  const aCtx = alphaCanvas.getContext("2d");
  if (aCtx) {
    const img = aCtx.createImageData(256, 256);
    const half = 128;
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const r = Math.hypot((x + 0.5 - half) / half, (y + 0.5 - half) / half);
        let a = 1.0;
        if (r >= 0.98) a = 0.0;
        else if (r > 0.45) {
          const t = (r - 0.45) / (0.98 - 0.45);
          a = 0.5 * (1 + Math.cos(Math.PI * t));
        }
        const v = Math.round(a * 255);
        const idx = (y * 256 + x) * 4;
        img.data[idx] = v;
        img.data[idx + 1] = v;
        img.data[idx + 2] = v;
        img.data[idx + 3] = 255;
      }
    }
    aCtx.putImageData(img, 0, 0);
  }
  const alphaTex = new THREE.CanvasTexture(alphaCanvas);

  return { colorTex, normalTex, alphaTex };
}

/** Generate organic noise-modulated hull waterline surf & corner thruster wash (zero hard rings). */
function createOrganicHullFoamTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 384;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const img = ctx.createImageData(w, h);
    // Plane covers 160m (X) x 120m (Z); barge hull is 91m x 52m centered at (0,0)
    const halfPlaneX = 80.0;
    const halfPlaneZ = 60.0;
    const halfHullX = 45.5;
    const halfHullZ = 26.0;

    const thrusters: ReadonlyArray<readonly [number, number]> = [
      [-42.0, -27.5],
      [-42.0, 27.5],
      [42.0, -27.5],
      [42.0, 27.5],
    ];

    for (let py = 0; py < h; py++) {
      const wz = ((py + 0.5) / h - 0.5) * 2 * halfPlaneZ;
      const v = py / h;
      for (let px = 0; px < w; px++) {
        const wx = ((px + 0.5) / w - 0.5) * 2 * halfPlaneX;
        const u = px / w;

        // Signed distance to barge hull rectangle
        const dx = Math.abs(wx) - halfHullX;
        const dz = Math.abs(wz) - halfHullZ;
        const outDist = Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
        const inside = dx < 0 && dz < 0;

        let alpha = 0.0;
        if (!inside) {
          const n1 = tileableValueNoise(u, v, 14);
          const n2 = tileableValueNoise(u + 0.31, v + 0.17, 32);
          const n3 = tileableValueNoise(u * 1.4, v * 1.4, 56);
          const organic = n1 * 0.5 + n2 * 0.32 + n3 * 0.18;

          // Subtle irregular breaking sea-foam clinging within ~5 m of the hull waterline
          const hullSurf = Math.exp(-outDist * 0.32) * Math.max(0, organic - 0.34) * 1.45;

          // Soft turbulent aerated water plumes immediately around the 4 azimuth thrusters
          let wash = 0.0;
          for (const [tx, tz] of thrusters) {
            const td = Math.hypot(wx - tx, wz - tz);
            if (td < 16.0) {
              wash = Math.max(wash, Math.exp(-td * 0.17) * (0.28 + 0.55 * organic));
            }
          }
          alpha = Math.min(0.72, hullSurf + wash * 0.62);
        }

        const idx = (py * w + px) * 4;
        img.data[idx] = 175;
        img.data[idx + 1] = 212;
        img.data[idx + 2] = 242;
        img.data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Render an original Neon Blue / Sapphire Blue Autonomous Ocean Recovery Platform deck texture
 * matching the visual language of our LZ-1 pad (zero SpaceX copycat yellow or slogans).
 */
function createRecoveryDeckTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 640;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // Dark marine titanium-slate deck base matching our cockpit & LZ-1 apron
    ctx.fillStyle = "#0e1626";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle non-skid welded deck plate grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    ctx.lineWidth = 1.5;
    for (let x = 0; x <= canvas.width; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    // Sapphire Blue perimeter boundary + subtle crisp white aviation deck markings
    ctx.strokeStyle = THEME_COLORS.sapphireBlue;
    ctx.lineWidth = 10;
    ctx.strokeRect(22, 22, canvas.width - 44, canvas.height - 44);

    ctx.save();
    ctx.setLineDash([18, 14]);
    ctx.strokeStyle = "rgba(77, 115, 255, 0.45)";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(42, 42, canvas.width - 84, canvas.height - 84);
    ctx.restore();

    const cx = 512;
    const cy = 320;

    // Light aerospace concrete/composite circular landing pad disk (exact LZ-1 palette!)
    ctx.beginPath();
    ctx.arc(cx, cy, 222, 0, Math.PI * 2);
    ctx.fillStyle = "#dce3ec";
    ctx.fill();

    // Subtle thermal scorch tint at exact bullseye center
    const scorch = ctx.createRadialGradient(cx, cy, 8, cx, cy, 120);
    scorch.addColorStop(0, "rgba(15, 23, 42, 0.18)");
    scorch.addColorStop(1, "rgba(15, 23, 42, 0.0)");
    ctx.fillStyle = scorch;
    ctx.beginPath();
    ctx.arc(cx, cy, 120, 0, Math.PI * 2);
    ctx.fill();

    // Signature Sapphire Blue outer target ring & Neon Blue inner precision ring (matching LZ-1!)
    ctx.strokeStyle = THEME_COLORS.sapphireBlue;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, 198, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = THEME_COLORS.neonBlue;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(cx, cy, 94, 0, Math.PI * 2);
    ctx.stroke();

    // Crisp cardinal alignment ticks on the outer Sapphire ring
    ctx.strokeStyle = THEME_COLORS.sapphireBlue;
    ctx.lineWidth = 6;
    for (let a = 0; a < 4; a++) {
      const ang = (a * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * 168, cy + Math.sin(ang) * 168);
      ctx.lineTo(cx + Math.cos(ang) * 198, cy + Math.sin(ang) * 198);
      ctx.stroke();
    }

    // Center geometric Sapphire + Neon Blue X crosshair matching LZ-1
    const xSpan = 36;
    ctx.lineCap = "round";
    ctx.lineWidth = 10;
    ctx.strokeStyle = THEME_COLORS.sapphireBlue;
    ctx.beginPath();
    ctx.moveTo(cx - xSpan, cy - xSpan);
    ctx.lineTo(cx + xSpan, cy + xSpan);
    ctx.stroke();

    ctx.strokeStyle = THEME_COLORS.neonBlue;
    ctx.beginPath();
    ctx.moveTo(cx - xSpan, cy + xSpan);
    ctx.lineTo(cx + xSpan, cy - xSpan);
    ctx.stroke();

    // Clean original platform markings in Sapphire / Ice-White
    ctx.fillStyle = "rgba(226, 232, 240, 0.82)";
    ctx.font = "bold 20px monospace";
    ctx.textAlign = "center";
    ctx.fillText("ASDS-01 • ATLANTIC RECOVERY PLATFORM", cx, 78);

    ctx.fillStyle = "rgba(96, 165, 250, 0.85)";
    ctx.font = "bold 18px monospace";
    ctx.fillText("AUTONOMOUS SEA PAD • 28.49°N 79.32°W", cx, canvas.height - 58);

    // 4 Matching Optical ArUco-style Fiducial Markers at Deck Corners
    const corners: ReadonlyArray<readonly [number, number, number]> = [
      [126, 126, 0],
      [canvas.width - 126, 126, 1],
      [126, canvas.height - 126, 2],
      [canvas.width - 126, canvas.height - 126, 3],
    ];
    for (const [fx, fy, id] of corners) {
      const mSize = 56;
      const mx = fx - mSize / 2;
      const my = fy - mSize / 2;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(mx - 5, my - 5, mSize + 10, mSize + 10);
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(mx, my, mSize, mSize);

      const cell = mSize / 6;
      ctx.fillStyle = "#f8fafc";
      for (let r = 1; r <= 4; r++) {
        for (let c = 1; c <= 4; c++) {
          if ((r * 3 + c * 5 + id * 7) % 2 === 0) {
            ctx.fillRect(mx + c * cell, my + r * cell, cell, cell);
          }
        }
      }
      ctx.strokeStyle = THEME_COLORS.neonBlue;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(mx - 5, my - 5, mSize + 10, mSize + 10);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Build our original Neon/Sapphire Blue Autonomous Ocean Recovery Platform (ASDS-01: 91 m × 52 m)
 * floating on a realistic animated multi-octave normal-mapped Atlantic Ocean surface with
 * organic waterline sea foam and corner thruster wash.
 *
 * Local Y=0.30 is the exact steel landing deck top surface (matching MuJoCo pad top).
 */
export function buildAsdsDroneship(): AsdsDroneshipAssembly {
  const group = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const deckLen = 91.0; // X axis (East-West)
  const deckWid = 52.0; // Z axis (North-South)
  const hullHeight = 2.6;
  const deckTopY = 0.30;
  const waterY = -1.75;

  const deckTex = createRecoveryDeckTexture();
  const oceanTextures = createRealisticOceanTextures();
  const foamTex = createOrganicHullFoamTexture();

  const hullMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#162033",
      roughness: 0.65,
      metalness: 0.42,
    })
  );
  const deckTopMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: deckTex,
      roughness: 0.66,
      metalness: 0.16,
    })
  );
  const sapphireTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: THEME_COLORS.sapphireBlue,
      roughness: 0.45,
      metalness: 0.35,
    })
  );
  const thrusterHousingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#1e293b",
      roughness: 0.46,
      metalness: 0.58,
    })
  );
  const shelterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#cbd5e1",
      roughness: 0.42,
      metalness: 0.22,
    })
  );
  const darkSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#0b1220",
      roughness: 0.55,
      metalness: 0.55,
    })
  );
  const beaconMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: THEME_COLORS.neonBlueBright,
    })
  );

  // 1. Main Marine Steel Hull (top sits flush at deckTopY = 0.30 m)
  const bargeMesh = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(deckLen, hullHeight, deckWid)),
    [hullMat, hullMat, deckTopMat, hullMat, hullMat, hullMat]
  );
  bargeMesh.position.set(0, deckTopY - hullHeight * 0.5, 0);
  bargeMesh.renderOrder = 7;
  group.add(bargeMesh);

  // Sapphire Blue marine waterline band (matching project palette)
  const waterlineMesh = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(deckLen + 0.35, 0.55, deckWid + 0.35)),
    sapphireTrimMat
  );
  waterlineMesh.position.set(0, waterY + 0.18, 0);
  waterlineMesh.renderOrder = 7;
  group.add(waterlineMesh);

  // 2. Four Matte-Carbon & Sapphire Corner Station-Keeping Azimuth Thrusters
  const thrusterGeo = trackGeom(new THREE.BoxGeometry(4.0, 2.0, 2.8));
  const thrusterAccentGeo = trackGeom(new THREE.BoxGeometry(4.1, 0.32, 2.9));
  const thrusterPodGeo = trackGeom(new THREE.CylinderGeometry(0.95, 0.95, 3.3, 14));
  const cornerSigns: ReadonlyArray<readonly [number, number]> = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  for (const [sx, sz] of cornerSigns) {
    const tx = sx * (deckLen * 0.5 - 3.6);
    const tz = sz * (deckWid * 0.5 + 1.0);
    const housing = new THREE.Mesh(thrusterGeo, thrusterHousingMat);
    housing.position.set(tx, deckTopY + 1.0, tz);
    housing.renderOrder = 8;
    group.add(housing);

    const accent = new THREE.Mesh(thrusterAccentGeo, sapphireTrimMat);
    accent.position.set(tx, deckTopY + 1.85, tz);
    accent.renderOrder = 8;
    group.add(accent);

    const pod = new THREE.Mesh(thrusterPodGeo, darkSteelMat);
    pod.position.set(tx, deckTopY - 0.65, tz + sz * 0.85);
    pod.renderOrder = 8;
    group.add(pod);

    // Glowing Neon Blue aviation deck corner beacon
    const beacon = new THREE.Mesh(trackGeom(new THREE.SphereGeometry(0.42, 10, 10)), beaconMat);
    beacon.position.set(sx * (deckLen * 0.5 - 1.2), deckTopY + 0.6, sz * (deckWid * 0.5 - 1.2));
    beacon.renderOrder = 9;
    group.add(beacon);
  }

  // 3. Bow & Stern Steel Blast Deflectors, Telemetry Shelters & Twin Satcom Radomes
  const blastWallGeo = trackGeom(new THREE.BoxGeometry(0.85, 4.0, 22.0));
  const shelterGeo = trackGeom(new THREE.BoxGeometry(3.6, 2.8, 9.0));
  const radomeGeo = trackGeom(new THREE.SphereGeometry(1.6, 16, 12));

  for (const endSign of [-1, 1] as const) {
    const wall = new THREE.Mesh(blastWallGeo, darkSteelMat);
    wall.position.set(endSign * (deckLen * 0.5 - 8.2), deckTopY + 2.0, 0);
    wall.renderOrder = 8;
    group.add(wall);

    const shelter = new THREE.Mesh(shelterGeo, shelterMat);
    shelter.position.set(endSign * (deckLen * 0.5 - 4.0), deckTopY + 1.4, -5.2 * endSign);
    shelter.renderOrder = 8;
    group.add(shelter);

    const radome = new THREE.Mesh(radomeGeo, shelterMat);
    radome.position.set(endSign * (deckLen * 0.5 - 3.8), deckTopY + 3.2, 6.0 * endSign);
    radome.renderOrder = 8;
    group.add(radome);
  }

  // 4. Realistic Normal-Mapped Atlantic Ocean Surface Disk (native logarithmic depth + sunlit waves)
  const oceanGeom = trackGeom(new THREE.CircleGeometry(1800, 96));
  oceanGeom.rotateX(-Math.PI / 2);
  const oceanMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: oceanTextures.colorTex,
      normalMap: oceanTextures.normalTex,
      normalScale: new THREE.Vector2(1.25, 1.25),
      alphaMap: oceanTextures.alphaTex,
      roughness: 0.24,
      metalness: 0.20,
      transparent: true,
      depthWrite: false,
    })
  );
  const oceanMesh = new THREE.Mesh(oceanGeom, oceanMat);
  oceanMesh.position.set(0, waterY, 0);
  oceanMesh.renderOrder = 5;
  group.add(oceanMesh);

  // 5. Organic Hull Waterline Surf & Corner Azimuth Thruster Wash (subtle, natural, zero rings)
  const foamGeom = trackGeom(new THREE.PlaneGeometry(160, 120));
  foamGeom.rotateX(-Math.PI / 2);
  const foamMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: foamTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  const foamMesh = new THREE.Mesh(foamGeom, foamMat);
  foamMesh.position.set(0, waterY + 0.04, 0);
  foamMesh.renderOrder = 6;
  group.add(foamMesh);

  return {
    group,
    update: (dtS: number) => {
      // Gentle multi-axis Atlantic wave drift across normal & albedo maps
      oceanTextures.normalTex.offset.x = (oceanTextures.normalTex.offset.x + dtS * 0.014) % 1;
      oceanTextures.normalTex.offset.y = (oceanTextures.normalTex.offset.y + dtS * 0.008) % 1;
      oceanTextures.colorTex.offset.x = (oceanTextures.colorTex.offset.x + dtS * 0.009) % 1;
      oceanTextures.colorTex.offset.y = (oceanTextures.colorTex.offset.y + dtS * 0.005) % 1;
    },
    dispose: () => {
      deckTex.dispose();
      oceanTextures.colorTex.dispose();
      oceanTextures.normalTex.dispose();
      oceanTextures.alphaTex.dispose();
      foamTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
