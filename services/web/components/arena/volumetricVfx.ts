import * as THREE from "three";

export interface VolumetricVfxTelemetry {
  dtS: number;
  simTimeS: number;
  aglM: number;
  mach: number;
  throttle: number;
  thrustKn: number;
  plasmaIndex: number;
  heatFluxKwpm2: number;
  sootIndex: number;
  prandtlGlauertIndex: number;
  rcsThrusters: readonly number[];
  isOverOcean: boolean;
  boosterWorldPos: THREE.Vector3;
  groundSurfaceY: number;
  boosterQuat: THREE.Quaternion;
  worldVelThree: THREE.Vector3;
  angVelBody: readonly [number, number, number];
}

export interface BoosterVolumetricVfx {
  /** Booster-local VFX group (RCS jets, Mach vapor cone, plasma bow shock, soot sleeve). */
  localGroup: THREE.Group;
  /** World-space GPU particle group (pad dust/steam/ocean spray + reentry plasma sparks). */
  worldGroup: THREE.Group;
  /** Advance all volumetric shaders & GPU particle systems each render frame. */
  update: (input: VolumetricVfxTelemetry) => void;
  /** Release all GPU geometries, materials, and procedural textures. */
  dispose: () => void;
}

/** Smooth Gaussian soft-puff particle texture for billowing smoke, N2 mist, spray & sparks. */
function createSoftPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const cx = size / 2;
    const grad = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
    grad.addColorStop(0.0, "rgba(255,255,255,1.0)");
    grad.addColorStop(0.28, "rgba(240,248,255,0.72)");
    grad.addColorStop(0.62, "rgba(200,224,255,0.22)");
    grad.addColorStop(1.0, "rgba(180,210,255,0.0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Procedural Falcon 9 RP-1 kerosene carbon-soot streak texture wrapping the white tank:
 * dense matte-charcoal soot along the lower octaweb/LOX bulkhead tapering upward in
 * organic aerodynamic vertical streaks toward the interstage.
 */
function createFalconSootTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const img = ctx.createImageData(w, h);
    const hash = (a: number, b: number) => {
      const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };

    for (let y = 0; y < h; y++) {
      // v = 0 at TOP of tank, v = 1 at BOTTOM of tank (octaweb end)
      const v = y / (h - 1);
      // Heavy soot near base (v > 0.35), tapering smoothly near upper LOX dome
      const baseVertical = Math.pow(Math.max(0, (v - 0.12) / 0.88), 1.55);

      for (let x = 0; x < w; x++) {
        const u = x / w;
        const ang = u * Math.PI * 2;
        // Seamless angular aerodynamic streak harmonics around the cylinder circumference
        const streak1 = 0.5 + 0.5 * Math.sin(ang * 7.0 + 0.4 + Math.sin(v * 6.0) * 0.4);
        const streak2 = 0.5 + 0.5 * Math.sin(ang * 19.0 - 1.2 + v * 3.0);
        const streak3 = 0.5 + 0.5 * Math.cos(ang * 37.0 + v * 9.0);
        const fineGrain = hash(Math.floor(x * 0.5), Math.floor(y * 0.35));

        const streakMod = 0.55 + 0.25 * streak1 + 0.14 * streak2 + 0.06 * streak3;
        const charBand = Math.exp(-Math.pow((v - 0.82) / 0.24, 2)) * 0.32;
        const alpha = Math.max(
          0,
          Math.min(0.95, (baseVertical * streakMod + charBand) * (0.86 + 0.14 * fineGrain))
        );

        // Warm dark-charcoal kerosene soot (#161311 -> #27221e)
        const warmTint = 16 + Math.round((1 - v) * 24 + fineGrain * 14);
        const idx = (y * w + x) * 4;
        img.data[idx] = warmTint + 6;
        img.data[idx + 1] = warmTint + 2;
        img.data[idx + 2] = Math.max(8, warmTint - 2);
        img.data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Build a custom Fresnel Prandtl-Glauert transonic Mach 1.0 vapor cone ShaderMaterial. */
function createPrandtlGlauertConeMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: { uIntensity: { value: number }; uTime: { value: number } };
} {
  const uniforms = {
    uIntensity: { value: 0.0 },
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
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <logdepthbuf_fragment>
        if (uIntensity <= 0.01) discard;
        // vUv.y = 1.0 at leading shock front (hugs fuselage), 0.0 at wide trailing vapor skirt
        float leadingShock = smoothstep(1.0, 0.80, vUv.y);
        float trailingFade = smoothstep(0.0, 0.72, vUv.y);
        float shockBand = leadingShock * trailingFade;
        // Wisps stream strictly backward along airflow (from vUv.y = 1 -> 0)
        float wisp1 = 0.76 + 0.24 * sin(vUv.x * 25.1327 + uTime * 6.0) * cos(vUv.y * 10.0 + uTime * 11.0);
        float wisp2 = 0.85 + 0.15 * sin(vUv.x * 43.982 - uTime * 4.5 + vUv.y * 7.0);
        float nLen = length(vNormalView);
        float vLen = length(vViewDir);
        vec3 nSafe = nLen > 1e-5 ? (vNormalView / nLen) : vec3(0.0, 0.0, 1.0);
        vec3 vSafe = vLen > 1e-5 ? (vViewDir / vLen) : vec3(0.0, 0.0, 1.0);
        float ndv = clamp(abs(dot(nSafe, vSafe)), 0.0, 1.0);
        float edgeSoft = pow(max(1.0 - ndv, 1e-4), 0.55) * 0.65 + 0.35;
        // Dense bright white condensation lip right behind the shock, feathering smoothly aft
        float lipBoost = 1.0 + 0.45 * smoothstep(0.45, 0.84, vUv.y) * leadingShock;
        float alpha = clamp(shockBand * wisp1 * wisp2 * edgeSoft * lipBoost * uIntensity * 0.68, 0.0, 0.76);
        vec3 vaporCol = mix(vec3(0.78, 0.89, 1.0), vec3(0.98, 0.99, 1.0), smoothstep(0.2, 0.85, vUv.y));
        gl_FragColor = vec4(vaporCol, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  return { material, uniforms };
}

/** Build an enveloping reentry plasma bow-shock ShaderMaterial (amber core + violet ionization edge). */
function createPlasmaBowShockMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: { uPlasma: { value: number }; uTime: { value: number } };
} {
  const uniforms = {
    uPlasma: { value: 0.0 },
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
      uniform float uPlasma;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <logdepthbuf_fragment>
        if (uPlasma <= 0.01) discard;
        float pBoost = pow(max(clamp(uPlasma, 0.0, 1.0), 1e-4), 0.72);
        float nLen = length(vNormalView);
        float vLen = length(vViewDir);
        vec3 nSafe = nLen > 1e-5 ? (vNormalView / nLen) : vec3(0.0, 0.0, 1.0);
        vec3 vSafe = vLen > 1e-5 ? (vViewDir / vLen) : vec3(0.0, 0.0, 1.0);
        float ndv = clamp(abs(dot(nSafe, vSafe)), 0.0, 1.0);
        float fresnel = pow(max(1.0 - ndv, 1e-4), 1.35);
        float flicker = 0.86 + 0.14 * sin(vUv.x * 18.85 + uTime * 24.0) * sin(vUv.y * 14.0 - uTime * 21.0);
        // Fiery white-vermilion stagnation core -> bright incandescent crimson-red wake envelope
        float wakeGrad = clamp(vUv.y, 0.0, 1.0);
        vec3 coreCol = vec3(1.0, 0.44, 0.18);
        vec3 redCol = vec3(1.0, 0.12, 0.07);
        vec3 ionCol = vec3(0.98, 0.06, 0.18);
        vec3 col = mix(coreCol, redCol, smoothstep(0.05, 0.40, wakeGrad));
        col = mix(col, ionCol, smoothstep(0.45, 0.92, wakeGrad));
        // Over-bright additive radiance for vivid fiery reentry glow with silky feathered wake edge
        col = clamp(col * 1.48, vec3(0.0), vec3(3.0));
        float topFeather = pow(max(smoothstep(1.0, 0.14, wakeGrad), 1e-4), 1.35) * smoothstep(1.0, 0.96, wakeGrad);
        float botFeather = smoothstep(0.0, 0.10, wakeGrad);
        float alpha = clamp((0.38 + 0.72 * fresnel) * topFeather * botFeather * flicker * pBoost * 0.96, 0.0, 0.96);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return { material, uniforms };
}

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Construct all volumetric 3D aerospace VFX for the Falcon 9 Digital Twin:
 * - 6 cold-gas N2 interstage RCS thruster jets
 * - Prandtl-Glauert Mach 1.0 vapor cone
 * - Enveloping reentry plasma bow shock + glowing incandescent spark stream
 * - Radial launch steam / concrete pad dust / ASDS Atlantic ocean spray cloud
 * - Progressive fuselage thermal carbon-soot accumulation overlay
 */
export function buildBoosterVolumetricVfx(params: {
  radius: number;
  baseY: number;
  octaTopY: number;
  tankH: number;
  interBotY: number;
  interH: number;
}): BoosterVolumetricVfx {
  const { radius, baseY, octaTopY, tankH, interBotY, interH } = params;

  const localGroup = new THREE.Group();
  const worldGroup = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  const puffTex = trackTex(createSoftPuffTexture());
  const sootTex = trackTex(createFalconSootTexture());

  // 1. Progressive Fuselage Thermal Soot Sleeve (clean white at liftoff -> charred after Entry Burn)
  const sootMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: sootTex,
      transparent: true,
      opacity: 0.0,
      roughness: 0.92,
      metalness: 0.04,
      depthWrite: false,
    })
  );
  const sootMesh = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(radius * 1.005, radius * 1.005, tankH, 36, 1, true)),
    sootMat
  );
  sootMesh.position.y = octaTopY + tankH / 2;
  sootMesh.renderOrder = 12;
  localGroup.add(sootMesh);

  // 2. 6 Cold-Gas White N2 Interstage RCS Plumes ([+pitch, -pitch, +yaw, -yaw, +roll, -roll])
  const rcsY = interBotY + interH * 0.68;
  const rcsJetLen = 4.6;
  const rcsCoreGeom = trackGeom(new THREE.ConeGeometry(0.46, rcsJetLen, 14, 1, true));
  rcsCoreGeom.rotateX(Math.PI);
  rcsCoreGeom.translate(0, -rcsJetLen / 2, 0);

  const rcsMistGeom = trackGeom(new THREE.ConeGeometry(0.95, rcsJetLen * 1.25, 14, 1, true));
  rcsMistGeom.rotateX(Math.PI);
  rcsMistGeom.translate(0, -(rcsJetLen * 1.25) / 2, 0);

  // Mount positions & nozzle exhaust directions in Three.js Booster Local frame (Y=up, X=East, Z=-North)
  const rcsConfigs: ReadonlyArray<{
    pos: [number, number, number];
    dir: [number, number, number];
  }> = [
    { pos: [radius * 1.03, rcsY, 0], dir: [1, 0.12, 0] }, // +pitch (+X exhaust)
    { pos: [-radius * 1.03, rcsY, 0], dir: [-1, 0.12, 0] }, // -pitch (-X exhaust)
    { pos: [0, rcsY, radius * 1.03], dir: [0, 0.12, 1] }, // +yaw (+Z exhaust)
    { pos: [0, rcsY, -radius * 1.03], dir: [0, 0.12, -1] }, // -yaw (-Z exhaust)
    { pos: [radius * 1.02, rcsY - 0.55, 0.3], dir: [0.15, 0, 1] }, // +roll tangential
    { pos: [-radius * 1.02, rcsY - 0.55, -0.3], dir: [-0.15, 0, -1] }, // -roll tangential
  ];

  const rcsPlumes: Array<{
    pivot: THREE.Group;
    coreMat: THREE.MeshBasicMaterial;
    mistMat: THREE.MeshBasicMaterial;
  }> = [];

  const downAxis = new THREE.Vector3(0, -1, 0);
  for (const cfg of rcsConfigs) {
    const pivot = new THREE.Group();
    pivot.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
    const dirVec = new THREE.Vector3(cfg.dir[0], cfg.dir[1], cfg.dir[2]).normalize();
    pivot.quaternion.setFromUnitVectors(downAxis, dirVec);

    const coreMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: "#f8fafc",
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const mistMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: "#bae6fd",
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const coreMesh = new THREE.Mesh(rcsCoreGeom, coreMat);
    coreMesh.renderOrder = 17;
    coreMesh.frustumCulled = false;
    const mistMesh = new THREE.Mesh(rcsMistGeom, mistMat);
    mistMesh.renderOrder = 16;
    mistMesh.frustumCulled = false;
    pivot.add(coreMesh, mistMesh);
    pivot.visible = false;
    localGroup.add(pivot);
    rcsPlumes.push({ pivot, coreMat, mistMat });
  }

  // 3. Prandtl-Glauert Mach 1.0 Transonic Vapor Condensation Collar (open frustum hugging hull!)
  //    Local +Y = leading shock edge (radius ~1.04*R), Local -Y = wide trailing skirt (3.85*R).
  //    Dynamically rotates 180 deg into true 3D motion direction (nose-first ascent vs engines-first reentry).
  const pgShader = createPrandtlGlauertConeMaterial();
  trackMat(pgShader.material);
  const pgConeMesh = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(radius * 1.04, radius * 3.85, 11.5, 48, 1, true)),
    pgShader.material
  );
  pgConeMesh.position.y = interBotY - 3.0;
  pgConeMesh.renderOrder = 15;
  pgConeMesh.frustumCulled = false;
  pgConeMesh.visible = false;
  localGroup.add(pgConeMesh);

  // 4. Enveloping Bright Crimson-Red Reentry Plasma Bow-Shock Glow Shell
  const plasmaShader = createPlasmaBowShockMaterial();
  trackMat(plasmaShader.material);
  const plasmaBowMesh = new THREE.Mesh(
    trackGeom(new THREE.CylinderGeometry(radius * 2.8, radius * 1.72, 24.5, 36, 1, true)),
    plasmaShader.material
  );
  plasmaBowMesh.position.y = baseY + 10.5;
  plasmaBowMesh.renderOrder = 14;
  plasmaBowMesh.frustumCulled = false;
  plasmaBowMesh.visible = false;
  localGroup.add(plasmaBowMesh);

  // 5. World-Space Ground Impingement Steam / Pad Dust / Ocean Spray GPU Particle Cloud
  const DUST_COUNT = 220;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustColors = new Float32Array(DUST_COUNT * 3);
  const dustSlots: ParticleSlot[] = Array.from({ length: DUST_COUNT }, () => ({
    active: false,
    age: 0,
    life: 1,
    x: 0,
    y: -99999,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    r: 0.85,
    g: 0.9,
    b: 0.95,
  }));
  const dustGeom = trackGeom(new THREE.BufferGeometry());
  dustGeom.setAttribute("position", new THREE.BufferAttribute(dustPositions, 3));
  dustGeom.setAttribute("color", new THREE.BufferAttribute(dustColors, 3));
  const dustMat = trackMat(
    new THREE.PointsMaterial({
      size: 9.5,
      map: puffTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      sizeAttenuation: true,
    })
  );
  const dustPoints = new THREE.Points(dustGeom, dustMat);
  dustPoints.renderOrder = 16;
  dustPoints.frustumCulled = false;
  worldGroup.add(dustPoints);

  // 6. World-Space Reentry Plasma Incandescent Sparks Stream
  const SPARK_COUNT = 140;
  const sparkPositions = new Float32Array(SPARK_COUNT * 3);
  const sparkColors = new Float32Array(SPARK_COUNT * 3);
  const sparkSlots: ParticleSlot[] = Array.from({ length: SPARK_COUNT }, () => ({
    active: false,
    age: 0,
    life: 0.6,
    x: 0,
    y: -99999,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    r: 1.0,
    g: 0.55,
    b: 0.15,
  }));
  const sparkGeom = trackGeom(new THREE.BufferGeometry());
  sparkGeom.setAttribute("position", new THREE.BufferAttribute(sparkPositions, 3));
  sparkGeom.setAttribute("color", new THREE.BufferAttribute(sparkColors, 3));
  const sparkMat = trackMat(
    new THREE.PointsMaterial({
      size: 4.6,
      map: puffTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    })
  );
  const sparkPoints = new THREE.Points(sparkGeom, sparkMat);
  sparkPoints.renderOrder = 17;
  sparkPoints.frustumCulled = false;
  worldGroup.add(sparkPoints);

  let dustCursor = 0;
  let sparkCursor = 0;
  let dustSpawnAccum = 0;
  let sparkSpawnAccum = 0;
  let smoothSoot = 0;
  let timeAccum = 0;
  const tmpUp = new THREE.Vector3();
  const tmpRight = new THREE.Vector3();
  const tmpFwd = new THREE.Vector3();
  const tmpInvQuat = new THREE.Quaternion();
  const tmpLocalVel = new THREE.Vector3();
  const UP_Y = new THREE.Vector3(0, 1, 0);
  const X_AXIS = new THREE.Vector3(1, 0, 0);

  return {
    localGroup,
    worldGroup,
    update: (input: VolumetricVfxTelemetry) => {
      const dt = Math.min(0.05, Math.max(0.001, input.dtS));
      timeAccum += dt;

      // A) Progressive Fuselage Soot (uses telemetry soot_index cleanly with smooth transition)
      const targetSoot = Math.max(0, Math.min(1, input.sootIndex));
      smoothSoot += (targetSoot - smoothSoot) * Math.min(1, dt * 6.0);
      sootMat.opacity = smoothSoot * 0.90;
      sootMesh.visible = smoothSoot > 0.01;

      // B) Cold-Gas White N2 RCS Jets (real telemetry + fallback inference during flips)
      const rcs = input.rcsThrusters;
      const hasTelemetryRcs = rcs.some((v) => v > 0.03);
      const wx = input.angVelBody[0];
      const wy = input.angVelBody[1];
      const wz = input.angVelBody[2];
      const flipInf = input.aglM > 1500 && input.throttle < 0.08 ? 1.0 : 0.0;

      const vals: readonly number[] = hasTelemetryRcs
        ? [rcs[0] ?? 0, rcs[1] ?? 0, rcs[2] ?? 0, rcs[3] ?? 0, rcs[4] ?? 0, rcs[5] ?? 0]
        : [
            flipInf * Math.min(1, Math.max(0, wy * 2.2)),
            flipInf * Math.min(1, Math.max(0, -wy * 2.2)),
            flipInf * Math.min(1, Math.max(0, wx * 2.2)),
            flipInf * Math.min(1, Math.max(0, -wx * 2.2)),
            flipInf * Math.min(1, Math.max(0, wz * 2.5)),
            flipInf * Math.min(1, Math.max(0, -wz * 2.5)),
          ];

      for (let i = 0; i < 6; i++) {
        const intensity = Math.max(0, Math.min(1, vals[i]));
        const p = rcsPlumes[i];
        if (intensity > 0.04) {
          p.pivot.visible = true;
          const pulse = 0.86 + 0.24 * Math.sin(timeAccum * 46.0 + i * 2.1);
          const lenScale = (0.42 + 0.92 * intensity) * pulse;
          const radScale = 0.65 + 0.55 * intensity;
          p.pivot.scale.set(radScale, lenScale, radScale);
          p.coreMat.opacity = Math.min(0.88, 0.25 + 0.62 * intensity);
          p.mistMat.opacity = Math.min(0.36, 0.10 + 0.26 * intensity);
        } else {
          p.pivot.visible = false;
        }
      }

      // C) Prandtl-Glauert Mach 1.0 Vapor Cone — aligned strictly along true 3D motion vector!
      //    Ascent (nose-first, localVel.y > 0): shock collar at upper tank flaring downward.
      //    Reentry (engines-first, localVel.y < 0): flips 180 deg, collar at lower octaweb flaring upward!
      let pgVal = input.prandtlGlauertIndex;
      if (pgVal <= 0.01 && input.aglM < 18_000 && input.mach > 0.88 && input.mach < 1.14) {
        const dm = (input.mach - 1.0) / 0.055;
        pgVal = Math.exp(-0.5 * dm * dm) * Math.exp(-input.aglM / 7500);
      }
      pgShader.uniforms.uIntensity.value = pgVal;
      pgShader.uniforms.uTime.value = timeAccum;
      if (pgVal > 0.02) {
        const vSpd = input.worldVelThree.length();
        if (vSpd > 10.0) {
          tmpInvQuat.copy(input.boosterQuat).invert();
          tmpLocalVel.copy(input.worldVelThree).applyQuaternion(tmpInvQuat).normalize();
          if (tmpLocalVel.y < -0.999) {
            pgConeMesh.quaternion.setFromAxisAngle(X_AXIS, Math.PI);
          } else {
            pgConeMesh.quaternion.setFromUnitVectors(UP_Y, tmpLocalVel);
          }
          // Slide collar cleanly to the leading aerodynamic shoulder (octaweb in reentry, upper tank in ascent)
          const leadFrac = 0.5 * (tmpLocalVel.y + 1.0);
          pgConeMesh.position.y =
            octaTopY + 5.5 + leadFrac * (interBotY - 3.0 - (octaTopY + 5.5));
        }
        pgConeMesh.visible = true;
      } else {
        pgConeMesh.visible = false;
      }

      // D) Enveloping Bright Red Reentry Plasma Bow Shock + Glowing Spark Stream
      //    Combine normalized plasmaIndex with convective heat flux (>18 kW/m2) for vivid red glow
      const heatGlow = Math.max(0, Math.min(1, (input.heatFluxKwpm2 - 18.0) / 85.0));
      const pEff = Math.max(input.plasmaIndex, heatGlow * 0.85);
      plasmaShader.uniforms.uPlasma.value = pEff;
      plasmaShader.uniforms.uTime.value = timeAccum;
      plasmaBowMesh.visible = pEff > 0.015;

      // E) World-Space Radial Ground Dust / Launch Steam / Ocean Spray Cloud
      const groundProximity = Math.max(0, 1.0 - input.aglM / 55.0);
      const exhaustImpingement =
        input.throttle > 0.05 && groundProximity > 0.01 ? input.throttle * groundProximity : 0.0;

      if (exhaustImpingement > 0.02) {
        dustSpawnAccum += exhaustImpingement * 125.0 * dt;
        const countToSpawn = Math.min(12, Math.floor(dustSpawnAccum));
        dustSpawnAccum -= countToSpawn;
        for (let k = 0; k < countToSpawn; k++) {
          const slot = dustSlots[dustCursor];
          dustCursor = (dustCursor + 1) % DUST_COUNT;
          const ang = Math.random() * Math.PI * 2;
          const radialSpd = (14.0 + Math.random() * 28.0) * (0.45 + 0.75 * exhaustImpingement);
          const initR = 1.8 + Math.random() * 3.5;
          slot.active = true;
          slot.age = 0;
          slot.life = 0.85 + Math.random() * 1.15;
          slot.x = input.boosterWorldPos.x + Math.cos(ang) * initR;
          slot.y = input.groundSurfaceY + 0.8 + Math.random() * 1.4;
          slot.z = input.boosterWorldPos.z + Math.sin(ang) * initR;
          slot.vx = Math.cos(ang) * radialSpd;
          slot.vy = 2.5 + Math.random() * 6.5 * exhaustImpingement;
          slot.vz = Math.sin(ang) * radialSpd;
          if (input.isOverOcean) {
            // Cool blue-white Atlantic sea spray & vapor steam
            slot.r = 0.72 + Math.random() * 0.18;
            slot.g = 0.86 + Math.random() * 0.12;
            slot.b = 0.96 + Math.random() * 0.04;
          } else {
            // Warm Cape Canaveral launch steam & concrete dust with subtle flame bounce
            const warm = Math.random() * 0.16;
            slot.r = 0.82 + warm;
            slot.g = 0.80 + warm * 0.5;
            slot.b = 0.76;
          }
        }
      }

      let anyDustActive = false;
      for (let i = 0; i < DUST_COUNT; i++) {
        const s = dustSlots[i];
        if (!s.active) {
          dustPositions[i * 3 + 1] = -999999;
          dustColors[i * 3] = 0;
          dustColors[i * 3 + 1] = 0;
          dustColors[i * 3 + 2] = 0;
          continue;
        }
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          dustPositions[i * 3 + 1] = -999999;
          continue;
        }
        anyDustActive = true;
        const drag = Math.exp(-1.55 * dt);
        s.vx *= drag;
        s.vz *= drag;
        s.vy = s.vy * drag + 1.8 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        const fade = Math.sin((1.0 - s.age / s.life) * Math.PI * 0.5);
        dustPositions[i * 3] = s.x;
        dustPositions[i * 3 + 1] = s.y;
        dustPositions[i * 3 + 2] = s.z;
        dustColors[i * 3] = s.r * fade;
        dustColors[i * 3 + 1] = s.g * fade;
        dustColors[i * 3 + 2] = s.b * fade;
      }
      dustPoints.visible = anyDustActive;
      if (anyDustActive) {
        (dustGeom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        (dustGeom.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      }

      // F) World-Space Fiery Red Reentry Plasma Sparks Stream
      if (pEff > 0.04) {
        sparkSpawnAccum += pEff * 165.0 * dt;
        const spCount = Math.min(12, Math.floor(sparkSpawnAccum));
        sparkSpawnAccum -= spCount;
        tmpUp.set(0, 1, 0).applyQuaternion(input.boosterQuat).normalize();
        tmpRight.set(1, 0, 0).applyQuaternion(input.boosterQuat).normalize();
        tmpFwd.set(0, 0, 1).applyQuaternion(input.boosterQuat).normalize();

        for (let k = 0; k < spCount; k++) {
          const slot = sparkSlots[sparkCursor];
          sparkCursor = (sparkCursor + 1) % SPARK_COUNT;
          const ang = Math.random() * Math.PI * 2;
          const rOff = radius * (1.05 + Math.random() * 0.85);
          const ca = Math.cos(ang) * rOff;
          const sa = Math.sin(ang) * rOff;
          const wakeSpeed = 38.0 + Math.random() * 58.0;
          slot.active = true;
          slot.age = 0;
          slot.life = 0.28 + Math.random() * 0.48;
          slot.x =
            input.boosterWorldPos.x +
            tmpUp.x * (baseY + 2.0) +
            tmpRight.x * ca +
            tmpFwd.x * sa;
          slot.y =
            input.boosterWorldPos.y +
            tmpUp.y * (baseY + 2.0) +
            tmpRight.y * ca +
            tmpFwd.y * sa;
          slot.z =
            input.boosterWorldPos.z +
            tmpUp.z * (baseY + 2.0) +
            tmpRight.z * ca +
            tmpFwd.z * sa;
          slot.vx = tmpUp.x * wakeSpeed + (Math.random() - 0.5) * 14.0;
          slot.vy = tmpUp.y * wakeSpeed + (Math.random() - 0.5) * 14.0;
          slot.vz = tmpUp.z * wakeSpeed + (Math.random() - 0.5) * 14.0;
          const hot = Math.random();
          slot.r = 1.0;
          slot.g = 0.16 + hot * 0.36;
          slot.b = 0.05 + hot * 0.12;
        }
      }

      let anySparksActive = false;
      for (let i = 0; i < SPARK_COUNT; i++) {
        const s = sparkSlots[i];
        if (!s.active) {
          sparkPositions[i * 3 + 1] = -999999;
          continue;
        }
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          sparkPositions[i * 3 + 1] = -999999;
          continue;
        }
        anySparksActive = true;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        const fade = 1.0 - s.age / s.life;
        sparkPositions[i * 3] = s.x;
        sparkPositions[i * 3 + 1] = s.y;
        sparkPositions[i * 3 + 2] = s.z;
        sparkColors[i * 3] = s.r * fade;
        sparkColors[i * 3 + 1] = s.g * fade;
        sparkColors[i * 3 + 2] = s.b * fade;
      }
      sparkPoints.visible = anySparksActive;
      if (anySparksActive) {
        (sparkGeom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        (sparkGeom.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      }
    },
    dispose: () => {
      textures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
