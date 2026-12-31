import * as THREE from "three";

export interface MerlinPlumeUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: { value: number };
  uThrottle: { value: number };
  uVacBlend: { value: number };
  uOpacity: { value: number };
}

export interface MerlinPlumeShaderHandle {
  material: THREE.ShaderMaterial;
  uniforms: MerlinPlumeUniforms;
}

const PLUME_VERTEX_SHADER = `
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
`;

const SAFE_GLSL_HELPERS = `
  vec3 safeNorm(vec3 v) {
    float l = length(v);
    return l > 1e-5 ? (v / l) : vec3(0.0, 0.0, 1.0);
  }
  float safePow(float x, float e) {
    return pow(max(x, 1e-4), e);
  }
`;

/**
 * High-intensity Merlin 1D inner core shader featuring crisp animated Mach Shock Diamonds
 * at sea level / mid-altitude (`uVacBlend -> 0`) that smoothly dissolve into a wider
 * incandescent vacuum core above 35-70 km (`uVacBlend -> 1`).
 * Outputs HDR values (> 1.0) so selective bloom catches ONLY the incandescent core nodes.
 */
export function createMerlinCorePlumeShader(): MerlinPlumeShaderHandle {
  const uniforms: MerlinPlumeUniforms = {
    uTime: { value: 0.0 },
    uThrottle: { value: 0.0 },
    uVacBlend: { value: 0.0 },
    uOpacity: { value: 0.0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: PLUME_VERTEX_SHADER,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${SAFE_GLSL_HELPERS}
      uniform float uTime;
      uniform float uThrottle;
      uniform float uVacBlend;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <logdepthbuf_fragment>
        if (uOpacity <= 0.005) discard;

        // ConeGeometry rotated by PI: vUv.y = 0.0 at nozzle exit, 1.0 at far downstream tip
        float z = clamp(vUv.y, 0.0, 1.0);
        float ndv = clamp(abs(dot(safeNorm(vNormalView), safeNorm(vViewDir))), 0.0, 1.0);
        float radialSoft = safePow(ndv, 0.65);

        // Crisp standing Mach Shock Diamonds (5 luminous compression nodes at low altitude)
        float diamondWave = clamp(0.5 + 0.5 * cos(z * 28.274 - uTime * 24.0), 0.0, 1.0);
        float diamonds = safePow(diamondWave, 4.5) * (1.0 - 0.82 * uVacBlend);
        float diamondEnv = smoothstep(0.0, 0.06, z) * smoothstep(0.98, 0.14, z);

        // Hot throat collar right at nozzle exit + axial fade
        float exitHot = exp(-z * 5.5);
        float axialFade = safePow(1.0 - z, 1.15) * smoothstep(1.0, 0.96, z);
        float flicker = 0.92 + 0.08 * sin(uTime * 52.0 + z * 18.0 + vUv.x * 12.566);

        // Sea-level kerosene RP-1 white-gold -> high-altitude warm rose-gold
        vec3 baseCore = mix(vec3(1.55, 0.78, 0.24), vec3(1.35, 0.68, 0.42), uVacBlend);
        vec3 diamondCol = vec3(2.35, 2.15, 1.55); // HDR white-gold shock nodes for selective bloom
        vec3 col = clamp(
          baseCore + diamondCol * (diamonds * diamondEnv * 1.15 + exitHot * 0.75),
          vec3(0.0),
          vec3(4.0)
        );

        float alpha = (axialFade * 0.72 + diamonds * diamondEnv * 0.42 + exitHot * 0.35);
        alpha *= radialSoft * flicker * uOpacity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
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
 * Volumetric RP-1 Merlin 1D outer flame sheath with soft Fresnel edges, turbulent flame
 * streaks, subtle shock-node bleed, and altitude-dependent color shift.
 */
export function createMerlinOuterPlumeShader(): MerlinPlumeShaderHandle {
  const uniforms: MerlinPlumeUniforms = {
    uTime: { value: 0.0 },
    uThrottle: { value: 0.0 },
    uVacBlend: { value: 0.0 },
    uOpacity: { value: 0.0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: PLUME_VERTEX_SHADER,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${SAFE_GLSL_HELPERS}
      uniform float uTime;
      uniform float uThrottle;
      uniform float uVacBlend;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <logdepthbuf_fragment>
        if (uOpacity <= 0.005) discard;

        float z = clamp(vUv.y, 0.0, 1.0);
        float ndv = clamp(abs(dot(safeNorm(vNormalView), safeNorm(vViewDir))), 0.0, 1.0);
        float edgeSoft = safePow(ndv, 0.92);

        // Animated kerosene turbulent shear waves streaming downward
        float streak1 = 0.5 + 0.5 * sin(vUv.x * 18.85 + z * 10.0 - uTime * 30.0);
        float streak2 = 0.5 + 0.5 * cos(vUv.x * 31.42 - z * 16.0 + uTime * 42.0);
        float turb = 0.78 + 0.14 * streak1 + 0.08 * streak2;

        // Subtle outer Mach diamond pulsing at low altitude
        float diamondPulse = safePow(clamp(0.5 + 0.5 * cos(z * 28.274 - uTime * 24.0), 0.0, 1.0), 3.0)
          * (1.0 - uVacBlend) * smoothstep(0.92, 0.10, z);

        float axialFade = safePow(1.0 - z, 1.35) * smoothstep(0.0, 0.04, z) * smoothstep(1.0, 0.96, z);

        vec3 slNear = vec3(1.55, 0.62, 0.14);
        vec3 slTail = vec3(1.15, 0.28, 0.06);
        vec3 vacNear = vec3(1.25, 0.62, 0.36);
        vec3 vacTail = vec3(0.42, 0.58, 1.25);

        vec3 slCol = mix(slNear, slTail, smoothstep(0.08, 0.85, z));
        vec3 vacCol = mix(vacNear, vacTail, smoothstep(0.10, 0.75, z));
        vec3 col = clamp(mix(slCol, vacCol, uVacBlend) + vec3(0.85, 0.55, 0.20) * diamondPulse * 0.55, vec3(0.0), vec3(3.5));

        float alpha = axialFade * edgeSoft * turb * uOpacity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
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
 * Iconic high-altitude "SpaceX Jellyfish" vacuum expansion plume shader (activates smoothly
 * between 25 km and 70+ km AGL). Designed for a flared open Lathe/Cylinder bell geometry
 * (`vUv.y = 1.0` at nozzle exit, `0.0` at wide downstream expansion rim).
 */
export function createVacuumJellyfishShader(): MerlinPlumeShaderHandle {
  const uniforms: MerlinPlumeUniforms = {
    uTime: { value: 0.0 },
    uThrottle: { value: 0.0 },
    uVacBlend: { value: 0.0 },
    uOpacity: { value: 0.0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: PLUME_VERTEX_SHADER,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${SAFE_GLSL_HELPERS}
      uniform float uTime;
      uniform float uThrottle;
      uniform float uVacBlend;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewDir;

      void main() {
        #include <logdepthbuf_fragment>
        if (uOpacity <= 0.005 || uVacBlend <= 0.02) discard;

        // Open flared cylinder/lathe: vUv.y = 1.0 at nozzle exit, 0.0 at far downstream skirt
        float nearNozzle = clamp(vUv.y, 0.0, 1.0);
        float dist = 1.0 - nearNozzle;
        float ndv = clamp(abs(dot(safeNorm(vNormalView), safeNorm(vViewDir))), 0.0, 1.0);

        // Ethereal hollow jellyfish rim glow + smooth silhouette fade
        float rimGlow = safePow(1.0 - ndv, 1.15) * safePow(ndv, 0.45) * 2.4;
        float bodyGlow = safePow(ndv, 0.85) * 0.55;
        float shape = (rimGlow + bodyGlow) * smoothstep(0.0, 0.08, dist) * safePow(nearNozzle, 1.15);

        // Expanding translucent acoustic/vacuum pressure waves
        float ripples = 0.84 + 0.16 * sin(dist * 22.0 - uTime * 16.0)
          * cos(vUv.x * 12.566 + uTime * 5.0);

        // Iconic SpaceX twilight jellyfish palette: warm peach-gold core -> luminous cyan-ice -> violet veil
        vec3 innerPeach = vec3(1.35, 0.78, 0.48);
        vec3 midIceBlue = vec3(0.58, 0.88, 1.55);
        vec3 outerViolet = vec3(0.52, 0.44, 1.38);

        vec3 col = mix(innerPeach, midIceBlue, smoothstep(0.04, 0.36, dist));
        col = clamp(mix(col, outerViolet, smoothstep(0.36, 0.88, dist)), vec3(0.0), vec3(3.0));

        float alpha = clamp(shape * ripples * uVacBlend * uOpacity, 0.0, 0.72);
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
 * Create a curved flared parabolic "SpaceX Jellyfish" bell geometry anchored at `(0, 0, 0)`
 * expanding downward (`-Y`) for vacuum exhaust expansion at 35-70+ km altitude.
 */
export function createJellyfishPlumeGeometry(
  nozzleExitR: number,
  lengthM = 20.0,
  maxRadiusM = 6.8
): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 = far downstream, 1 = nozzle exit
    const dist = 1.0 - t;
    // Parabolic vacuum expansion flare (rapid initial bloom near exit, broad translucent veil)
    const r = nozzleExitR + (maxRadiusM - nozzleExitR) * Math.pow(dist, 0.62);
    const y = -dist * lengthM;
    pts.push(new THREE.Vector2(r, y));
  }
  return new THREE.LatheGeometry(pts, 28);
}

/**
 * Generate a 1D-vertical (64x256) radiative heat-map texture for the Falcon 9 Stage 2
 * Merlin Vacuum (MVac) niobium bell: cooler dark niobium at the top throat flange ramping
 * into intense glowing cherry-red -> molten orange-yellow along the lower radiative skirt.
 */
export function createMvacHeatGradientTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // CylinderGeometry UV: y=0 (top of canvas) = top of bell (v=1), y=256 (bottom) = exit rim (v=0)
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, "#140400");
    grad.addColorStop(0.18, "#5c1100");
    grad.addColorStop(0.45, "#e03800");
    grad.addColorStop(0.74, "#ff7818");
    grad.addColorStop(0.92, "#ffaa38");
    grad.addColorStop(1.0, "#ff550c");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 256);

    // Subtle circumferential cooling-band ripples along the niobium extension
    for (let y = 24; y < 250; y += 18) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
      ctx.fillRect(0, y, 64, 3);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
