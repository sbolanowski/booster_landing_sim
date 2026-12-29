import * as THREE from "three";

export interface FalconLegAssembly {
  legMount: THREE.Group;
  legHinge: THREE.Group;
  footMat: THREE.MeshStandardMaterial;
  /** Update live telescoping pneumatic piston kinematics for the given hinge angle (rad). */
  updateKinematics: (legAngleRad: number) => void;
}

/**
 * Build a Falcon 9 Block 5 cast-titanium open-lattice Grid Fin with:
 * - Cylindrical titanium actuator pod & spindle mount on the interstage
 * - Tapered hexagonal outer perimeter rim
 * - True see-through 45° criss-cross diagonal titanium waffle vanes
 * - Subtle serrated wave-drag teeth along the outer tip
 */
export function buildTitaniumGridFin(
  finSpan: number,
  finChord: number,
  titaniumMat: THREE.Material,
  darkTitaniumMat: THREE.Material
): THREE.Group {
  const finHinge = new THREE.Group();
  const depth = 0.21; // Aerodynamic cell depth along rocket axis (Y)
  const rootX = 0.14;
  const wallT = 0.032;

  // Actuator housing collar & titanium spindle hub
  const spindle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 0.26, 16),
    darkTitaniumMat
  );
  spindle.rotation.z = Math.PI / 2;
  spindle.position.x = 0.06;
  finHinge.add(spindle);

  const hubPod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.19, 0.22, 0.22, 16),
    darkTitaniumMat
  );
  hubPod.position.set(0.01, 0, 0);
  finHinge.add(hubPod);

  // Tapered Block 5 outer contour vertices in local (X=span outward, Z=chord) plane
  const x0 = rootX;
  const xMid = rootX + finSpan * 0.62;
  const xTip = rootX + finSpan;
  const zRoot = finChord * 0.42;
  const zWide = finChord * 0.52;
  const zTip = finChord * 0.28;

  const contour: ReadonlyArray<readonly [number, number]> = [
    [x0, -zRoot],
    [xMid, -zWide],
    [xTip, -zTip],
    [xTip, zTip],
    [xMid, zWide],
    [x0, zRoot],
  ];

  // Outer perimeter titanium rim segments
  for (let i = 0; i < contour.length; i++) {
    const [ax, az] = contour[i];
    const [bx, bz] = contour[(i + 1) % contour.length];
    const dx = bx - ax;
    const dz = bz - az;
    const segLen = Math.hypot(dx, dz);
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(segLen + wallT * 0.5, depth, wallT * 1.45),
      titaniumMat
    );
    bar.position.set((ax + bx) * 0.5, 0, (az + bz) * 0.5);
    bar.rotation.y = -Math.atan2(dz, dx);
    finHinge.add(bar);
  }

  // Helper: half-width zMax(x) inside tapered hexagonal contour
  const halfWidthAtX = (x: number): number => {
    if (x <= x0 || x >= xTip) return 0;
    if (x <= xMid) {
      const f = (x - x0) / Math.max(1e-4, xMid - x0);
      return zRoot + f * (zWide - zRoot);
    }
    const f = (x - xMid) / Math.max(1e-4, xTip - xMid);
    return zWide + f * (zTip - zWide);
  };

  // True see-through 45° diagonal waffle vanes (+45° and -45° clipped to contour)
  const vaneSpacing = 0.22;
  const sampleStep = 0.03;
  for (const slope of [1, -1] as const) {
    for (let offset = -1.6; offset <= 2.4; offset += vaneSpacing) {
      // Line: z = slope * (x - rootX) + offset
      let xStart: number | null = null;
      let xEnd: number | null = null;
      for (let x = x0 + 0.02; x <= xTip - 0.02; x += sampleStep) {
        const z = slope * (x - rootX) + offset;
        const limit = halfWidthAtX(x) - 0.02;
        if (Math.abs(z) <= limit) {
          if (xStart === null) xStart = x;
          xEnd = x;
        }
      }
      if (xStart !== null && xEnd !== null && xEnd - xStart > 0.09) {
        const zStart = slope * (xStart - rootX) + offset;
        const zEnd = slope * (xEnd - rootX) + offset;
        const len = Math.hypot(xEnd - xStart, zEnd - zStart);
        const vane = new THREE.Mesh(
          new THREE.BoxGeometry(len, depth * 0.92, wallT * 0.85),
          titaniumMat
        );
        vane.position.set((xStart + xEnd) * 0.5, 0, (zStart + zEnd) * 0.5);
        vane.rotation.y = -Math.atan2(zEnd - zStart, xEnd - xStart);
        finHinge.add(vane);
      }
    }
  }

  // Characteristic Block 5 serrated wave-drag teeth along outer tip edge
  const toothCount = 4;
  for (let i = 0; i < toothCount; i++) {
    const f = (i + 0.5) / toothCount;
    const tz = -zTip * 0.78 + f * (zTip * 1.56);
    const tooth = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.13, 4),
      darkTitaniumMat
    );
    tooth.rotation.z = -Math.PI / 2;
    tooth.position.set(xTip + 0.055, 0, tz);
    finHinge.add(tooth);
  }

  return finHinge;
}

