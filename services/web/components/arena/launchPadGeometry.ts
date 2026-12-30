import * as THREE from "three";

import { THEME_COLORS } from "@/lib/constants";

/** Canonical Episode ID for Mission 05: Full Orbital Launch (LC-39A) -> Stage Sep -> LZ-1 RTLS. */
export const FULL_LAUNCH_RTLS_RUN_ID = "demo_f9_full_launch_rtls";

/**
 * Historic Apollo / Saturn V / Falcon 9 Launch Complex 39A (28.608389° N, 80.604333° W)
 * projected in exact Web Mercator World ENU meters relative to LZ-1 (28.4857° N, 80.5428° W):
 * ~6.02 km West, ~13.67 km North (14.93 km straight-line distance from LZ-1).
 */
export const LAUNCH_PAD_X_M = -6020.6;
export const LAUNCH_PAD_Y_M = 13665.6;
/** High-resolution zoom-17 satellite ground patch extent (m) centered on Apollo LC-39A. */
export const LC39A_LOCAL_EXTENT_M = 2400.0;

export interface LaunchPadAssembly {
  group: THREE.Group;
  /** Tilt strongback umbilical tower backward cleanly at liftoff (`0 = vertical`, `1 = retracted`). */
  update: (retractFrac: number, timeS: number) => void;
  dispose: () => void;
}

/**
 * Construct a Cape Canaveral Falcon 9 Launch Complex (LC-39A / SLC-40 style):
 * - Concrete pad apron, elevated steel launch mount & recessed flame trench
 * - 4 hold-down clamp pedestals around the booster octaweb
 * - 58 m lattice Strongback / Transporter-Erector umbilical tower that swings back on liftoff
 * - 4 perimeter lightning protection towers with aviation warning beacons
 */
