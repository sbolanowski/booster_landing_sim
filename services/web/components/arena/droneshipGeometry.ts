import * as THREE from "three";

import { THEME_COLORS } from "@/lib/constants";

/** Canonical Episode ID for the 4th simulation: Atlantic Ocean ASDS-01 platform landing. */
export const ASDS_OCISLY_RUN_ID = "demo_f9_asds_ocean_70km";

/** Offshore East coordinate of Autonomous Ocean Platform ASDS-01 (120 km East in Atlantic Ocean). */
export const ASDS_OCISLY_X_M = 120_000;
export const ASDS_OCISLY_Y_M = 0;

export interface AsdsDeckMotionPose {
  heaveM: number;
  rollRad: number;
  pitchRad: number;
  simTimeS?: number;
}

export interface AsdsDroneshipAssembly {
  group: THREE.Group;
  /** Advance continuous Atlantic Ocean swells and synchronize 6-DoF barge heave/pitch/roll. */
  update: (dtS: number, deckPose?: AsdsDeckMotionPose) => void;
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

/**
 * Build a continuous world-space GLSL Atlantic Ocean material (zero tiling at any altitude!)
 * with native Three.js logarithmic depth buffer support, multi-angle non-periodic swells,
 * distance-attenuated ripples, and realistic deep-Atlantic Fresnel sky reflection.
 */
function createSeamlessAtlanticOceanMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: { uTime: { value: number }; uSunDir: { value: THREE.Vector3 } };
} {
  const uniforms = {
    uTime: { value: 0.0 },
    uSunDir: { value: new THREE.Vector3(0.42, 0.78, 0.46).normalize() },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vLocalXZ;
      varying vec3 vWorldPos;
      void main() {
        vLocalXZ = position.xz;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec2 vLocalXZ;
      varying vec3 vWorldPos;

      // Smooth 2D gradient/value noise for non-periodic organic Atlantic swells
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      // Continuous world-space ocean wave height (strictly irrational angles & frequencies -> ZERO tiling!)
      float oceanHeight(vec2 p, float t, float detailAtten) {
        float h = 0.0;
        // Large deep-Atlantic swells (wavelength ~60 m – 160 m)
        h += sin(dot(p, vec2(0.047, 0.029)) + t * 0.55) * 0.34;
        h += sin(dot(p, vec2(-0.031, 0.062)) + t * 0.72 + 1.3) * 0.24;
        h += sin(dot(p, vec2(0.079, -0.053)) + t * 0.88 + 2.7) * 0.14;
        // Organic non-repeating wind-driven chop (fBm)
        float n1 = vnoise(p * 0.018 + vec2(t * 0.06, -t * 0.04));
        float n2 = vnoise(p * 0.046 + vec2(-t * 0.11, t * 0.08));
        h += (n1 - 0.5) * 0.42 + (n2 - 0.5) * 0.22 * detailAtten;
        // Fine ripples visible only close to the sea surface (eliminates high-alt sparkle noise!)
        if (detailAtten > 0.08) {
          float n3 = vnoise(p * 0.135 + vec2(t * 0.22, t * 0.15));
          h += (n3 - 0.5) * 0.11 * detailAtten;
        }
        return h;
      }

      void main() {
        #include <logdepthbuf_fragment>

        float radialDist = length(vLocalXZ);
        // Wide smooth cosine feather blending seamlessly into dark Atlantic satellite backdrop
        float edgeAlpha = 1.0 - smoothstep(1400.0, 4600.0, radialDist);
        if (edgeAlpha <= 0.002) discard;

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec3 viewDir = toCam / max(1.0, camDist);

        // Smoothly attenuate high-frequency wave slope with distance so ocean stays silky from 650 m+
        float detailAtten = 1.0 - smoothstep(140.0, 1200.0, camDist);
        float slopeScale = mix(0.20, 0.48, detailAtten);
        float eps = mix(4.0, 0.85, detailAtten);

        float hC = oceanHeight(vLocalXZ, uTime, detailAtten);
        float hX = oceanHeight(vLocalXZ + vec2(eps, 0.0), uTime, detailAtten);
        float hZ = oceanHeight(vLocalXZ + vec2(0.0, eps), uTime, detailAtten);

        vec3 N = normalize(vec3(-(hX - hC) / eps * slopeScale * 8.0, 1.0, -(hZ - hC) / eps * slopeScale * 8.0));

        // Realistic Schlick Fresnel: deep Atlantic abyssal navy looking down, subtle sapphire sky sheen at grazing angles
        float ndv = clamp(dot(N, viewDir), 0.0, 1.0);
        float fresnel = pow(max(1.0 - ndv, 1e-4), 4.2);

        vec3 deepOcean = vec3(0.014, 0.036, 0.072);
        vec3 swellTint = vec3(0.028, 0.068, 0.128);
        vec3 skyReflect = vec3(0.075, 0.155, 0.295);

        float crestMask = smoothstep(-0.35, 0.45, hC);
        vec3 waterCol = mix(deepOcean, swellTint, crestMask * 0.65);
        waterCol = mix(waterCol, skyReflect, fresnel * 0.58);

        // Soft, realistic broad directional sunlight sheen (ZERO harsh metallic speckles!)
        vec3 halfVec = normalize(uSunDir + viewDir);
        float ndh = clamp(dot(N, halfVec), 0.0, 1.0);
        float broadSheen = pow(max(ndh, 1e-4), 24.0) * 0.14 * (0.4 + 0.6 * detailAtten);
        float crispGlint = pow(max(ndh, 1e-4), 96.0) * 0.16 * detailAtten;
        waterCol += vec3(0.62, 0.78, 0.96) * (broadSheen + crispGlint);

        gl_FragColor = vec4(waterCol, edgeAlpha * 0.96);
      }
    `,
    transparent: true,
    depthWrite: false,
  });

  return { material, uniforms };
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
  const oceanShader = createSeamlessAtlanticOceanMaterial();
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
      color: new THREE.Color(THEME_COLORS.neonBlueBright).multiplyScalar(1.85),
      toneMapped: false,
    })
  );

  // Floating 6-DoF Barge Hull Group (pitches, rolls & heaves synchronized with MuJoCo wave model)
  const bargeHullGroup = new THREE.Group();
  group.add(bargeHullGroup);

  // 1. Main Marine Steel Hull (top sits flush at deckTopY = 0.30 m)
  const bargeMesh = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(deckLen, hullHeight, deckWid)),
    [hullMat, hullMat, deckTopMat, hullMat, hullMat, hullMat]
  );
  bargeMesh.position.set(0, deckTopY - hullHeight * 0.5, 0);
  bargeMesh.renderOrder = 7;
  bargeHullGroup.add(bargeMesh);

  // Sapphire Blue marine waterline band (matching project palette)
  const waterlineMesh = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(deckLen + 0.35, 0.55, deckWid + 0.35)),
    sapphireTrimMat
  );
  waterlineMesh.position.set(0, waterY + 0.18, 0);
  waterlineMesh.renderOrder = 7;
  bargeHullGroup.add(waterlineMesh);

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
    bargeHullGroup.add(housing);

    const accent = new THREE.Mesh(thrusterAccentGeo, sapphireTrimMat);
    accent.position.set(tx, deckTopY + 1.85, tz);
    accent.renderOrder = 8;
    bargeHullGroup.add(accent);

    const pod = new THREE.Mesh(thrusterPodGeo, darkSteelMat);
    pod.position.set(tx, deckTopY - 0.65, tz + sz * 0.85);
    pod.renderOrder = 8;
    bargeHullGroup.add(pod);

    // Glowing Neon Blue aviation deck corner beacon
    const beacon = new THREE.Mesh(trackGeom(new THREE.SphereGeometry(0.42, 10, 10)), beaconMat);
    beacon.position.set(sx * (deckLen * 0.5 - 1.2), deckTopY + 0.6, sz * (deckWid * 0.5 - 1.2));
    beacon.renderOrder = 9;
    bargeHullGroup.add(beacon);
  }

  // 3. Bow & Stern Steel Blast Deflectors, Telemetry Shelters & Twin Satcom Radomes
  const blastWallGeo = trackGeom(new THREE.BoxGeometry(0.85, 4.0, 22.0));
  const shelterGeo = trackGeom(new THREE.BoxGeometry(3.6, 2.8, 9.0));
  const radomeGeo = trackGeom(new THREE.SphereGeometry(1.6, 16, 12));

  for (const endSign of [-1, 1] as const) {
    const wall = new THREE.Mesh(blastWallGeo, darkSteelMat);
    wall.position.set(endSign * (deckLen * 0.5 - 8.2), deckTopY + 2.0, 0);
    wall.renderOrder = 8;
    bargeHullGroup.add(wall);

    const shelter = new THREE.Mesh(shelterGeo, shelterMat);
    shelter.position.set(endSign * (deckLen * 0.5 - 4.0), deckTopY + 1.4, -5.2 * endSign);
    shelter.renderOrder = 8;
    bargeHullGroup.add(shelter);

    const radome = new THREE.Mesh(radomeGeo, shelterMat);
    radome.position.set(endSign * (deckLen * 0.5 - 3.8), deckTopY + 3.2, 6.0 * endSign);
    radome.renderOrder = 8;
    bargeHullGroup.add(radome);
  }

  // 4. Seamless World-Space GLSL Atlantic Ocean Surface Disk (zero tiling, log-depth native!)
  const oceanGeom = trackGeom(new THREE.CircleGeometry(4700, 96));
  oceanGeom.rotateX(-Math.PI / 2);
  const oceanMat = trackMat(oceanShader.material);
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
      opacity: 0.72,
      depthWrite: false,
    })
  );
  const foamMesh = new THREE.Mesh(foamGeom, foamMat);
  foamMesh.position.set(0, waterY + 0.04, 0);
  foamMesh.renderOrder = 6;
  group.add(foamMesh);

  return {
    group,
    update: (dtS: number, deckPose?: AsdsDeckMotionPose) => {
      if (deckPose?.simTimeS !== undefined) {
        oceanShader.uniforms.uTime.value = deckPose.simTimeS;
      } else {
        oceanShader.uniforms.uTime.value += dtS;
      }
      if (deckPose) {
        // Synchronize 6-DoF Atlantic heave, pitch & roll 1-to-1 with MuJoCo OceanDeckTelemetry
        bargeHullGroup.position.y = deckPose.heaveM;
        bargeHullGroup.rotation.x = deckPose.rollRad;
        bargeHullGroup.rotation.z = -deckPose.pitchRad;
      } else {
        // Gentle idle Atlantic swell bobbing when no deck pose is supplied
        const t = oceanShader.uniforms.uTime.value;
        bargeHullGroup.position.y = 0.28 * Math.sin(0.67 * t + 0.35);
        bargeHullGroup.rotation.x = 0.025 * Math.sin(0.79 * t + 0.9);
        bargeHullGroup.rotation.z = -0.018 * Math.sin(0.61 * t + 1.45);
      }
    },
    dispose: () => {
      deckTex.dispose();
      foamTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
