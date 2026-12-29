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

/** Generate a radial feathered dark-Atlantic Ocean swells & foamy barge-wake texture. */
function createAtlanticOceanWakeTexture(): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const cx = size * 0.5;
    const cy = size * 0.5;

    // Deep sapphire Atlantic Ocean radial base fading seamlessly into globe ocean
    const seaGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.49);
    seaGrad.addColorStop(0, "rgba(10, 26, 52, 0.96)");
    seaGrad.addColorStop(0.45, "rgba(7, 20, 42, 0.90)");
    seaGrad.addColorStop(0.75, "rgba(5, 14, 30, 0.55)");
    seaGrad.addColorStop(1, "rgba(4, 10, 22, 0.0)");
    ctx.fillStyle = seaGrad;
    ctx.fillRect(0, 0, size, size);

    // Subtle wind-driven Atlantic ocean wave swells & specular whitecap streaks
    ctx.save();
    for (let i = 0; i < 620; i++) {
      const ang = (i * 2.39996) % (Math.PI * 2);
      const rad = Math.sqrt((i + 1) / 620) * (size * 0.45);
      const wx = cx + Math.cos(ang) * rad;
      const wy = cy + Math.sin(ang) * rad;
      const fade = Math.max(0, 1 - rad / (size * 0.47));
      const len = 10 + (i % 18);
      const alpha = (0.08 + (i % 7) * 0.025) * fade;
      ctx.strokeStyle =
        i % 4 === 0
          ? `rgba(148, 197, 255, ${alpha.toFixed(3)})`
          : `rgba(38, 86, 152, ${(alpha * 1.4).toFixed(3)})`;
      ctx.lineWidth = i % 5 === 0 ? 1.8 : 1.1;
      ctx.beginPath();
      ctx.moveTo(wx - len * 0.5, wy - len * 0.18);
      ctx.quadraticCurveTo(wx, wy + 2.2, wx + len * 0.5, wy + len * 0.18);
      ctx.stroke();
    }
    ctx.restore();

    // Foamy sea-collar & thruster-wash wake surrounding the 91m × 52m barge hull
    // (ocean plane is 900 m diameter -> 1 px ≈ 0.88 m -> barge is ~103 px × 59 px)
    const hullW = 106;
    const hullH = 62;
    for (let ring = 4; ring >= 1; ring--) {
      const pad = ring * 10;
      const a = ring === 1 ? 0.42 : ring === 2 ? 0.24 : ring === 3 ? 0.13 : 0.06;
      ctx.strokeStyle = `rgba(186, 224, 255, ${a})`;
      ctx.lineWidth = ring === 1 ? 6 : 4;
      ctx.beginPath();
      ctx.roundRect(
        cx - hullW * 0.5 - pad,
        cy - hullH * 0.5 - pad,
        hullW + pad * 2,
        hullH + pad * 2,
        14 + pad * 0.4
      );
      ctx.stroke();
    }

    // Bright turquoise-white azimuth thruster wash plumes at the 4 corners
    const washCorners: ReadonlyArray<readonly [number, number]> = [
      [cx - 46, cy - 32],
      [cx - 46, cy + 32],
      [cx + 46, cy - 32],
      [cx + 46, cy + 32],
    ];
    for (const [tx, ty] of washCorners) {
      const wash = ctx.createRadialGradient(tx, ty, 2, tx, ty, 26);
      wash.addColorStop(0, "rgba(219, 240, 255, 0.55)");
      wash.addColorStop(0.45, "rgba(125, 195, 255, 0.26)");
      wash.addColorStop(1, "rgba(56, 130, 220, 0)");
      ctx.fillStyle = wash;
      ctx.beginPath();
      ctx.arc(tx, ty, 26, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Build a SpaceX Autonomous Spaceport Drone Ship (Marmac 304 "OCISLY": 91 m × 52 m)
 * floating in the Atlantic Ocean with textured ocean swells, white foaming thruster wake,
 * 4 yellow station-keeping thrusters, blast walls, radomes, and deck navigation strobes.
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

  // 4. Native Logarithmic-Depth Atlantic Ocean Swell & Foamy Thruster-Wake Surface Disk
  const oceanUniforms = {
    uTime: { value: 0 },
  };
  const oceanTex = createAtlanticOceanWakeTexture();
  const oceanGeom = trackGeom(new THREE.CircleGeometry(450, 72));
  oceanGeom.rotateX(-Math.PI / 2);
  const oceanMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: oceanTex,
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
      oceanTex.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