/**
 * Build one Falcon 9 Block 5 A-Frame carbon-fiber Landing Leg with:
 * - Sculpted wide-base aerodynamic A-frame shell with central triangular weight-saving cutout
 * - Twin lower hinge clevis brackets at the Octaweb
 * - Live telescoping upper pneumatic/hydraulic strut (matte carbon outer cylinder +
 *   gleaming chrome/titanium inner rod extending from upper fuselage collar to leg tip!)
 */
export function buildFalconLandingLeg(
  azimuthRad: number,
  hingeR: number,
  hingeY: number,
  legLen: number,
  footR: number,
  carbonMat: THREE.Material,
  darkAlloyMat: THREE.Material,
  chromeMat: THREE.Material
): FalconLegAssembly {
  const legMount = new THREE.Group();
  legMount.position.set(hingeR * Math.cos(azimuthRad), hingeY, -hingeR * Math.sin(azimuthRad));
  legMount.rotation.y = azimuthRad;

  const legHinge = new THREE.Group();

  // 1. Sculpted Falcon 9 A-Frame Aerodynamic Blade (extruded along radial X axis)
  //    In Shape coords: X_s = local Z (tangential width), Y_s = local Y (downward along leg)
  const baseHalfW = 0.78;
  const midHalfW = 0.44;
  const tipHalfW = 0.17;

  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-baseHalfW, 0.08);
  bladeShape.lineTo(-midHalfW, -legLen * 0.46);
  bladeShape.lineTo(-tipHalfW, -legLen * 0.94);
  bladeShape.quadraticCurveTo(0, -legLen - 0.18, tipHalfW, -legLen * 0.94);
  bladeShape.lineTo(midHalfW, -legLen * 0.46);
  bladeShape.lineTo(baseHalfW, 0.08);
  bladeShape.lineTo(baseHalfW * 0.62, 0.08);
  bladeShape.lineTo(0, -legLen * 0.18);
  bladeShape.lineTo(-baseHalfW * 0.62, 0.08);
  bladeShape.closePath();

  // Iconic central triangular A-frame cutout opening near upper/mid leg
  const cutoutHole = new THREE.Path();
  cutoutHole.moveTo(-baseHalfW * 0.42, -legLen * 0.06);
  cutoutHole.lineTo(0, -legLen * 0.42);
  cutoutHole.lineTo(baseHalfW * 0.42, -legLen * 0.06);
  cutoutHole.closePath();
  bladeShape.holes.push(cutoutHole);

  const bladeGeom = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  // Rotate so Shape X -> local Z (tangential), Shape Y -> local Y (along leg), Extrude Z -> local X (radial)
  bladeGeom.rotateY(Math.PI / 2);
  bladeGeom.translate(-0.04, 0, 0);

  const bladeMesh = new THREE.Mesh(bladeGeom, carbonMat);
  legHinge.add(bladeMesh);

  // Structural twin A-frame tubular spars flanking the cutout
  for (const side of [-1, 1] as const) {
    const sparStart = new THREE.Vector3(0.02, 0.0, side * (baseHalfW * 0.84));
    const sparEnd = new THREE.Vector3(0.04, -legLen * 0.93, side * (tipHalfW * 0.55));
    const sparVec = new THREE.Vector3().subVectors(sparEnd, sparStart);
    const sparLen = sparVec.length();
    const spar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.075, 0.11, sparLen, 10),
      darkAlloyMat
    );
    spar.position.copy(sparStart).addScaledVector(sparVec, 0.5);
    spar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), sparVec.clone().normalize());
    legHinge.add(spar);

    // Lower Octaweb hinge clevis bracket
    const clevis = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.18, 12),
      darkAlloyMat
    );
    clevis.rotation.x = Math.PI / 2;
    clevis.position.set(0.0, 0.02, side * (baseHalfW * 0.82));
    legHinge.add(clevis);
  }

  // Footpad skid / tip shoe (illuminates subtle Neon Blue on ground contact)
  const footMat = new THREE.MeshStandardMaterial({
    color: "#334155",
    emissive: "#000000",
    emissiveIntensity: 0.65,
    roughness: 0.42,
    metalness: 0.45,
  });
  const footSkid = new THREE.Mesh(
    new THREE.CylinderGeometry(footR * 0.72, footR * 0.92, 0.14, 16),
    footMat
  );
  footSkid.position.set(0.05, -legLen, 0);
  legHinge.add(footSkid);

  // Piston clevis knuckle near the outer tip of the leg
  const tipKnuckle = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 12, 10),
    darkAlloyMat
  );
  tipKnuckle.position.set(-0.08, -legLen * 0.86, 0);
  legHinge.add(tipKnuckle);

  legMount.add(legHinge);

  // 2. Upper Fuselage Pneumatic Piston Ball-Joint Collar (higher up on white tank wall!)
  const upperMountY = Math.min(legLen * 0.92, 6.9);
  const upperMountPos = new THREE.Vector3(0.04, upperMountY, 0);

  const upperCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.18, 0.22, 14),
    darkAlloyMat
  );
  upperCollar.rotation.z = Math.PI / 2;
  upperCollar.position.copy(upperMountPos);
  legMount.add(upperCollar);

  // Outer matte carbon-fiber upper pneumatic cylinder (unit height 1, pivot at base y = 0)
  const sleeveGeom = new THREE.CylinderGeometry(0.125, 0.115, 1.0, 14);
  sleeveGeom.translate(0, 0.5, 0);
  const upperSleeve = new THREE.Mesh(sleeveGeom, carbonMat);
  upperSleeve.position.copy(upperMountPos);
  legMount.add(upperSleeve);

  // Inner gleaming metallic chrome/titanium telescoping rod (unit height 1, pivot at base y = 0)
  const rodGeom = new THREE.CylinderGeometry(0.075, 0.082, 1.0, 14);
  rodGeom.translate(0, 0.5, 0);
  const innerRod = new THREE.Mesh(rodGeom, chromeMat);
  legMount.add(innerRod);

  // Reusable math vectors for zero-allocation 60/120 FPS telescoping kinematics
  const upAxis = new THREE.Vector3(0, 1, 0);
  const tipWorldInMount = new THREE.Vector3();
  const pistonVec = new THREE.Vector3();
  const pistonDir = new THREE.Vector3();
  const pistonQuat = new THREE.Quaternion();
  const knuckleLocalY = -legLen * 0.86;
  const knuckleLocalX = -0.08;
  const maxSleeveLen = Math.min(5.2, upperMountY * 0.78);

  const updateKinematics = (legAngleRad: number) => {
    legHinge.rotation.z = legAngleRad;
    // Transform tip knuckle (knuckleLocalX, knuckleLocalY, 0) by rotation.z = legAngleRad
    const c = Math.cos(legAngleRad);
    const s = Math.sin(legAngleRad);
    tipWorldInMount.set(
      knuckleLocalX * c - knuckleLocalY * s,
      knuckleLocalX * s + knuckleLocalY * c,
      0
    );

    pistonVec.subVectors(tipWorldInMount, upperMountPos);
    const dist = pistonVec.length();

    // Hide piston cleanly inside the aerodynamic fairing when stowed flush against hull
    if (dist < 0.85 || legAngleRad > Math.PI * 0.88) {
      upperSleeve.visible = false;
      innerRod.visible = false;
      return;
    }

    pistonDir.copy(pistonVec).divideScalar(dist);
    pistonQuat.setFromUnitVectors(upAxis, pistonDir);

    const sleeveLen = Math.min(maxSleeveLen, dist * 0.64);
    upperSleeve.visible = true;
    upperSleeve.position.copy(upperMountPos);
    upperSleeve.quaternion.copy(pistonQuat);
    upperSleeve.scale.set(1, sleeveLen, 1);

    const rodLen = Math.max(0.1, dist - sleeveLen + 0.15);
    innerRod.visible = true;
    innerRod.position
      .copy(upperMountPos)
      .addScaledVector(pistonDir, Math.max(0, sleeveLen - 0.15));
    innerRod.quaternion.copy(pistonQuat);
    innerRod.scale.set(1, rodLen, 1);
  };

  return { legMount, legHinge, footMat, updateKinematics };
}
