import * as THREE from "three";

import type { FalconPbrTextureBundle } from "@/components/arena/falconPbrMaterials";
import { THEME_COLORS } from "@/lib/constants";

export interface UpperStageAssembly {
  group: THREE.Group;
  /**
   * Update Merlin Vacuum radiative bell glow, vacuum expansion plume, and split
   * payload fairing separation (`fairingSepProgress` 0 -> 1 revealing the satellite).
   */
  update: (params: {
    mvacThrottle: number;
    fairingSepProgress: number;
    timeS: number;
  }) => void;
  dispose: () => void;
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
        vNormalView = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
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
        float axial = pow(clamp(vUv.y, 0.0, 1.0), 1.35);
        float ndv = abs(dot(normalize(vNormalView), normalize(vViewDir)));
        float edge = pow(ndv, 0.55);
        float shimmer = 0.88 + 0.12 * sin(vUv.x * 18.85 + uTime * 28.0) * cos(vUv.y * 12.0 + uTime * 22.0);
        vec3 coreCol = vec3(1.0, 0.72, 0.34);
        vec3 vacCol = vec3(0.55, 0.42, 1.0);
        vec3 col = mix(vacCol, coreCol, smoothstep(0.38, 0.92, vUv.y));
        float alpha = clamp(axial * edge * shimmer * uThrottle * 0.78, 0.0, 0.85);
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
 * Split Composite Payload Fairing + Gold/Sapphire Orbital Satellite Payload.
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
  const mvacBellMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#3f4652",
      emissive: "#ff4d00",
      emissiveIntensity: 0.0,
      roughness: 0.35,
      metalness: 0.82,
      side: THREE.DoubleSide,
    })
  );
  const goldFoilMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#eab308",
      emissive: "#713f12",
      emissiveIntensity: 0.15,
      roughness: 0.28,
      metalness: 0.88,
    })
  );
  const solarPanelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#0f2966",
      emissive: THEME_COLORS.neonBlue,
      emissiveIntensity: 0.22,
      roughness: 0.24,
      metalness: 0.62,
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

  // Wide translucent Vacuum Expansion Plume (ignites right after Stage Separation!)
  const plumeLen = 24.0;
  const plumeShader = createMvacPlumeMaterial();
  trackMat(plumeShader.material);
  const mvacPlume = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(1.42, 7.6, plumeLen, 32, 1, true)),
    plumeShader.material
  );
  mvacPlume.position.y = -mvacLen - plumeLen * 0.5 + 0.12;
  mvacPlume.renderOrder = 15;
  mvacPlume.frustumCulled = false;
  mvacPlume.visible = false;
  group.add(mvacPlume);

  // 3. Payload Attach Fitting (PAF) + Orbital Satellite Payload (revealed upon Fairing Sep!)
  const payloadGroup = new THREE.Group();
  payloadGroup.position.y = tankH;
  group.add(payloadGroup);

  const pafCone = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(1.15, fuselageRadius * 0.96, 1.6, 24)),
    darkCarbonMat
  );
  pafCone.position.y = 0.8;
  payloadGroup.add(pafCone);

  // Gold Kapton MLI satellite bus
  const satBus = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(1.18, 1.25, 3.6, 8)),
    goldFoilMat
  );
  satBus.position.y = 3.4;
  payloadGroup.add(satBus);

  // Twin stowed Sapphire-Blue solar wings mounted along the bus sides
  const wingGeo = trackGeom(new THREE.BoxGeometry(0.14, 3.1, 1.45));
  for (const side of [-1, 1] as const) {
    const wing = new THREE.Mesh(wingGeo, solarPanelMat);
    wing.position.set(side * 1.32, 3.45, 0);
    payloadGroup.add(wing);
  }

  // Top Ka-band high-gain parabolic communications dish
  const dish = new THREE.Mesh(
    trackGeom(new THREE.SphereGeometry(0.92, 20, 12, 0, Math.PI * 2, Math.PI * 0.58, Math.PI * 0.42)),
    whiteTankMat
  );
  dish.position.y = 6.05;
  payloadGroup.add(dish);

  const feedHorn = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(0.05, 0.08, 0.85, 8)),
    darkCarbonMat
  );
  feedHorn.position.y = 5.95;
  payloadGroup.add(feedHorn);

  // 4. Split Composite Payload Fairing (Two 180-deg Half-Ogive Shells: leftHalf & rightHalf)
  const fairingProfile: THREE.Vector2[] = [
    new THREE.Vector2(fuselageRadius * 1.01, 0.0),
    new THREE.Vector2(fuselageRadius * 1.38, 1.4),
    new THREE.Vector2(fuselageRadius * 1.42, 6.2),
    new THREE.Vector2(fuselageRadius * 1.28, 8.6),
    new THREE.Vector2(fuselageRadius * 0.96, 10.6),
    new THREE.Vector2(fuselageRadius * 0.52, 12.1),
    new THREE.Vector2(0.06, 13.1),
  ];

  const fairingHalfGeom = trackGeom(
    new THREE.LatheGeometry(fairingProfile, 24, -Math.PI * 0.5, Math.PI)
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

  return {
    group,
    update: ({ mvacThrottle, fairingSepProgress, timeS }) => {
      const th = Math.max(0, Math.min(1, mvacThrottle));
      // Radiative niobium bell heats up cleanly to cherry-orange glow during MVac burn
      mvacBellMat.emissiveIntensity = th > 0.05 ? 0.35 + 1.45 * th : 0.0;
      plumeShader.uniforms.uThrottle.value = th;
      plumeShader.uniforms.uTime.value = timeS;
      mvacPlume.visible = th > 0.02;
      if (mvacPlume.visible) {
        const jit = 0.95 + 0.08 * Math.sin(timeS * 34.0);
        mvacPlume.scale.set(0.85 + 0.25 * th, (0.55 + 0.55 * th) * jit, 0.85 + 0.25 * th);
      }

      // Smoothly split and peel away the two fairing halves once Fairing Sep begins
      const f = Math.max(0, Math.min(1, fairingSepProgress));
      const fairingVisible = f < 0.99;
      fairingLeftPivot.visible = fairingVisible;
      fairingRightPivot.visible = fairingVisible;
      if (fairingVisible) {
        const lateralShift = f * f * 26.0 + f * 3.5;
        const aftDrop = f * f * 18.0;
        const tiltOut = f * 1.15;
        fairingRightPivot.position.set(lateralShift, tankH - 0.15 - aftDrop, 0);
        fairingRightPivot.rotation.z = -tiltOut;
        fairingLeftPivot.position.set(-lateralShift, tankH - 0.15 - aftDrop, 0);
        fairingLeftPivot.rotation.z = tiltOut;
        fairingMat.opacity = f > 0.72 ? Math.max(0, 1.0 - (f - 0.72) / 0.27) : 1.0;
      }
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
