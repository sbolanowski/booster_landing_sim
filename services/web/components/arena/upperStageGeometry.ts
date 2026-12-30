import * as THREE from "three";

import type { FalconPbrTextureBundle } from "@/components/arena/falconPbrMaterials";
import {
  createJellyfishPlumeGeometry,
  createMvacHeatGradientTexture,
} from "@/components/arena/plumeShaders";
import { THEME_COLORS } from "@/lib/constants";

export interface UpperStageAssembly {
  group: THREE.Group;
  /**
   * Update Merlin Vacuum radiative bell glow, vacuum expansion plume, split payload
   * fairing separation (`0 -> 1`), satellite forward deployment (`0 -> 1`), and twin
   * folding 3x5 cyan solar-array wing deployment (`0 -> 1`).
   */
  update: (params: {
    mvacThrottle: number;
    fairingSepProgress: number;
    satDeployProgress: number;
    solarDeployProgress: number;
    timeS: number;
  }) => void;
  /** Write the live world-space center of the satellite into `target` for orbital tracking. */
  getSatelliteWorldPosition: (target: THREE.Vector3) => THREE.Vector3;
  dispose: () => void;
}

function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

/**
 * Generate a crisp 512x1024 procedural texture for the satellite's twin solar array wings:
 * clean rounded white bezel frame enclosing a 3x5 grid of luminous electric-cyan/cerulean
 * photovoltaic cells separated by dark structural seams.
 */
function createSolarWingTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // Crisp matte-satin white outer bezel frame
    ctx.fillStyle = "#eef2f7";
    ctx.fillRect(0, 0, w, h);

    // Subtle inset bevel shadow around frame perimeter
    const pad = 26;
    ctx.fillStyle = "#0b1322";
    ctx.fillRect(pad - 6, pad - 6, w - (pad - 6) * 2, h - (pad - 6) * 2);

    // 3 columns x 5 rows of vivid turquoise/cyan photovoltaic cells
    const cols = 3;
    const rows = 5;
    const gap = 14;
    const innerW = w - pad * 2;
    const innerH = h - pad * 2;
    const cellW = (innerW - gap * (cols - 1)) / cols;
    const cellH = (innerH - gap * (rows - 1)) / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = pad + c * (cellW + gap);
        const cy = pad + r * (cellH + gap);

        const grad = ctx.createLinearGradient(cx, cy, cx + cellW, cy + cellH);
        grad.addColorStop(0.0, "#0284c7");
        grad.addColorStop(0.45, "#06b6d4");
        grad.addColorStop(1.0, "#22d3ee");
        ctx.fillStyle = grad;
        ctx.fillRect(cx, cy, cellW, cellH);

        // Crisp specular corner sheen & micro photovoltaic grid busbars
        ctx.strokeStyle = "rgba(224, 242, 254, 0.26)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx + cellW * 0.5, cy + 3);
        ctx.lineTo(cx + cellW * 0.5, cy + cellH - 3);
        ctx.moveTo(cx + 3, cy + cellH * 0.5);
        ctx.lineTo(cx + cellW - 3, cy + cellH * 0.5);
        ctx.stroke();

        ctx.strokeStyle = "rgba(8, 22, 42, 0.55)";
        ctx.lineWidth = 2;
        ctx.strokeRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Custom translucent Fresnel Merlin Vacuum (MVac) expansion plume shader (log-depth native). */
function createMvacPlumeMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: { uThrottle: { value: number }; uTime: { value: number } };
} {
  const uniforms = {
    uThrottle: { value: 0.0 },
    uTime: { value: 0.0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalMatrix * normal;
        float nLen = length(n);
        vNormalView = nLen > 1e-5 ? (n / nLen) : vec3(0.0, 0.0, 1.0);
        vec3 vd = -mvPos.xyz;
        float vLen = length(vd);
        vViewDir = vLen > 1e-5 ? (vd / vLen) : vec3(0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uThrottle;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <logdepthbuf_fragment>
        if (uThrottle <= 0.01) discard;
        // vUv.y = 1.0 at MVac nozzle exit, 0.0 far downstream in vacuum expansion
        float nearNozzle = clamp(vUv.y, 0.0, 1.0);
        float dist = 1.0 - nearNozzle;
        float nLen = length(vNormalView);
        float vLen = length(vViewDir);
        vec3 nSafe = nLen > 1e-5 ? (vNormalView / nLen) : vec3(0.0, 0.0, 1.0);
        vec3 vSafe = vLen > 1e-5 ? (vViewDir / vLen) : vec3(0.0, 0.0, 1.0);
        float ndv = clamp(abs(dot(nSafe, vSafe)), 0.0, 1.0);
        float rimGlow = pow(max(1.0 - ndv, 1e-4), 1.1) * pow(max(ndv, 1e-4), 0.45) * 2.1;
        float body = pow(max(ndv, 1e-4), 0.72) * 0.65;
        float axial = pow(max(nearNozzle, 1e-4), 1.2) * smoothstep(0.0, 0.06, dist);
        float ripples = 0.86 + 0.14 * sin(dist * 24.0 - uTime * 22.0) * cos(vUv.x * 15.7 + uTime * 8.0);
        vec3 throatCol = vec3(2.1, 1.35, 0.55); // HDR incandescent MVac exit glow
        vec3 midCyan = vec3(0.55, 0.85, 1.55);
        vec3 vacViolet = vec3(0.58, 0.42, 1.42);
        vec3 col = mix(throatCol, midCyan, smoothstep(0.05, 0.42, dist));
        col = clamp(mix(col, vacViolet, smoothstep(0.42, 0.90, dist)), vec3(0.0), vec3(3.5));
        float alpha = clamp((rimGlow + body) * axial * ripples * uThrottle * 0.78, 0.0, 0.88);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  return { material, uniforms };
}

/**
 * Construct a Falcon 9 Upper Stage (Stage 2) + Radiative Merlin Vacuum Engine (MVac) +
 * Split Composite Payload Fairing + Articulated Communications Satellite with white/black
 * octagonal bus, silver ribs, tripod parabolic dish, and folding 3x5 cyan solar array wings.
 *
 * Local origin `(0, 0, 0)` is the Stage 1 / Stage 2 separation plane (top of Stage 1 interstage).
 */
export function buildUpperStageAssembly(
  fuselageRadius = 1.85,
  pbr?: FalconPbrTextureBundle
): UpperStageAssembly {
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

  const tankH = 12.6;
  const whiteTankMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#f8fafc",
      map: pbr?.tankMap ?? null,
      bumpMap: pbr?.tankBump ?? null,
      bumpScale: 0.03,
      roughnessMap: pbr?.tankRoughness ?? null,
      roughness: 0.4,
      metalness: 0.12,
    })
  );
  const darkCarbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: pbr ? "#ffffff" : "#111622",
      map: pbr?.carbonMap ?? null,
      bumpMap: pbr?.carbonBump ?? null,
      bumpScale: 0.035,
      roughnessMap: pbr?.carbonRoughness ?? null,
      roughness: 0.62,
      metalness: 0.3,
    })
  );
  const sapphireBandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: THEME_COLORS.sapphireBlue,
      emissive: THEME_COLORS.neonBlue,
      emissiveIntensity: 0.25,
      roughness: 0.38,
      metalness: 0.45,
    })
  );
  const fairingMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#f1f5f9",
      roughness: 0.32,
      metalness: 0.06,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1.0,
    })
  );
  const mvacHeatTex = createMvacHeatGradientTexture();
  const mvacBellMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#47505e",
      bumpMap: pbr?.metalBump ?? null,
      bumpScale: 0.04,
      roughnessMap: pbr?.metalRoughness ?? null,
      emissive: "#ff6414",
      emissiveMap: mvacHeatTex,
      emissiveIntensity: 0.0,
      roughness: 0.32,
      metalness: 0.86,
      side: THREE.DoubleSide,
    })
  );

  // Satellite-specific crisp PBR materials matching the reference communications spacecraft
  const satWhiteBusMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#eef2f7",
      roughness: 0.28,
      metalness: 0.12,
    })
  );
  const satCharcoalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#1b202b",
      roughness: 0.56,
      metalness: 0.24,
    })
  );
  const satSilverMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#cbd5e1",
      roughness: 0.22,
      metalness: 0.86,
    })
  );
  const satDishMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#f1f5f9",
      roughness: 0.26,
      metalness: 0.16,
      side: THREE.DoubleSide,
    })
  );
  const solarWingTex = createSolarWingTexture();
  const solarFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#ffffff",
      map: solarWingTex,
      emissive: "#0891b2",
      emissiveIntensity: 0.14,
      roughness: 0.22,
      metalness: 0.45,
    })
  );
  const solarFrameMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#e2e8f0",
      roughness: 0.34,
      metalness: 0.2,
    })
  );

  // 1. Stage 2 Cryogenic Tank (y = 0 .. 12.6 m)
  const tankMesh = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(fuselageRadius, fuselageRadius, tankH, 36)),
    whiteTankMat
  );
  tankMesh.position.y = tankH * 0.5;
  group.add(tankMesh);

  // Separation flange collar & Sapphire telemetry ring
  const sepRing = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(fuselageRadius * 1.015, fuselageRadius * 1.015, 0.45, 32)),
    darkCarbonMat
  );
  sepRing.position.y = 0.22;
  group.add(sepRing);

  const missionStripe = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(fuselageRadius * 1.008, fuselageRadius * 1.008, 0.65, 32)),
    sapphireBandMat
  );
  missionStripe.position.y = tankH - 1.2;
  group.add(missionStripe);

  // Avionics raceway strip running vertically along Stage 2 tank
  const raceway = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(0.28, tankH - 0.8, 0.22)),
    darkCarbonMat
  );
  raceway.position.set(fuselageRadius * 0.98, tankH * 0.5, 0);
  group.add(raceway);

  // 2. Oversized Merlin Vacuum (MVac) Radiative Niobium Bell (y = 0 .. -2.75 m)
  const mvacLen = 2.75;
  const mvacBell = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.55, 1.48, mvacLen, 28, 1, true)),
    mvacBellMat
  );
  mvacBell.position.y = -mvacLen * 0.5;
  group.add(mvacBell);

  // Wide translucent Vacuum Expansion "Jellyfish" Plume (ignites right after Stage Separation!)
  const plumeLen = 28.0;
  const plumeShader = createMvacPlumeMaterial();
  trackMat(plumeShader.material);
  const mvacPlume = new THREE.Mesh(
    trackGeom(createJellyfishPlumeGeometry(1.42, plumeLen, 9.2)),
    plumeShader.material
  );
  mvacPlume.position.y = -mvacLen + 0.12;
  mvacPlume.renderOrder = 15;
  mvacPlume.frustumCulled = false;
  mvacPlume.visible = false;
  group.add(mvacPlume);

  // 3. Payload Attach Fitting (PAF) fixed to Stage 2 top bulkhead
  const pafCone = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.95, fuselageRadius * 0.96, 1.55, 24)),
    darkCarbonMat
  );
  pafCone.position.y = tankH + 0.775;
  group.add(pafCone);

  const pafClampRing = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.98, 0.98, 0.18, 24)),
    satSilverMat
  );
  pafClampRing.position.y = tankH + 1.55;
  group.add(pafClampRing);

  // 4. Free-Flying Communications Satellite (detaches smoothly forward along +Y on SAT DEPLOY!)
  const satBaseY = tankH + 1.65;
  const satGroup = new THREE.Group();
  satGroup.position.set(0, satBaseY, 0);
  group.add(satGroup);

  // 4a. Dark charcoal octagonal aft propulsion / service module (y = 0 .. 1.25 m)
  const aftCap = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(1.06, 0.98, 1.25, 8)),
    satCharcoalMat
  );
  aftCap.position.y = 0.625;
  satGroup.add(aftCap);

  // 4b. Glossy-satin white octagonal main satellite bus (y = 1.25 .. 3.65 m)
  const busH = 2.40;
  const busCenterY = 1.25 + busH * 0.5;
  const whiteBus = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(1.12, 1.12, busH, 8)),
    satWhiteBusMat
  );
  whiteBus.position.y = busCenterY;
  satGroup.add(whiteBus);

  // 8 metallic silver longitudinal rounded rib pods around the white octagonal bus
  const ribGeom = trackGeom(new THREE.CapsuleGeometry(0.11, 1.45, 6, 10));
  for (let i = 0; i < 8; i++) {
    // Skip exact +X/-X faces where the twin solar boom mounts attach
    if (i === 0 || i === 4) continue;
    const ang = (i * Math.PI) / 4;
    const rib = new THREE.Mesh(ribGeom, satSilverMat);
    rib.position.set(Math.cos(ang) * 1.07, busCenterY, Math.sin(ang) * 1.07);
    satGroup.add(rib);
  }

  // 4c. Dark charcoal front instrument collar ring right behind the parabolic dish
  const frontCollar = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(1.02, 1.08, 0.56, 8)),
    satCharcoalMat
  );
  frontCollar.position.y = 3.93;
  satGroup.add(frontCollar);

  // 4d. Concave white parabolic high-gain dish + central feed hub + 3 silver tripod struts
  const dishBaseY = 4.22;
  const dishProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.05, 0.0),
    new THREE.Vector2(0.42, 0.06),
    new THREE.Vector2(0.86, 0.24),
    new THREE.Vector2(1.24, 0.52),
    new THREE.Vector2(1.48, 0.84),
  ];
  const dishMesh = new THREE.Mesh(
    trackGeom(new THREE.LatheGeometry(dishProfile, 32)),
    satDishMat
  );
  dishMesh.position.y = dishBaseY;
  satGroup.add(dishMesh);

  // Dish outer rim bead for crisp silhouette
  const dishRim = new THREE.Mesh(
    trackGeom(new THREE.TorusGeometry(1.48, 0.045, 10, 32)),
    satWhiteBusMat
  );
  dishRim.rotation.x = Math.PI / 2;
  dishRim.position.y = dishBaseY + 0.84;
  satGroup.add(dishRim);

  // Central white cylindrical feed housing + black optical/RF feed tip
  const feedHub = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.32, 0.38, 0.50, 20)),
    satWhiteBusMat
  );
  feedHub.position.y = dishBaseY + 0.28;
  satGroup.add(feedHub);

  const feedTip = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.11, 0.14, 0.32, 16)),
    satCharcoalMat
  );
  feedTip.position.y = dishBaseY + 0.66;
  satGroup.add(feedTip);

  // Tripod apex ring & 3 converging silver struts from outer dish rim
  const apexY = dishBaseY + 1.34;
  const tripodApex = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.08, 0.08, 0.14, 12)),
    satSilverMat
  );
  tripodApex.position.y = apexY;
  satGroup.add(tripodApex);

  const strutRimR = 1.40;
  const strutBaseY = dishBaseY + 0.78;
  const strutLen = Math.hypot(strutRimR, apexY - strutBaseY);
  const strutGeom = trackGeom(new THREE.CylinderGeometry(0.032, 0.032, strutLen, 8));
  const upVec = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3 + Math.PI / 6;
    const p0 = new THREE.Vector3(Math.cos(ang) * strutRimR, strutBaseY, Math.sin(ang) * strutRimR);
    const p1 = new THREE.Vector3(0, apexY, 0);
    const dir = p1.clone().sub(p0);
    const strut = new THREE.Mesh(strutGeom, satSilverMat);
    strut.position.copy(p0).addScaledVector(dir, 0.5);
    strut.quaternion.setFromUnitVectors(upVec, dir.normalize());
    satGroup.add(strut);
  }

  // 4e. Twin Symmetrical Folding 3x5 Cyan Solar Array Wings on Twin Parallel Silver Booms
  const wingWidth = 1.92; // along bus axis (Y when deployed)
  const wingSpan = 4.10; // outward radial length per wing
  const wingThick = 0.09;
  const boomMaxExt = 1.05; // silver boom telescopic extension distance

  const rodGeom = trackGeom(new THREE.CylinderGeometry(0.045, 0.045, 1.0, 10));
  rodGeom.rotateZ(Math.PI / 2); // align rod along X axis

  // Box faces order: [+X, -X, +Y, -Y, +Z, -Z] -> put 3x5 cyan solar texture on +Z & -Z faces!
  const panelGeom = trackGeom(new THREE.BoxGeometry(wingSpan, wingWidth, wingThick));
  const panelMaterials: THREE.Material[] = [
    solarFrameMat,
    solarFrameMat,
    solarFrameMat,
    solarFrameMat,
    solarFaceMat,
    solarFaceMat,
  ];

  interface SolarWingRig {
    side: 1 | -1;
    boomGroup: THREE.Group;
    rodA: THREE.Mesh;
    rodB: THREE.Mesh;
    hingeGroup: THREE.Group;
  }

  const solarRigs: SolarWingRig[] = [];
  for (const side of [-1, 1] as const) {
    // Anchor at bus sidewall (+/-X, busCenterY, 0)
    const mountX = side * 1.06;
    const boomGroup = new THREE.Group();
    boomGroup.position.set(mountX, busCenterY, 0);
    satGroup.add(boomGroup);

    // Twin parallel chrome-silver telescoping boom rods (matching photo!)
    const rodA = new THREE.Mesh(rodGeom, satSilverMat);
    rodA.position.set(0, 0.44, 0);
    boomGroup.add(rodA);

    const rodB = new THREE.Mesh(rodGeom, satSilverMat);
    rodB.position.set(0, -0.44, 0);
    boomGroup.add(rodB);

    // Wing hinge positioned at outer tip of the twin silver rods
    const hingeGroup = new THREE.Group();
    boomGroup.add(hingeGroup);

    // Shift panel mesh so its inner edge starts right at the hinge (`x = 0`)
    const wingMesh = new THREE.Mesh(panelGeom, panelMaterials);
    wingMesh.position.set(side * (wingSpan * 0.5), 0, 0);
    hingeGroup.add(wingMesh);

    solarRigs.push({ side, boomGroup, rodA, rodB, hingeGroup });
  }

  // 5. Split Composite Payload Fairing (Two 180-deg Half-Ogive Shells: leftHalf & rightHalf)
  const fairingProfile: THREE.Vector2[] = [
    new THREE.Vector2(fuselageRadius * 1.01, 0.0),
    new THREE.Vector2(fuselageRadius * 1.44, 1.5),
    new THREE.Vector2(fuselageRadius * 1.48, 6.8),
    new THREE.Vector2(fuselageRadius * 1.32, 9.2),
    new THREE.Vector2(fuselageRadius * 0.98, 11.2),
    new THREE.Vector2(fuselageRadius * 0.54, 12.6),
    new THREE.Vector2(0.06, 13.6),
  ];

  // phiStart = 0, phiLength = PI places the right half-shell strictly in the +X hemisphere
  // (x >= 0, z in [-r, +r]); rotating the left half by PI around Y places it strictly in -X.
  const fairingHalfGeom = trackGeom(
    new THREE.LatheGeometry(fairingProfile, 24, 0, Math.PI)
  );

  const fairingRightPivot = new THREE.Group();
  fairingRightPivot.position.set(0, tankH - 0.15, 0);
  const fairingRightMesh = new THREE.Mesh(fairingHalfGeom, fairingMat);
  fairingRightPivot.add(fairingRightMesh);
  group.add(fairingRightPivot);

  const fairingLeftPivot = new THREE.Group();
  fairingLeftPivot.position.set(0, tankH - 0.15, 0);
  const fairingLeftMesh = new THREE.Mesh(fairingHalfGeom, fairingMat);
  fairingLeftMesh.rotation.y = Math.PI;
  fairingLeftPivot.add(fairingLeftMesh);
  group.add(fairingLeftPivot);

  const applySolarKinematics = (solarProgress: number) => {
    const s = Math.max(0, Math.min(1, solarProgress));
    // Phase A (0.00 -> 0.42): telescope twin silver booms outward from bus
    const boomT = easeInOutCubic(s / 0.42);
    const boomLen = 0.18 + boomT * boomMaxExt;
    // Phase B (0.28 -> 1.00): unfold wings 90 deg from stowed vertical along bus -> full flat span
    const foldT = easeInOutCubic((s - 0.28) / 0.72);
    // Slight stow scale so the 4.1 m wings fit compactly inside the fairing before unfolding
    const spanScale = 0.62 + 0.38 * foldT;

    for (const rig of solarRigs) {
      rig.rodA.scale.set(boomLen, 1, 1);
      rig.rodA.position.x = rig.side * (boomLen * 0.5);
      rig.rodB.scale.set(boomLen, 1, 1);
      rig.rodB.position.x = rig.side * (boomLen * 0.5);

      rig.hingeGroup.position.set(rig.side * boomLen, 0, 0);
      // Stowed (foldT=0): rotated -90 deg (side=+1) / +90 deg (side=-1) downward flush with bus
      // Deployed (foldT=1): 0 deg straight outward along +/-X!
      rig.hingeGroup.rotation.z = -rig.side * (Math.PI * 0.5) * (1 - foldT);
      // Subtle 18-deg sun-tracking cant once deployed so the cyan cells catch crisp sunlight
      rig.hingeGroup.rotation.x = 0.32 * foldT;
      rig.hingeGroup.scale.set(spanScale, 1, 1);
    }
  };
  applySolarKinematics(0);

  return {
    group,
    update: ({
      mvacThrottle,
      fairingSepProgress,
      satDeployProgress,
      solarDeployProgress,
      timeS,
    }) => {
      const th = Math.max(0, Math.min(1, mvacThrottle));
      // Radiative niobium bell heats up to HDR cherry-orange-gold glow during MVac space burn
      const thermalPulse = 0.96 + 0.04 * Math.sin(timeS * 14.0);
      mvacBellMat.emissiveIntensity = th > 0.03 ? (0.65 + 1.95 * th) * thermalPulse : 0.0;
      plumeShader.uniforms.uThrottle.value = th;
      plumeShader.uniforms.uTime.value = timeS;
      mvacPlume.visible = th > 0.02;
      if (mvacPlume.visible) {
        const jit = 0.95 + 0.08 * Math.sin(timeS * 34.0);
        mvacPlume.scale.set(0.85 + 0.25 * th, (0.55 + 0.55 * th) * jit, 0.85 + 0.25 * th);
      }

      // Smoothly split & tumble the two composite fairing halves cleanly outward (+/-X) in vacuum
      const f = Math.max(0, Math.min(1, fairingSepProgress));
      const fairingVisible = f < 0.985;
      fairingLeftPivot.visible = fairingVisible;
      fairingRightPivot.visible = fairingVisible;
      if (fairingVisible) {
        const lateralShift = f * 10.5 + f * f * 48.0;
        const aftDrop = f * f * 26.0 + f * 1.2;
        const tiltOut = f * 1.45;
        fairingRightPivot.position.set(lateralShift, tankH - 0.15 - aftDrop, 0);
        fairingRightPivot.rotation.set(0.08 * f, 0, -tiltOut);
        fairingLeftPivot.position.set(-lateralShift, tankH - 0.15 - aftDrop, 0);
        fairingLeftPivot.rotation.set(-0.08 * f, 0, tiltOut);
        fairingMat.opacity = f > 0.82 ? Math.max(0, 1.0 - (f - 0.82) / 0.165) : 1.0;
      }

      // Smooth pneumatic Satellite Deployment forward along Stage 2 +Y nose axis
      const satT = easeOutCubic(satDeployProgress);
      const deployDistM = satT * 18.5;
      satGroup.position.set(0, satBaseY + deployDistM, 0);
      // Gentle microgravity orbital showcase cant once clear of Stage 2 PAF
      satGroup.rotation.set(0.12 * satT, 0.35 * satT, 0.08 * satT);

      // Animate twin silver boom extension + 3x5 cyan solar array unfolding
      applySolarKinematics(solarDeployProgress);
    },
    getSatelliteWorldPosition: (target: THREE.Vector3) => {
      satGroup.updateMatrixWorld(true);
      target.set(0, busCenterY + 0.8, 0);
      satGroup.localToWorld(target);
      return target;
    },
    dispose: () => {
      mvacHeatTex.dispose();
      solarWingTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
