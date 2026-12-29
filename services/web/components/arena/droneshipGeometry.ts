import * as THREE from "three";

import { THEME_COLORS } from "@/lib/constants";

/** Canonical Episode ID for the 4th simulation: Atlantic Ocean ASDS Droneship landing. */
export const ASDS_OCISLY_RUN_ID = "demo_f9_asds_ocean_70km";

/** Offshore East coordinate of the SpaceX ASDS Droneship OCISLY (120 km East in Atlantic Ocean). */
export const ASDS_OCISLY_X_M = 120_000;
export const ASDS_OCISLY_Y_M = 0;

export interface AsdsDroneshipAssembly {
  group: THREE.Group;
  oceanUniforms: { uTime: { value: number } };
  dispose: () => void;
}

/** Generate a high-resolution SpaceX ASDS OCISLY marine steel landing deck texture. */
function createDroneshipDeckTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 640;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    // Weathered dark marine-steel deck base
    ctx.fillStyle = "#18202c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle welded steel deck plating grid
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

    // Subtle dark soot scorch halo at deck center from prior landings
    const scorch = ctx.createRadialGradient(512, 320, 20, 512, 320, 240);
    scorch.addColorStop(0, "rgba(4, 7, 14, 0.65)");
    scorch.addColorStop(0.55, "rgba(8, 13, 24, 0.28)");
    scorch.addColorStop(1, "rgba(8, 13, 24, 0)");
    ctx.fillStyle = scorch;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Yellow maritime deck safety perimeter border
    ctx.strokeStyle = "#eab308";
    ctx.lineWidth = 8;
    ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

    // Inner dashed warning line
    ctx.save();
    ctx.setLineDash([16, 12]);
    ctx.strokeStyle = "rgba(250, 204, 21, 0.45)";
    ctx.lineWidth = 3;
    ctx.strokeRect(46, 46, canvas.width - 92, canvas.height - 92);
    ctx.restore();

    const cx = 512;
    const cy = 320;

    // Iconic SpaceX ASDS bright white & yellow concentric bullseye landing rings
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(cx, cy, 206, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, 178, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(248, 250, 252, 0.65)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 108, 0, Math.PI * 2);
    ctx.stroke();

    // Stylized SpaceX sweeping X emblem in center of deck
    ctx.lineCap = "round";
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(cx - 72, cy - 56);
    ctx.lineTo(cx + 72, cy + 56);
    ctx.stroke();

    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(cx - 76, cy + 56);
    ctx.quadraticCurveTo(cx - 4, cy - 8, cx + 96, cy - 68);
    ctx.stroke();

    // Stenciled deck identification text ("OF COURSE I STILL LOVE YOU • ASDS")
    ctx.fillStyle = "rgba(248, 250, 252, 0.85)";
    ctx.font = "bold 24px monospace";
    ctx.textAlign = "center";
    ctx.fillText("OF COURSE I STILL LOVE YOU", cx, 86);

    ctx.fillStyle = "rgba(250, 204, 21, 0.85)";
    ctx.font = "bold 20px monospace";
    ctx.fillText("ASDS • OCISLY • ATLANTIC OCEAN", cx, canvas.height - 64);

    // 4 High-contrast corner optical fiducial target squares
    const corners: ReadonlyArray<readonly [number, number]> = [
      [116, 116],
      [canvas.width - 116, 116],
      [116, canvas.height - 116],
      [canvas.width - 116, canvas.height - 116],
    ];
    for (const [fx, fy] of corners) {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(fx - 26, fy - 26, 52, 52);
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(fx - 18, fy - 18, 36, 36);
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(fx - 8, fy - 8, 16, 16);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Build a SpaceX Autonomous Spaceport Drone Ship (Marmac 304 "OCISLY": 91 m × 52 m)
 * floating in the Atlantic Ocean with animated GLSL waves, white foam wake, 4 yellow
 * station-keeping thrusters, blast walls, radomes, and deck navigation strobes.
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

  const deckTex = createDroneshipDeckTexture();

  const hullMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#1e293b",
      roughness: 0.72,
      metalness: 0.35,
    })
  );
  const deckTopMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: deckTex,
      roughness: 0.62,
      metalness: 0.22,
    })
  );
  const redWaterlineMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#7f1d1d",
      roughness: 0.68,
      metalness: 0.15,
    })
  );
  const thrusterYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#eab308",
      roughness: 0.45,
      metalness: 0.35,
    })
  );
  const containerWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#e2e8f0",
      roughness: 0.42,
      metalness: 0.18,
    })
  );
  const darkSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#0f172a",
      roughness: 0.55,
      metalness: 0.52,
    })
  );
  const beaconMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: THEME_COLORS.neonBlueBright,
    })
  );

  // 1. Main Barge Hull Box (top sits flush at deckTopY = 0.30 m)
  const bargeMesh = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(deckLen, hullHeight, deckWid)),
    [hullMat, hullMat, deckTopMat, hullMat, hullMat, hullMat]
  );
  bargeMesh.position.set(0, deckTopY - hullHeight * 0.5, 0);
  bargeMesh.renderOrder = 7;
  group.add(bargeMesh);

  // Maritime red anti-fouling lower waterline band
  const waterlineMesh = new THREE.Mesh(
    trackGeom(new THREE.BoxGeometry(deckLen + 0.35, 0.75, deckWid + 0.35)),
    redWaterlineMat
  );
  waterlineMesh.position.set(0, waterY + 0.15, 0);
  waterlineMesh.renderOrder = 7;
  group.add(waterlineMesh);

  // 2. Four Yellow Corner Station-Keeping Azimuth Thrusters (Thrustmasters)
  const thrusterGeo = trackGeom(new THREE.BoxGeometry(4.2, 2.2, 3.0));
  const thrusterPodGeo = trackGeom(new THREE.CylinderGeometry(1.05, 1.05, 3.4, 14));
  const cornerSigns: ReadonlyArray<readonly [number, number]> = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  for (const [sx, sz] of cornerSigns) {
    const tx = sx * (deckLen * 0.5 - 3.6);
    const tz = sz * (deckWid * 0.5 + 1.1);
    const housing = new THREE.Mesh(thrusterGeo, thrusterYellowMat);
    housing.position.set(tx, deckTopY + 1.1, tz);
    housing.renderOrder = 8;
    group.add(housing);

    const pod = new THREE.Mesh(thrusterPodGeo, darkSteelMat);
    pod.position.set(tx, deckTopY - 0.6, tz + sz * 0.9);
    pod.renderOrder = 8;
    group.add(pod);

    // Glowing corner deck strobe beacon
    const beacon = new THREE.Mesh(trackGeom(new THREE.SphereGeometry(0.45, 10, 10)), beaconMat);
    beacon.position.set(sx * (deckLen * 0.5 - 1.2), deckTopY + 0.65, sz * (deckWid * 0.5 - 1.2));
    beacon.renderOrder = 9;
    group.add(beacon);
  }

  // 3. Bow & Stern Steel Blast Walls, Equipment Containers & Starlink/Satcom Radomes
  const blastWallGeo = trackGeom(new THREE.BoxGeometry(0.9, 4.4, 24.0));
  const containerGeo = trackGeom(new THREE.BoxGeometry(3.8, 3.0, 9.5));
  const radomeGeo = trackGeom(new THREE.SphereGeometry(1.75, 16, 12));

  for (const endSign of [-1, 1] as const) {
    const wall = new THREE.Mesh(blastWallGeo, darkSteelMat);
    wall.position.set(endSign * (deckLen * 0.5 - 8.5), deckTopY + 2.2, 0);
    wall.renderOrder = 8;
    group.add(wall);

    const container = new THREE.Mesh(containerGeo, containerWhiteMat);
    container.position.set(endSign * (deckLen * 0.5 - 4.2), deckTopY + 1.5, -5.5 * endSign);
    container.renderOrder = 8;
    group.add(container);

    const radome = new THREE.Mesh(radomeGeo, containerWhiteMat);
    radome.position.set(endSign * (deckLen * 0.5 - 4.0), deckTopY + 3.4, 6.2 * endSign);
    radome.renderOrder = 8;
    group.add(radome);
  }

  // 4. Animated GLSL Atlantic Ocean Surface Disk + Foamy Sea Wake around the Droneship
  //    Feathers seamlessly into the surrounding dark-sapphire satellite ocean texture!
  const oceanUniforms = {
    uTime: { value: 0 },
  };
  const oceanGeom = trackGeom(new THREE.CircleGeometry(3200, 96));
  oceanGeom.rotateX(-Math.PI / 2);
  const oceanMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: oceanUniforms,
      vertexShader: `
        varying vec2 vLocalXZ;
        void main() {
          vLocalXZ = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying vec2 vLocalXZ;

        float wave(vec2 p, vec2 dir, float freq, float speed, float t) {
          return sin(dot(p, dir) * freq + t * speed);
        }

        void main() {
          float dist = length(vLocalXZ);
          // Smooth radial feather into deep Atlantic satellite backdrop
          float edgeAlpha = 1.0 - smoothstep(950.0, 3150.0, dist);
          if (edgeAlpha <= 0.002) discard;

          // Multi-directional Atlantic Ocean swell & capillary ripples
          float w1 = wave(vLocalXZ, vec2(0.82, 0.57), 0.085, 1.15, uTime);
          float w2 = wave(vLocalXZ, vec2(-0.48, 0.88), 0.145, 1.55, uTime);
          float w3 = wave(vLocalXZ, vec2(0.24, -0.97), 0.28, 2.2, uTime);
          float swell = (w1 * 0.50 + w2 * 0.32 + w3 * 0.18);

          vec3 deepSea = vec3(0.012, 0.028, 0.056);
          vec3 crestSea = vec3(0.032, 0.072, 0.135);
          vec3 col = mix(deepSea, crestSea, clamp(swell * 0.5 + 0.5, 0.0, 1.0));

          // Subtle whitecap specular glints on swells
          float glint = pow(clamp(swell * 0.5 + 0.5, 0.0, 1.0), 7.0) * 0.22;
          col += vec3(0.45, 0.65, 0.90) * glint;

          // Animated foaming wave collar & thruster wash around the 91m x 52m barge hull
          vec2 boxD = abs(vLocalXZ) - vec2(45.5, 26.0);
          float hullSdf = length(max(boxD, 0.0)) + min(max(boxD.x, boxD.y), 0.0);
          float foamBand = exp(-max(0.0, hullSdf) * 0.095) * (0.45 + 0.35 * sin(hullSdf * 0.55 - uTime * 2.4 + w2 * 2.0));
          float wakeRing = exp(-abs(hullSdf - 14.0 - 2.5 * sin(uTime * 1.1)) * 0.28) * 0.24;
          float foam = clamp(foamBand + wakeRing, 0.0, 0.78) * step(-2.0, hullSdf);
          col = mix(col, vec3(0.68, 0.82, 0.96), foam);

          gl_FragColor = vec4(col, edgeAlpha * 0.96);
        }
      `,
      transparent: true,
      depthWrite: false,
    })
  );
  const oceanMesh = new THREE.Mesh(oceanGeom, oceanMat);
  oceanMesh.position.set(0, waterY, 0);
  oceanMesh.renderOrder = 6;
  group.add(oceanMesh);

  return {
    group,
    oceanUniforms,
    dispose: () => {
      deckTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