export function buildLaunchPadComplex(): LaunchPadAssembly {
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

  const concreteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#222a38",
      roughness: 0.92,
      metalness: 0.08,
    })
  );
  const darkConcreteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#0b0f18",
      roughness: 0.96,
      metalness: 0.05,
    })
  );
  const steelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#334155",
      roughness: 0.52,
      metalness: 0.72,
    })
  );
  const darkSteelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: "#182030",
      roughness: 0.62,
      metalness: 0.65,
    })
  );
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: THEME_COLORS.sapphireBlue,
      emissive: THEME_COLORS.neonBlue,
      emissiveIntensity: 0.35,
      roughness: 0.4,
      metalness: 0.5,
    })
  );
  const beaconRedMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color("#f43f5e").multiplyScalar(1.95),
      toneMapped: false,
    })
  );
  const beaconBlueMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(THEME_COLORS.neonBlueBright).multiplyScalar(1.85),
      toneMapped: false,
    })
  );

  // 1. Concrete Pad Apron & Sloped Ramp
  const apron = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(58, 0.5, 48)), concreteMat);
  apron.position.set(0, 0.25, 0);
  apron.renderOrder = 6;
  group.add(apron);

  // Subtle Sapphire perimeter stripe on launch pad apron
  const padBorderGeo = trackGeom(new THREE.BoxGeometry(58.4, 0.14, 0.55));
  for (const sz of [-23.8, 23.8]) {
    const strip = new THREE.Mesh(padBorderGeo, accentMat);
    strip.position.set(0, 0.52, sz);
    group.add(strip);
  }

  // 2. Elevated Launch Mount Deck & Flame Trench
  const trenchFloor = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(10, 0.25, 30)), darkConcreteMat);
  trenchFloor.position.set(0, 0.56, 0);
  group.add(trenchFloor);

  for (const sx of [-7.5, 7.5]) {
    const wall = new THREE.Mesh(trackGeom(new THREE.BoxGeometry(5.5, 3.2, 24)), concreteMat);
    wall.position.set(sx, 2.0, 0);
    group.add(wall);
  }

  // Launch ring steel collar + 4 hold-down clamps right around the booster base (y = 0.4..3.5m)
  const mountRing = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(4.6, 5.2, 0.85, 24, 1, true)),
    darkSteelMat
  );
  mountRing.position.set(0, 0.85, 0);
  group.add(mountRing);

  const clampGeo = trackGeom(new THREE.BoxGeometry(0.95, 2.1, 0.85));
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const clamp = new THREE.Mesh(clampGeo, steelMat);
    clamp.position.set(Math.cos(a) * 3.05, 1.35, Math.sin(a) * 3.05);
    clamp.rotation.y = -a;
    group.add(clamp);
  }

  // 3. 58 m Tall Lattice Strongback / Transporter-Erector Umbilical Tower (pivots back at liftoff!)
  const strongbackPivot = new THREE.Group();
  // Positioned 6.8 m West (-X) of the booster centerline so it frames cleanly beside the rocket
  strongbackPivot.position.set(-6.8, 0.5, 0);
  group.add(strongbackPivot);

  const towerH = 58.0;
  const colW = 3.2;
  const colD = 3.2;
  const columnGeo = trackGeom(new THREE.CylinderGeometry(0.24, 0.28, towerH, 8));
  const corners: ReadonlyArray<readonly [number, number]> = [
    [-colW * 0.5, -colD * 0.5],
    [colW * 0.5, -colD * 0.5],
    [-colW * 0.5, colD * 0.5],
    [colW * 0.5, colD * 0.5],
  ];
  for (const [cx, cz] of corners) {
    const col = new THREE.Mesh(columnGeo, steelMat);
    col.position.set(cx, towerH * 0.5, cz);
    strongbackPivot.add(col);
  }

  // Horizontal truss floors + diagonal X-bracing every 5.8 m
  const bayCount = 10;
  const bayH = towerH / bayCount;
  const barXGeo = trackGeom(new THREE.BoxGeometry(colW, 0.18, 0.18));
  const barZGeo = trackGeom(new THREE.BoxGeometry(0.18, 0.18, colD));
  const diagLen = Math.hypot(colW, bayH);
  const diagGeo = trackGeom(new THREE.BoxGeometry(0.14, diagLen, 0.14));
  const diagAng = Math.atan2(colW, bayH);

  for (let b = 0; b <= bayCount; b++) {
    const y = b * bayH;
    for (const sz of [-colD * 0.5, colD * 0.5]) {
      const hx = new THREE.Mesh(barXGeo, darkSteelMat);
      hx.position.set(0, y, sz);
      strongbackPivot.add(hx);
    }
    for (const sx of [-colW * 0.5, colW * 0.5]) {
      const hz = new THREE.Mesh(barZGeo, darkSteelMat);
      hz.position.set(sx, y, 0);
      strongbackPivot.add(hz);
    }
    if (b < bayCount) {
      const yMid = y + bayH * 0.5;
      const sign = b % 2 === 0 ? 1 : -1;
      for (const sz of [-colD * 0.5, colD * 0.5]) {
        const d = new THREE.Mesh(diagGeo, steelMat);
        d.position.set(0, yMid, sz);
        d.rotation.z = sign * diagAng;
        strongbackPivot.add(d);
      }
      for (const sx of [-colW * 0.5, colW * 0.5]) {
        const d = new THREE.Mesh(diagGeo, steelMat);
        d.position.set(sx, yMid, 0);
        d.rotation.x = sign * diagAng;
        strongbackPivot.add(d);
      }
    }
  }

  // Upper umbilical swing arms & Stage 2 cryogenic cradle reaching toward the rocket (+X)
  const cradleArmGeo = trackGeom(new THREE.BoxGeometry(4.4, 0.45, 0.55));
  for (const armY of [22.0, 42.5, 53.5]) {
    for (const az of [-1.25, 1.25]) {
      const arm = new THREE.Mesh(cradleArmGeo, darkSteelMat);
      arm.position.set(colW * 0.5 + 2.1, armY, az);
      strongbackPivot.add(arm);
    }
    const clampBar = new THREE.Mesh(
      trackGeom(new THREE.BoxGeometry(0.42, 0.6, 3.0)),
      accentMat
    );
    clampBar.position.set(colW * 0.5 + 4.2, armY, 0);
    strongbackPivot.add(clampBar);
  }

  // Top tower telemetry mast + aviation warning beacon
  const topMast = new THREE.Mesh(trackGeom(new THREE.CylinderGeometry(0.08, 0.14, 5.5, 8)), steelMat);
  topMast.position.set(0, towerH + 2.75, 0);
  strongbackPivot.add(topMast);

  const topBeacon = new THREE.Mesh(trackGeom(new THREE.SphereGeometry(0.42, 10, 10)), beaconRedMat);
  topBeacon.position.set(0, towerH + 5.6, 0);
  strongbackPivot.add(topBeacon);

  // 4. Four Corner Lightning Protection Masts around the Launch Complex
  const mastH = 66.0;
  const mastGeo = trackGeom(new THREE.CylinderGeometry(0.14, 0.48, mastH, 10));
  const mastBaseGeo = trackGeom(new THREE.BoxGeometry(2.6, 1.4, 2.6));
  const mastBeaconGeo = trackGeom(new THREE.SphereGeometry(0.36, 8, 8));
  const mastOffsets: ReadonlyArray<readonly [number, number]> = [
    [-25, -20],
    [25, -20],
    [-25, 20],
    [25, 20],
  ];
  for (const [mx, mz] of mastOffsets) {
    const base = new THREE.Mesh(mastBaseGeo, concreteMat);
    base.position.set(mx, 0.7, mz);
    group.add(base);

    const mast = new THREE.Mesh(mastGeo, darkSteelMat);
    mast.position.set(mx, mastH * 0.5, mz);
    group.add(mast);

    const bcn = new THREE.Mesh(mastBeaconGeo, beaconBlueMat);
    bcn.position.set(mx, mastH + 0.3, mz);
    group.add(bcn);
  }

  return {
    group,
    update: (retractFrac: number, timeS: number) => {
      const clamped = Math.max(0, Math.min(1, retractFrac));
      // Smoothly tilt the Strongback umbilical tower 18° backward away from the ascending booster
      strongbackPivot.rotation.z = clamped * (18.0 * Math.PI) / 180.0;
      const blink = Math.sin(timeS * 3.8) > -0.15;
      topBeacon.visible = blink;
    },
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
