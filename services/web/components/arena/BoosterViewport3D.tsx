"use client";

import { type MutableRefObject, type ReactNode, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import {
  ASDS_OCISLY_RUN_ID,
  ASDS_OCISLY_X_M,
  ASDS_OCISLY_Y_M,
  buildAsdsDroneship,
} from "@/components/arena/droneshipGeometry";
import {
  buildFalconLandingLeg,
  buildTitaniumGridFin,
  type FalconLegAssembly,
} from "@/components/arena/falconGeometry";
import { createFalconPbrTextures } from "@/components/arena/falconPbrMaterials";
import {
  createJellyfishPlumeGeometry,
  createMerlinCorePlumeShader,
  createMerlinOuterPlumeShader,
  createVacuumJellyfishShader,
} from "@/components/arena/plumeShaders";
import {
  buildLaunchPadComplex,
  FULL_LAUNCH_RTLS_RUN_ID,
  LAUNCH_PAD_X_M,
  LAUNCH_PAD_Y_M,
  LC39A_LOCAL_EXTENT_M,
} from "@/components/arena/launchPadGeometry";
import { OrbitalElementsCard } from "@/components/arena/OrbitalElementsCard";
import { TranslucentTelemetryOverlay } from "@/components/arena/TranslucentTelemetryOverlay";
import { buildUpperStageAssembly } from "@/components/arena/upperStageGeometry";
import { buildBoosterVolumetricVfx } from "@/components/arena/volumetricVfx";
import { PadVisionCameraView } from "@/components/cameras/PadVisionCameraView";
import {
  enuQuaternionToThree,
  enuToLatLon,
  enuToThreeCoords,
  evaluateBoosterCrash,
  isAtlanticOceanEnu,
  predictBallisticArcEnu,
  propagateTwoBodyOrbitThree,
  type TwoBodyOrbitPrediction,
} from "@/lib/avionics";
import {
  DEFAULT_API_BASE_URL,
  DEG_TO_RAD,
  EARTH_RADIUS_M,
  PREDICTED_ARC_MAX_POINTS,
  THEME_COLORS,
  TRAIL_MAX_POINTS,
  VIEWPORT_DEFAULTS,
} from "@/lib/constants";
import {
  cameraFrameSrc,
  type CameraBundle,
  type PublicConfig,
  type TelemetryFrame,
} from "@/lib/contracts";
import { formatDistanceParts, getActiveMerlinEngines } from "@/lib/units";

export type CameraMode = "orbit" | "follow" | "pad" | "top" | "coast" | "globe";
export type MissionStreamMode = "stage1" | "stage2" | "dual";

interface BoosterViewport3DProps {
  telemetry: TelemetryFrame | null;
  /** Optional full-rate telemetry ref bypassing React HUD throttling for 60 FPS Three.js. */
  liveTelemetryRef?: MutableRefObject<TelemetryFrame | null>;
  config: PublicConfig | null;
  trail: TelemetryFrame[];
  /** Active prefix length of `trail` (avoids per-frame `frames.slice(0, idx + 1)` copies). */
  trailLength?: number;
  /** Full planned mission trajectory frames (used by the magenta Trajectory overlay). */
  plannedTrajectory?: TelemetryFrame[];
  /** Sliding telemetry history window used by the translucent left-side charts overlay. */
  history?: TelemetryFrame[];
  cameras?: CameraBundle | null;
  expectedMarkerIds?: number[];
  showCameraPipControls?: boolean;
  defaultCameraMode?: CameraMode;
  /** Active mission broadcast stream (`stage1` Booster RTLS vs `stage2` 300 km Orbital Deploy). */
  activeStream?: MissionStreamMode;
  onSelectStream?: (stream: MissionStreamMode) => void;
  /** Target WebGL frame rate cap (`60` default, `30` Eco thermal mode). */
  targetFps?: 30 | 60;
  hideBottomLegend?: boolean;
  bottomOverlay?: ReactNode;
  /** Optional compact control rendered at the far left of the 3D viewport header bar. */
  leftHeaderControl?: ReactNode;
  className?: string;
}

/**
 * Convert Stage 2 coordinates into Three.js Y-Up scene coordinates.
 * Detached Stage 2 trajectories are already computed in exact spherical-Earth tangent-frame
 * coordinates `(x = r*sin(theta), z = r*cos(theta) - R_E)`, so no flat-to-curved offset is added.
 */
function upperStageToThreeCoords(
  u: NonNullable<TelemetryFrame["upper_stage"]>
): [number, number, number] {
  if (!u.attached && u.altitude_m > 0) {
    return [u.x, u.z, -u.y];
  }
  return enuToThreeCurvedCoords(u.x, u.y, u.z);
}

/**
 * Resolve a telemetry frame's Three.js world position for the currently selected broadcast
 * stream (`stage1` Booster RTLS vs `stage2` 300 km LEO Upper Stage).
 */
function framePointThreeForStream(
  f: TelemetryFrame,
  stream: MissionStreamMode
): [number, number, number] {
  if (stream === "stage2" && f.upper_stage?.present) {
    return upperStageToThreeCoords(f.upper_stage);
  }
  return enuToThreeCurvedCoords(f.pose.x, f.pose.y, f.pose.z);
}

/**
 * Map World ENU coordinates (x=East, y=North, z=Up) to Three.js Y-Up scene coordinates
 * conformed smoothly onto the spherical Earth surface (`R = 6,371 km`) so landings at
 * LZ-1 (`x=0`) AND offshore ASDS OCISLY (`x=+120 km`) rest flush on Earth's surface.
 */
function enuToThreeCurvedCoords(x: number, y: number, z: number): [number, number, number] {
  const [tx, ty, tz] = enuToThreeCoords(x, y, z);
  return [tx, ty + earthSurfaceYAt(tx, tz, 0), tz];
}

/**
 * Map a trajectory thermal/Mach score `s` in [0, 3] into linear RGB vertex colors:
 *   0.0 -> Neon Blue (#1F51FF, subsonic)
 *   1.0 -> Electric Cyan (#38BDF8, transonic / supersonic)
 *   2.0 -> Amber Gold (#F59E0B, high supersonic)
 *   3.0 -> Crimson-Orange Plasma (#FF2E4C, hypersonic reentry heating)
 */
function computeTrailHeatScore(frame: TelemetryFrame, stream: MissionStreamMode): number {
  if (stream === "stage2" && frame.upper_stage?.present) {
    const s2 = frame.upper_stage;
    const spd = Math.hypot(s2.vx, s2.vy, s2.vz);
    return Math.min(2.2, spd / 2600);
  }
  const mach = frame.aerothermal.mach;
  const qDot = frame.aerothermal.heat_flux_kwpm2;
  const plasma = frame.aerothermal.plasma_index;
  const machScore =
    mach <= 0.85
      ? 0.0
      : mach <= 2.4
        ? (mach - 0.85) / 1.55
        : mach <= 4.5
          ? 1.0 + (mach - 2.4) / 2.1
          : 2.0 + Math.min(1.0, (mach - 4.5) / 2.0);
  const heatScore = qDot > 10 ? 1.5 + Math.min(1.5, qDot / 110) : 0.0;
  const plasmaScore = plasma > 0.05 ? 2.1 + plasma * 0.9 : 0.0;
  return Math.max(0.0, Math.min(3.0, Math.max(machScore, heatScore, plasmaScore)));
}

function writeHeatScoreRgb(score: number, out: Float32Array, offset: number): void {
  const s = Math.max(0.0, Math.min(3.0, score));
  let r: number;
  let g: number;
  let b: number;
  if (s <= 1.0) {
    r = 0.12 + 0.1 * s;
    g = 0.32 + 0.42 * s;
    b = 1.0 - 0.03 * s;
  } else if (s <= 2.0) {
    const u = s - 1.0;
    r = 0.22 + 0.76 * u;
    g = 0.74 - 0.12 * u;
    b = 0.97 - 0.89 * u;
  } else {
    const u = s - 2.0;
    r = 0.98 + 0.02 * u;
    g = 0.62 - 0.44 * u;
    b = 0.08 + 0.22 * u;
  }
  out[offset] = r;
  out[offset + 1] = g;
  out[offset + 2] = b;
}

/**
 * Pre-allocated zero-GC WebGL `Line2` wrapper backed by a single fixed-size
 * `InstancedInterleavedBuffer`. Updating positions (and optional vertex colors) writes
 * in-place and uploads only the active segment sub-range via `gl.bufferSubData`.
 */
interface PreallocatedLine2 {
  geometry: LineGeometry;
  line: Line2;
  interleaved: THREE.InstancedInterleavedBuffer;
  segmentData: Float32Array;
  colorInterleaved: THREE.InstancedInterleavedBuffer | null;
  colorData: Float32Array | null;
  maxSegments: number;
  updateFromPolyline: (
    pts: Float32Array,
    pointCount: number,
    startPtIndex?: number,
    vertexRgb?: Float32Array
  ) => boolean;
}

function createPreallocatedLine2(
  maxPoints: number,
  material: LineMaterial,
  renderOrder: number,
  enableVertexColors = false
): PreallocatedLine2 {
  const maxSegments = Math.max(1, maxPoints - 1);
  const segmentData = new Float32Array(maxSegments * 6);
  const geometry = new LineGeometry();
  const interleaved = new THREE.InstancedInterleavedBuffer(segmentData, 6, 1);
  interleaved.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("instanceStart", new THREE.InterleavedBufferAttribute(interleaved, 3, 0));
  geometry.setAttribute("instanceEnd", new THREE.InterleavedBufferAttribute(interleaved, 3, 3));

  let colorData: Float32Array | null = null;
  let colorInterleaved: THREE.InstancedInterleavedBuffer | null = null;
  if (enableVertexColors) {
    colorData = new Float32Array(maxSegments * 6);
    colorInterleaved = new THREE.InstancedInterleavedBuffer(colorData, 6, 1);
    colorInterleaved.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(
      "instanceColorStart",
      new THREE.InterleavedBufferAttribute(colorInterleaved, 3, 0)
    );
    geometry.setAttribute(
      "instanceColorEnd",
      new THREE.InterleavedBufferAttribute(colorInterleaved, 3, 3)
    );
  }
  geometry.instanceCount = 0;

  const line = new Line2(geometry, material);
  line.frustumCulled = false;
  line.renderOrder = renderOrder;
  line.visible = false;

  const updateFromPolyline = (
    pts: Float32Array,
    pointCount: number,
    startPtIndex = 0,
    vertexRgb?: Float32Array
  ): boolean => {
    const availPts = pointCount - startPtIndex;
    if (availPts < 2) {
      geometry.instanceCount = 0;
      return false;
    }
    const segCount = Math.min(maxSegments, availPts - 1);
    for (let s = 0; s < segCount; s++) {
      const a = (startPtIndex + s) * 3;
      const b = a + 3;
      const dst = s * 6;
      segmentData[dst] = pts[a];
      segmentData[dst + 1] = pts[a + 1];
      segmentData[dst + 2] = pts[a + 2];
      segmentData[dst + 3] = pts[b];
      segmentData[dst + 4] = pts[b + 1];
      segmentData[dst + 5] = pts[b + 2];
      if (colorData && vertexRgb) {
        colorData[dst] = vertexRgb[a];
        colorData[dst + 1] = vertexRgb[a + 1];
        colorData[dst + 2] = vertexRgb[a + 2];
        colorData[dst + 3] = vertexRgb[b];
        colorData[dst + 4] = vertexRgb[b + 1];
        colorData[dst + 5] = vertexRgb[b + 2];
      }
    }
    geometry.instanceCount = segCount;
    interleaved.clearUpdateRanges();
    interleaved.addUpdateRange(0, segCount * 6);
    interleaved.needsUpdate = true;
    if (colorInterleaved && vertexRgb) {
      colorInterleaved.clearUpdateRanges();
      colorInterleaved.addUpdateRange(0, segCount * 6);
      colorInterleaved.needsUpdate = true;
    }
    return true;
  };

  return {
    geometry,
    line,
    interleaved,
    segmentData,
    colorInterleaved,
    colorData,
    maxSegments,
    updateFromPolyline,
  };
}

function enuToThree(x: number, y: number, z: number): THREE.Vector3 {
  const [tx, ty, tz] = enuToThreeCurvedCoords(x, y, z);
  return new THREE.Vector3(tx, ty, tz);
}

/**
 * Subdivide a 3D polyline using Catmull-Rom cubic splines into a preallocated Float32Array
 * so flown and predicted trajectories render as silky-smooth aerospace curves with zero facets.
 */
function writeCatmullRomCurve(
  srcPts: Float32Array,
  srcCount: number,
  outBuf: Float32Array,
  maxOutPts: number,
  subdivisions: number
): number {
  if (srcCount < 2) return 0;
  if (srcCount === 2 || subdivisions <= 1) {
    const n = Math.min(srcCount, maxOutPts);
    outBuf.set(srcPts.subarray(0, n * 3), 0);
    return n;
  }

  const maxSegments = Math.max(1, Math.floor((maxOutPts - 2) / subdivisions));
  const stride = srcCount - 1 > maxSegments ? Math.ceil((srcCount - 1) / maxSegments) : 1;

  outBuf[0] = srcPts[0];
  outBuf[1] = srcPts[1];
  outBuf[2] = srcPts[2];
  let w = 1;

  for (let i = 0; i < srcCount - 1; i += stride) {
    const i0 = Math.max(0, i - stride);
    const i1 = i;
    const i2 = Math.min(srcCount - 1, i + stride);
    const i3 = Math.min(srcCount - 1, i2 + stride);

    const p0x = srcPts[i0 * 3];
    const p0y = srcPts[i0 * 3 + 1];
    const p0z = srcPts[i0 * 3 + 2];
    const p1x = srcPts[i1 * 3];
    const p1y = srcPts[i1 * 3 + 1];
    const p1z = srcPts[i1 * 3 + 2];
    const p2x = srcPts[i2 * 3];
    const p2y = srcPts[i2 * 3 + 1];
    const p2z = srcPts[i2 * 3 + 2];
    const p3x = srcPts[i3 * 3];
    const p3y = srcPts[i3 * 3 + 1];
    const p3z = srcPts[i3 * 3 + 2];

    for (let s = 1; s <= subdivisions && w < maxOutPts; s++) {
      const t = s / subdivisions;
      const t2 = t * t;
      const t3 = t2 * t;
      outBuf[w * 3] =
        0.5 *
        (2 * p1x +
          (-p0x + p2x) * t +
          (2 * p0x - 5 * p1x + 4 * p2x - p3x) * t2 +
          (-p0x + 3 * p1x - 3 * p2x + p3x) * t3);
      outBuf[w * 3 + 1] =
        0.5 *
        (2 * p1y +
          (-p0y + p2y) * t +
          (2 * p0y - 5 * p1y + 4 * p2y - p3y) * t2 +
          (-p0y + 3 * p1y - 3 * p2y + p3y) * t3);
      outBuf[w * 3 + 2] =
        0.5 *
        (2 * p1z +
          (-p0z + p2z) * t +
          (2 * p0z - 5 * p1z + 4 * p2z - p3z) * t2 +
          (-p0z + 3 * p1z - 3 * p2z + p3z) * t3);
      w++;
    }
  }
  return w;
}

/** Compute spherical Earth surface Y coordinate at horizontal `(x, z)` around LZ-1 tangent `(0,0,0)`. */
function earthSurfaceYAt(xM: number, zM: number, offsetM = 0): number {
  const rHorizSq = xM * xM + zM * zM;
  const rSq = EARTH_RADIUS_M * EARTH_RADIUS_M;
  if (rHorizSq >= rSq * 0.95) {
    return -EARTH_RADIUS_M + offsetM;
  }
  return Math.sqrt(rSq - rHorizSq) - EARTH_RADIUS_M + offsetM;
}

/**
 * Build a subdivided terrain patch whose vertices conform to Earth's exact spherical curvature
 * around `(0, -EARTH_RADIUS_M, 0)` so LOD patches hug the 3D Earth globe without gaps.
 */
function createCurvedEarthPatchGeometry(
  extentM: number,
  segments: number,
  elevationOffsetM: number,
  centerX = 0,
  centerZ = 0
): THREE.PlaneGeometry {
  const geom = new THREE.PlaneGeometry(extentM, extentM, segments, segments);
  geom.rotateX(-Math.PI / 2);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i) + centerX;
    const vz = pos.getZ(i) + centerZ;
    pos.setX(i, vx);
    pos.setZ(i, vz);
    pos.setY(i, earthSurfaceYAt(vx, vz, elevationOffsetM));
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

/**
 * Create a smooth cosine radial alpha-feather mask (`1.0` inside `r <= 0.64`, `0.0` at `r >= 0.98`)
 * eliminating all square borders between `local -> mid -> regional -> 3D Earth Sphere`.
 */
function createRadialFeatherAlphaTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const half = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (x + 0.5 - half) / half;
        const dy = (y + 0.5 - half) / half;
        const r = Math.hypot(dx, dy);
        let alpha = 1.0;
        if (r >= 0.98) {
          alpha = 0.0;
        } else if (r > 0.64) {
          const t = (r - 0.64) / (0.98 - 0.64);
          alpha = 0.5 * (1 + Math.cos(Math.PI * t));
        }
        const v = Math.round(alpha * 255);
        const idx = (y * size + x) * 4;
        img.data[idx] = v;
        img.data[idx + 1] = v;
        img.data[idx + 2] = v;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Compute the exact orthonormal rotation matrix orienting a Three.js equirectangular
 * `SphereGeometry` so `(latDeg, lonDeg)` sits at `(0, +R, 0)` (tangent to `(0,0,0)` LZ-1)
 * with local East aligned to `+X` and local North aligned to `-Z`.
 */
function buildEarthGlobeOrientation(latDeg: number, lonDeg: number): THREE.Quaternion {
  const phi = latDeg * DEG_TO_RAD;
  const lam = lonDeg * DEG_TO_RAD;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const cosLam = Math.cos(lam);
  const sinLam = Math.sin(lam);

  // Unit basis vectors on unrotated Three.js SphereGeometry at (lat, lon)
  const ex = -sinLam;
  const ey = 0;
  const ez = -cosLam;

  const ux = cosPhi * cosLam;
  const uy = sinPhi;
  const uz = -cosPhi * sinLam;

  const sx = sinPhi * cosLam; // South = -North -> maps to +Z_Three
  const sy = -cosPhi;
  const sz = -sinPhi * sinLam;

  const rotMat = new THREE.Matrix4().set(
    ex, ey, ez, 0,
    ux, uy, uz, 0,
    sx, sy, sz, 0,
    0, 0, 0, 1
  );
  return new THREE.Quaternion().setFromRotationMatrix(rotMat);
}

/** Build a curvature-conforming 3D vector range ring around LZ-1 `(0, 0, 0)`. */
function createCurvedRangeRing(
  radiusM: number,
  colorHex: string,
  opacity: number,
  segments = 128
): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  const yRing = earthSurfaceYAt(radiusM, 0, 0.45);
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radiusM, yRing, Math.sin(a) * radiusM));
  }
  const geom = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  return new THREE.LineLoop(geom, mat);
}

/** Render a high-contrast circular SpaceX-style LZ-1 concrete landing pad canvas texture. */
function createLz1CanvasTexture(
  padCfg: PublicConfig["landing_pad"] | undefined
): THREE.CanvasTexture {
  const size = VIEWPORT_DEFAULTS.padTexturePx;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  if (ctx) {
    const cx = size / 2;
    const cy = size / 2;
    const half = size / 2;

    ctx.fillStyle = "#161d29";
    ctx.fillRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(cx, cy, half * 0.98, 0, Math.PI * 2);
    ctx.fillStyle = "#dce3ec";
    ctx.fill();

    const outerRatio = padCfg?.outer_ring_radius_ratio ?? 0.9;
    const innerRatio = padCfg?.inner_ring_radius_ratio ?? 0.38;
    ctx.strokeStyle = THEME_COLORS.sapphireBlue;
    ctx.lineWidth = Math.max(8, size * 0.018);
    ctx.beginPath();
    ctx.arc(cx, cy, half * outerRatio, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = THEME_COLORS.neonBlue;
    ctx.lineWidth = Math.max(6, size * 0.013);
    ctx.beginPath();
    ctx.arc(cx, cy, half * innerRatio, 0, Math.PI * 2);
    ctx.stroke();

    const xSpan = half * (padCfg?.x_emblem_half_ratio ?? 0.085) * 0.45;
    ctx.lineWidth = Math.max(5, size * 0.011);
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

    const signs: ReadonlyArray<readonly [number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const stampRing = (
      ids: number[],
      offsetRatio: number,
      sizeRatio: number,
      labelColor: string
    ) => {
      const mSize = Math.max(18, Math.round(size * sizeRatio));
      signs.forEach(([sx, sy], idx) => {
        const mx = Math.round(cx + sx * size * offsetRatio - mSize / 2);
        const my = Math.round(cy + sy * size * offsetRatio - mSize / 2);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(mx - 4, my - 4, mSize + 8, mSize + 8);
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(mx, my, mSize, mSize);

        const cell = mSize / 6;
        ctx.fillStyle = "#f8fafc";
        for (let r = 1; r <= 4; r++) {
          for (let c = 1; c <= 4; c++) {
            if ((r * 3 + c * 5 + (ids[idx] ?? idx) * 7) % 2 === 0) {
              ctx.fillRect(mx + c * cell, my + r * cell, cell, cell);
            }
          }
        }
        ctx.fillStyle = labelColor;
        ctx.font = `bold ${Math.max(10, Math.round(mSize * 0.24))}px monospace`;
        ctx.fillText(`#${ids[idx] ?? idx}`, mx + 3, my + mSize - 3);
      });
    };

    stampRing(
      padCfg?.macro_marker_ids ?? [0, 1, 2, 3],
      padCfg?.macro_marker_offset_ratio ?? 0.27,
      padCfg?.macro_marker_size_ratio ?? 0.095,
      THEME_COLORS.neonBlue
    );
    stampRing(
      padCfg?.micro_marker_ids ?? [4, 5, 6, 7],
      padCfg?.macro_marker_offset_ratio ?? 0.048,
      padCfg?.micro_marker_size_ratio ?? 0.032,
      "#facc15"
    );
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Planet-scale Three.js 3D Digital Twin of the Falcon 9 Block 5 First-Stage Booster
 * over georeferenced Kennedy Space Center / Cape Canaveral (`LZ-1`) and the full 3D
 * Spherical Earth (`R = 6,371 km`), featuring logarithmic depth precision, alpha-feathered
 * multi-LOD satellite terrain, crisp vector range rings, and live flown + predicted orbit curves.
 */
export function BoosterViewport3D({
  telemetry,
  liveTelemetryRef,
  config,
  trail,
  trailLength,
  plannedTrajectory,
  history,
  cameras = null,
  expectedMarkerIds = [0, 1, 2, 3, 4, 5, 6, 7],
  showCameraPipControls = true,
  defaultCameraMode = "orbit",
  activeStream = "stage1",
  onSelectStream,
  targetFps = 60,
  hideBottomLegend = false,
  bottomOverlay = null,
  leftHeaderControl = null,
  className = "h-full",
}: BoosterViewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const interstageSlotRef = useRef<HTMLDivElement | null>(null);
  const bellySlotRef = useRef<HTMLDivElement | null>(null);
  const upperStageSlotRef = useRef<HTMLDivElement | null>(null);
  const apBadgeRef = useRef<HTMLDivElement | null>(null);
  const peBadgeRef = useRef<HTMLDivElement | null>(null);
  const rudBannerRef = useRef<HTMLDivElement | null>(null);
  const [cameraMode, setCameraMode] = useState<CameraMode>(defaultCameraMode);
  const [showOrbit, setShowOrbit] = useState(true);
  const [showTrajectory, setShowTrajectory] = useState(false);
  const [showInterstageCam, setShowInterstageCam] = useState(false);
  const [showBellyCam, setShowBellyCam] = useState(false);
  const [showUpperStageCam, setShowUpperStageCam] = useState(false);
  const [showTelemetryOverlay, setShowTelemetryOverlay] = useState(false);
  const cameraModeRef = useRef<CameraMode>(defaultCameraMode);
  const followSnapNonceRef = useRef<number>(0);
  const telemetryRef = useRef<TelemetryFrame | null>(null);
  const liveTelemetryPropRef = useRef<MutableRefObject<TelemetryFrame | null> | undefined>(
    liveTelemetryRef
  );
  liveTelemetryPropRef.current = liveTelemetryRef;
  const trailRef = useRef<TelemetryFrame[]>([]);
  const plannedTrajectoryRef = useRef<TelemetryFrame[]>([]);
  const camerasRef = useRef<CameraBundle | null>(cameras);
  const showOrbitRef = useRef<boolean>(true);
  const showTrajectoryRef = useRef<boolean>(false);
  const showInterstageRef = useRef<boolean>(false);
  const showBellyRef = useRef<boolean>(false);
  const showUpperStageRef = useRef<boolean>(false);
  const activeStreamRef = useRef<MissionStreamMode>(activeStream);
  const targetFpsRef = useRef<30 | 60>(targetFps);

  camerasRef.current = cameras;
  plannedTrajectoryRef.current = plannedTrajectory ?? [];
  showOrbitRef.current = showOrbit;
  showTrajectoryRef.current = showTrajectory;
  showInterstageRef.current = showInterstageCam;
  showBellyRef.current = showBellyCam;
  showUpperStageRef.current = showUpperStageCam;
  activeStreamRef.current = activeStream;
  targetFpsRef.current = targetFps;

  // Persistent episode trajectory accumulator in Three.js world coordinates (strictly monotonic)
  const persistentTrailRef = useRef<{
    runId: string;
    stream: MissionStreamMode;
    lastSimTime: number;
    points: Array<[number, number, number, number, number]>;
  }>({ runId: "", stream: "stage1", lastSimTime: -1, points: [] });

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  const buildSpacedPoints = (
    frames: TelemetryFrame[],
    activeLen: number,
    stream: MissionStreamMode
  ): Array<[number, number, number, number, number]> => {
    const out: Array<[number, number, number, number, number]> = [];
    const end = Math.min(frames.length, activeLen);
    const start = Math.max(0, end - TRAIL_MAX_POINTS);
    const minStep = stream === "stage2" ? 4.0 : 1.5;
    for (let i = start; i < end; i++) {
      const f = frames[i];
      const [tx, ty, tz] = framePointThreeForStream(f, stream);
      const prev = out[out.length - 1];
      if (!prev || Math.hypot(tx - prev[0], ty - prev[1], tz - prev[2]) >= minStep) {
        out.push([tx, ty, tz, f.sim_time_s, computeTrailHeatScore(f, stream)]);
      }
    }
    return out;
  };

  const effectiveTrailLen =
    trailLength !== undefined ? Math.max(0, Math.min(trail.length, trailLength)) : trail.length;

  useEffect(() => {
    telemetryRef.current = telemetry;
    trailRef.current = trail;
    const acc = persistentTrailRef.current;

    if (effectiveTrailLen > 0) {
      const lastFrame = trail[effectiveTrailLen - 1];
      const needsFullRebuild =
        lastFrame.run_id !== acc.runId ||
        activeStream !== acc.stream ||
        lastFrame.sim_time_s < acc.lastSimTime - 0.15 ||
        lastFrame.sim_time_s > acc.lastSimTime + 1.5 ||
        acc.points.length <= 1;

      if (needsFullRebuild) {
        persistentTrailRef.current = {
          runId: lastFrame.run_id,
          stream: activeStream,
          lastSimTime: lastFrame.sim_time_s,
          points: buildSpacedPoints(trail, effectiveTrailLen, activeStream),
        };
      } else if (lastFrame.sim_time_s > acc.lastSimTime) {
        const pts = acc.points;
        const minStep = activeStream === "stage2" ? 4.0 : 1.5;
        // Scan backward to find first frame newer than acc.lastSimTime (O(delta) instead of O(N))
        let startIdx = effectiveTrailLen - 1;
        while (startIdx > 0 && trail[startIdx - 1].sim_time_s > acc.lastSimTime) {
          startIdx--;
        }
        for (let i = startIdx; i < effectiveTrailLen; i++) {
          const f = trail[i];
          if (f.sim_time_s <= acc.lastSimTime) continue;
          const [tx, ty, tz] = framePointThreeForStream(f, activeStream);
          const last = pts[pts.length - 1];
          if (!last || Math.hypot(tx - last[0], ty - last[1], tz - last[2]) >= minStep) {
            if (pts.length < TRAIL_MAX_POINTS) {
              pts.push([tx, ty, tz, f.sim_time_s, computeTrailHeatScore(f, activeStream)]);
            }
          }
        }
        acc.lastSimTime = lastFrame.sim_time_s;
      }
      return;
    }

    if (!telemetry) return;
    const [tx, ty, tz] = framePointThreeForStream(telemetry, activeStream);
    if (
      telemetry.run_id !== acc.runId ||
      activeStream !== acc.stream ||
      telemetry.sim_time_s < acc.lastSimTime - 0.15 ||
      (telemetry.sim_time_s < 0.15 && acc.points.length > 5)
    ) {
      acc.runId = telemetry.run_id;
      acc.stream = activeStream;
      acc.lastSimTime = telemetry.sim_time_s;
      acc.points = [
        [tx, ty, tz, telemetry.sim_time_s, computeTrailHeatScore(telemetry, activeStream)],
      ];
      return;
    }

    acc.lastSimTime = telemetry.sim_time_s;
    const pts = acc.points;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(tx - last[0], ty - last[1], tz - last[2]) >= 1.5) {
      if (pts.length < TRAIL_MAX_POINTS) {
        pts.push([
          tx,
          ty,
          tz,
          telemetry.sim_time_s,
          computeTrailHeatScore(telemetry, activeStream),
        ]);
      }
    }
  }, [telemetry, trail, effectiveTrailLen, activeStream]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#01040a");

    const camera = new THREE.PerspectiveCamera(
      VIEWPORT_DEFAULTS.fovDeg,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      VIEWPORT_DEFAULTS.nearPlaneM,
      VIEWPORT_DEFAULTS.farPlaneM
    );
    camera.position.set(...VIEWPORT_DEFAULTS.initialCameraPos);

    // Logarithmic depth buffer eliminates z-fighting across 0.35 m -> 65,000 km planet scale.
    // Use `powerPreference: "default"` + capped DPR + 2x MSAA to avoid unnecessary Mac GPU heat.
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: "default",
    });
    let currentDprCap = targetFpsRef.current === 30 ? 1.25 : 1.5;
    const clampedDpr = Math.min(window.devicePixelRatio || 1, currentDprCap);
    renderer.setPixelRatio(clampedDpr);
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    // Lightweight HDR selective bloom pipeline (half-resolution bloom pass, threshold > 1.22)
    // so ONLY HDR flames, Mach shock diamonds, plasma, MVac & beacons bloom — zero white blowout.
    let composer: EffectComposer | null = null;
    let composerTarget: THREE.WebGLRenderTarget | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    try {
      if (renderer.capabilities.isWebGL2) {
        const bw = Math.max(1, container.clientWidth);
        const bh = Math.max(1, container.clientHeight);
        composerTarget = new THREE.WebGLRenderTarget(bw, bh, {
          type: THREE.HalfFloatType,
          samples: 2,
        });
        composer = new EffectComposer(renderer, composerTarget);
        composer.setPixelRatio(clampedDpr);
        composer.setSize(bw, bh);
        composer.addPass(new RenderPass(scene, camera));
        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(Math.max(1, Math.floor(bw / 2)), Math.max(1, Math.floor(bh / 2))),
          0.38, // subtle cinematic strength
          0.32, // tight optical halo radius
          1.22 // strict HDR threshold: white Falcon tank specular & Earth stay 100% bloom-free
        );
        // Guard against any NaN/Inf pixel in HalfFloat HDR target poisoning the Gaussian blur pyramid
        bloomPass.materialHighPassFilter.fragmentShader =
          bloomPass.materialHighPassFilter.fragmentShader.replace(
            "vec4 texel = texture2D( tDiffuse, vUv );",
            `vec4 rawTexel = texture2D( tDiffuse, vUv );
            vec3 safeRgb = (any(isnan(rawTexel.rgb)) || any(isinf(rawTexel.rgb)))
              ? vec3(0.0)
              : clamp(rawTexel.rgb, vec3(0.0), vec3(8.0));
            vec4 texel = vec4(safeRgb, clamp(rawTexel.a, 0.0, 1.0));`
          );
        bloomPass.materialHighPassFilter.needsUpdate = true;
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
      }
    } catch {
      composer = null;
      composerTarget?.dispose();
      composerTarget = null;
      bloomPass = null;
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 6;
    controls.maxDistance = 28_000_000;
    controls.zoomSpeed = 1.55;
    controls.target.set(0, 18, 0);

    // Release preset camera lerp when operator manually orbits or scrolls the wheel.
    // In Follow mode, dragging with mouse button releases auto-tilt/azimuth so manual orbit
    // stays 100% responsive, while clicking "Follow" again re-engages adaptive landing framing.
    let pointerDownOnCanvas = false;
    let pointerDraggedOnCanvas = false;
    let followAutoOrient = true;
    const onPointerDown = () => {
      pointerDownOnCanvas = true;
      pointerDraggedOnCanvas = false;
    };
    const onPointerMove = () => {
      if (pointerDownOnCanvas) {
        pointerDraggedOnCanvas = true;
        if (cameraModeRef.current === "follow") {
          followAutoOrient = false;
        }
      }
    };
    const onPointerUp = () => {
      pointerDownOnCanvas = false;
      pointerDraggedOnCanvas = false;
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    const onUserControlStart = () => {
      if (cameraModeRef.current !== "follow" && cameraModeRef.current !== "orbit") {
        cameraModeRef.current = "orbit";
        setCameraMode("orbit");
      } else if (cameraModeRef.current === "follow" && pointerDraggedOnCanvas) {
        followAutoOrient = false;
      }
    };
    controls.addEventListener("start", onUserControlStart);

    // Deep-space randomized starfield (3,600 stars on 48,000 km celestial sphere)
    // Each star has unique random position, brightness/magnitude, size, color tint,
    // and gentle independent twinkling scintillation driven by `uTime`.
    const starCount = 3600;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    const starSizes = new Float32Array(starCount);
    const starIntensities = new Float32Array(starCount);
    const starTwinkleSpeeds = new Float32Array(starCount);
    const starTwinklePhases = new Float32Array(starCount);
    const starTwinkleAmps = new Float32Array(starCount);

    const starPalette = [
      new THREE.Color("#dbeafe"), // Blue-white O/B star
      new THREE.Color("#f8fafc"), // Crisp white A/F star
      new THREE.Color("#e2e8f0"), // Soft neutral white
      new THREE.Color("#fef3c7"), // Warm pale gold G/K star
      new THREE.Color("#bfdbfe"), // Cool sapphire tint
    ];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let i = 0; i < starCount; i++) {
      // Uniformly random point on unit celestial sphere (true isotropic randomness)
      const cosPhi = Math.random() * 2 - 1;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const theta = Math.random() * Math.PI * 2;
      const rStar = 48_000_000;
      starPositions[i * 3] = rStar * sinPhi * Math.cos(theta);
      starPositions[i * 3 + 1] = rStar * cosPhi;
      starPositions[i * 3 + 2] = rStar * sinPhi * Math.sin(theta);

      // Power-law magnitude distribution: many dim pinpoint stars, select bright stars
      const magRoll = Math.random();
      const brightness = 0.18 + Math.pow(magRoll, 2.0) * 0.82;
      starIntensities[i] = brightness;
      starSizes[i] = (1.35 + Math.pow(magRoll, 2.2) * 3.45) * dpr;

      // Distinct subtle twinkle rate, phase, and modulation depth per star
      starTwinkleSpeeds[i] = 0.65 + Math.random() * 2.55;
      starTwinklePhases[i] = Math.random() * Math.PI * 2;
      starTwinkleAmps[i] = 0.14 + Math.random() * 0.34;

      const tint = starPalette[Math.floor(Math.random() * starPalette.length)];
      starColors[i * 3] = tint.r;
      starColors[i * 3 + 1] = tint.g;
      starColors[i * 3 + 2] = tint.b;
    }

    const starGeom = new THREE.BufferGeometry();
    starGeom.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    starGeom.setAttribute("aColor", new THREE.BufferAttribute(starColors, 3));
    starGeom.setAttribute("aSize", new THREE.BufferAttribute(starSizes, 1));
    starGeom.setAttribute("aIntensity", new THREE.BufferAttribute(starIntensities, 1));
    starGeom.setAttribute("aTwinkleSpeed", new THREE.BufferAttribute(starTwinkleSpeeds, 1));
    starGeom.setAttribute("aTwinklePhase", new THREE.BufferAttribute(starTwinklePhases, 1));
    starGeom.setAttribute("aTwinkleAmp", new THREE.BufferAttribute(starTwinkleAmps, 1));

    const starUniforms = {
      uTime: { value: 0.0 },
      uStarVisibility: { value: 0.0 },
    };
    const starMat = new THREE.ShaderMaterial({
      uniforms: starUniforms,
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aIntensity;
        attribute float aTwinkleSpeed;
        attribute float aTwinklePhase;
        attribute float aTwinkleAmp;
        uniform float uTime;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          float wave = 0.5 + 0.5 * sin(uTime * aTwinkleSpeed + aTwinklePhase);
          float shimmer = 1.0 - aTwinkleAmp + aTwinkleAmp * wave;
          vAlpha = clamp(aIntensity * shimmer, 0.06, 1.0);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = aSize * (0.88 + 0.22 * wave);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <logdepthbuf_pars_fragment>
        uniform float uStarVisibility;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          #include <logdepthbuf_fragment>
          if (uStarVisibility <= 0.004) discard;
          vec2 uv = gl_PointCoord - vec2(0.5);
          float dist = length(uv);
          if (dist > 0.5) discard;
          float core = smoothstep(0.5, 0.08, dist);
          float glow = pow(max(core, 1e-4), 1.65);
          gl_FragColor = vec4(vColor, vAlpha * glow * uStarVisibility);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const starPoints = new THREE.Points(starGeom, starMat);
    starPoints.frustumCulled = false;
    scene.add(starPoints);

    // Physically inspired Rayleigh atmospheric sky dome & curved orbital horizon limb:
    // - Pitch-black deep space (#000104) above the atmosphere at all high altitudes
    // - Crisp multi-layered luminous ice-cyan -> cobalt -> sapphire -> indigo curved limb
    //   hugging Earth's exact geometric horizon depression angle (like real SpaceX / ISS footage)
    const skyUniforms = {
      uLocalUp: { value: new THREE.Vector3(0, 1, 0) },
      uSkyStrength: { value: 1.0 },
      uHorizonElev: { value: 0.0 },
      uLimbStrength: { value: 0.0 },
    };
    const skyDomeGeom = new THREE.SphereGeometry(2000, 64, 40);
    const skyDomeMat = new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uLocalUp;
        uniform float uSkyStrength;
        uniform float uHorizonElev;
        uniform float uLimbStrength;
        varying vec3 vDir;
        void main() {
          vec3 ray = normalize(vDir);
          float elev = dot(ray, normalize(uLocalUp));

          // True obsidian pitch-black deep space
          vec3 spaceCol = vec3(0.0005, 0.0010, 0.0024);

          // 1. Low-altitude atmospheric sky dome (0 km -> 34 km), fading cleanly to black space
          float above = clamp(elev, 0.0, 1.0);
          float lowHorizon = pow(max(1.0 - above, 1e-4), 4.2);
          float midSky = pow(max(1.0 - above, 1e-4), 1.65);
          vec3 zenithCol = vec3(0.006, 0.020, 0.062);
          vec3 midAtmoCol = vec3(0.028, 0.095, 0.245);
          vec3 lowHorCol = vec3(0.24, 0.54, 0.86);
          vec3 lowSkyCol = mix(zenithCol, midAtmoCol, midSky);
          lowSkyCol = mix(lowSkyCol, lowHorCol, lowHorizon * 0.85);
          float belowLowMask = smoothstep(-0.14, 0.015, elev);
          vec3 col = mix(spaceCol, lowSkyCol, uSkyStrength * belowLowMask);

          // 2. High-altitude thin curved Rayleigh Earth limb (15 km -> 220 km):
          //    Sits strictly along Earth's exact geometric horizon depression angle (uHorizonElev),
          //    leaving the rest of the sky pure pitch-black starry space!
          float hAng = elev - uHorizonElev;
          if (uLimbStrength > 0.005 && hAng > -0.04 && hAng < 0.28) {
            float belowFade = smoothstep(-0.022, 0.004, hAng);
            float hPos = max(0.0, hAng);
            // Razor-thin luminous troposphere cyan-white band + sapphire stratosphere + deep indigo fade
            float innerRazor = exp(-hPos * 72.0);
            float midBlue = exp(-hPos * 24.0);
            float outerViolet = exp(-hPos * 10.5);
            vec3 limbCol =
              vec3(0.58, 0.88, 1.00) * innerRazor * 0.92 +
              vec3(0.11, 0.42, 0.98) * midBlue * 0.58 +
              vec3(0.04, 0.14, 0.48) * outerViolet * 0.24;
            col += limbCol * belowFade * uLimbStrength;
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
    });
    const skyDomeMesh = new THREE.Mesh(skyDomeGeom, skyDomeMat);
    skyDomeMesh.renderOrder = -10;
    skyDomeMesh.frustumCulled = false;
    scene.add(skyDomeMesh);

    // Launch-range + orbital sunlight (balanced so white Falcon tank stays crisp & bloom-free)
    scene.add(new THREE.HemisphereLight("#b8d4fe", "#081020", 1.0));
    const sun = new THREE.DirectionalLight("#f8fafc", 1.22);
    sun.position.set(1_200_000, 2_400_000, 950_000);
    scene.add(sun);

    // -------------------------------------------------------------------------
    // Full 3D Spherical Earth (`R = 6,371 km`) + 8K Bump Relief + Fresnel Limb
    // + Seamless 5-Tier Curvature-Conformed Satellite LOD Patches
    // -------------------------------------------------------------------------
    const originLat = config?.earth_map?.origin_lat_deg ?? 28.4857;
    const originLon = config?.earth_map?.origin_lon_deg ?? -80.5428;
    const localExtentM = config?.earth_map?.local_extent_m ?? 1800;
    const midExtentM = config?.earth_map?.mid_extent_m ?? 11000;
    const regionalExtentM = config?.earth_map?.regional_extent_m ?? 64000;
    const peninsulaExtentM = config?.earth_map?.peninsula_extent_m ?? 420000;
    const continentalExtentM = config?.earth_map?.continental_extent_m ?? 2600000;
    const cacheBust = config?.config_hash?.slice(0, 12) ?? "v3";
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const texLoader = new THREE.TextureLoader();
    texLoader.setCrossOrigin("anonymous");
    const featherAlphaTex = createRadialFeatherAlphaTexture();

    // 1. High-resolution 3D Planet Earth Globe (`R = 6,371 km`, 192×128 segments)
    //    Uses 8K satellite color + topographic bump map + balanced orbital emissive
    //    so Florida matches the unlit continental patch seamlessly while mountains
    //    show crisp 3D relief and the night hemisphere remains readable.
    const earthGeom = new THREE.SphereGeometry(EARTH_RADIUS_M, 192, 128);
    const earthMat = new THREE.MeshPhongMaterial({
      color: "#040914",
      emissive: "#000000",
      emissiveIntensity: 0.0,
      specular: new THREE.Color("#091326"),
      shininess: 6,
      bumpScale: 3.2,
    });
    const earthMesh = new THREE.Mesh(earthGeom, earthMat);
    earthMesh.position.set(0, -EARTH_RADIUS_M - 24.0, 0);
    earthMesh.quaternion.copy(buildEarthGlobeOrientation(originLat, originLon));
    scene.add(earthMesh);

    // Custom GLSL Rayleigh Orbital Atmospheric Limb Halo (active only outside 160 km in Full-Earth orbit)
    const atmoUniforms = {
      uInnerColor: { value: new THREE.Color("#67d6ff") },
      uMidColor: { value: new THREE.Color(THEME_COLORS.neonBlue) },
      uOuterColor: { value: new THREE.Color(THEME_COLORS.sapphireBlue) },
      uFade: { value: 0.0 },
    };

    const atmoGeom = new THREE.SphereGeometry(EARTH_RADIUS_M * 1.018, 128, 96);
    const atmoMat = new THREE.ShaderMaterial({
      uniforms: atmoUniforms,
      vertexShader: `
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        uniform vec3 uInnerColor;
        uniform vec3 uMidColor;
        uniform vec3 uOuterColor;
        uniform float uFade;
        void main() {
          if (uFade <= 0.004) discard;
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float d = clamp(-dot(vNormalWorld, viewDir), 0.0, 1.0);
          // Tight orbital limb bell curve: bright right outside Earth's silhouette, 0 toward deep space
          float limb = smoothstep(0.0, 0.22, d) * smoothstep(0.75, 0.16, d);
          float glow = pow(max(limb, 1e-4), 1.8) * 0.92 * uFade * smoothstep(0.0, 0.02, d);
          vec3 col = mix(uOuterColor, uMidColor, smoothstep(0.02, 0.16, d));
          col = mix(col, uInnerColor, smoothstep(0.14, 0.34, d));
          gl_FragColor = vec4(col, clamp(glow, 0.0, 0.85));
        }
      `,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const atmoMesh = new THREE.Mesh(atmoGeom, atmoMat);
    atmoMesh.position.copy(earthMesh.position);
    atmoMesh.renderOrder = 8;
    scene.add(atmoMesh);

    const atmoInnerGeom = new THREE.SphereGeometry(EARTH_RADIUS_M * 1.0014, 128, 96);
    const atmoInnerMat = new THREE.ShaderMaterial({
      uniforms: atmoUniforms,
      vertexShader: `
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPos = worldPos.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        uniform vec3 uInnerColor;
        uniform vec3 uMidColor;
        uniform vec3 uOuterColor;
        uniform float uFade;
        void main() {
          if (uFade <= 0.004) discard;
          vec3 viewDir = normalize(cameraPosition - vWorldPos);
          float ndv = clamp(dot(vNormalWorld, viewDir), 0.0, 1.0);
          float oneMinus = max(1.0 - ndv, 1e-4);
          float rim = pow(oneMinus, 4.6) * 0.68 * uFade;
          vec3 col = mix(uOuterColor, uMidColor, pow(oneMinus, 1.8));
          col = mix(col, uInnerColor, pow(oneMinus, 4.5));
          gl_FragColor = vec4(col, clamp(rim, 0.0, 0.72));
        }
      `,
      side: THREE.FrontSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    const atmoInnerMesh = new THREE.Mesh(atmoInnerGeom, atmoInnerMat);
    atmoInnerMesh.position.copy(earthMesh.position);
    atmoInnerMesh.renderOrder = 8;
    scene.add(atmoInnerMesh);

    // 2. Seamless 5-Tier Curvature-Conformed, Alpha-Feathered Satellite Patches
    //    (Continental 2600km -> Peninsula 420km -> Regional 64km -> Mid 11km -> Local 1.8km)
    const continentalGeom = createCurvedEarthPatchGeometry(continentalExtentM, 72, -11.0);
    const continentalMat = new THREE.MeshBasicMaterial({
      color: "#040914",
      alphaMap: featherAlphaTex,
      transparent: true,
      depthWrite: false,
    });
    const continentalMesh = new THREE.Mesh(continentalGeom, continentalMat);
    continentalMesh.renderOrder = 1;
    scene.add(continentalMesh);

    const peninsulaGeom = createCurvedEarthPatchGeometry(peninsulaExtentM, 64, -5.5);
    const peninsulaMat = new THREE.MeshBasicMaterial({
      color: "#040914",
      alphaMap: featherAlphaTex,
      transparent: true,
      depthWrite: false,
    });
    const peninsulaMesh = new THREE.Mesh(peninsulaGeom, peninsulaMat);
    peninsulaMesh.renderOrder = 2;
    scene.add(peninsulaMesh);

    const regionalGeom = createCurvedEarthPatchGeometry(regionalExtentM, 48, -2.2);
    const regionalMat = new THREE.MeshBasicMaterial({
      color: "#040914",
      alphaMap: featherAlphaTex,
      transparent: true,
      depthWrite: false,
    });
    const regionalMesh = new THREE.Mesh(regionalGeom, regionalMat);
    regionalMesh.renderOrder = 3;
    scene.add(regionalMesh);

    const midGeom = createCurvedEarthPatchGeometry(midExtentM, 36, -0.6);
    const midMat = new THREE.MeshBasicMaterial({
      color: "#040914",
      alphaMap: featherAlphaTex,
      transparent: true,
      depthWrite: false,
    });
    const midMesh = new THREE.Mesh(midGeom, midMat);
    midMesh.renderOrder = 4;
    scene.add(midMesh);

    const localGeom = createCurvedEarthPatchGeometry(localExtentM, 24, -0.06);
    const localMat = new THREE.MeshBasicMaterial({
      color: "#040914",
      alphaMap: featherAlphaTex,
      transparent: true,
      depthWrite: false,
    });
    const localMesh = new THREE.Mesh(localGeom, localMat);
    localMesh.renderOrder = 5;
    scene.add(localMesh);

    // High-resolution zoom-17 satellite patch centered on historic Apollo Pad LC-39A (14.9 km NW)
    const lc39aGeom = createCurvedEarthPatchGeometry(
      LC39A_LOCAL_EXTENT_M,
      24,
      -0.06,
      LAUNCH_PAD_X_M,
      -LAUNCH_PAD_Y_M
    );
    const lc39aMat = new THREE.MeshBasicMaterial({
      color: "#040914",
      alphaMap: featherAlphaTex,
      transparent: true,
      depthWrite: false,
    });
    const lc39aMesh = new THREE.Mesh(lc39aGeom, lc39aMat);
    lc39aMesh.renderOrder = 5;
    scene.add(lc39aMesh);

    const configureCrispTexture = (tex: THREE.Texture, isColor: boolean) => {
      if (isColor) {
        tex.colorSpace = THREE.SRGBColorSpace;
      }
      tex.anisotropy = maxAniso;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
    };

    const bindMapTexture = (layer: string, mat: THREE.MeshBasicMaterial) =>
      texLoader.load(`${DEFAULT_API_BASE_URL}/api/v1/maps/${layer}?v=${cacheBust}`, (tex) => {
        configureCrispTexture(tex, true);
        mat.color.set("#ffffff");
        mat.map = tex;
        mat.needsUpdate = true;
      });

    const globeTex = texLoader.load(
      `${DEFAULT_API_BASE_URL}/api/v1/maps/globe?v=${cacheBust}`,
      (tex) => {
        configureCrispTexture(tex, true);
        earthMat.color.set("#747e90");
        earthMat.emissive.set("#c8d0dc");
        earthMat.emissiveIntensity = 0.9;
        earthMat.map = tex;
        earthMat.emissiveMap = tex;
        earthMat.needsUpdate = true;
      }
    );

    const globeBumpTex = texLoader.load(
      `${DEFAULT_API_BASE_URL}/api/v1/maps/globe_bump?v=${cacheBust}`,
      (tex) => {
        configureCrispTexture(tex, false);
        earthMat.bumpMap = tex;
        earthMat.needsUpdate = true;
      }
    );

    const continentalTex = bindMapTexture("continental", continentalMat);
    const peninsulaTex = bindMapTexture("peninsula", peninsulaMat);
    const regionalTex = bindMapTexture("regional", regionalMat);
    const midTex = bindMapTexture("mid", midMat);
    const localTex = bindMapTexture("local", localMat);
    const lc39aTex = bindMapTexture("lc39a", lc39aMat);

    // 3. Crisp 3D Vector Range Rings ONLY (No grid lines, no ground clutter)
    const rangeRingsGroup = new THREE.Group();
    VIEWPORT_DEFAULTS.rangeRingRadiiM.forEach((rM, idx) => {
      const ring = createCurvedRangeRing(
        rM,
        idx === 0 ? THEME_COLORS.neonBlue : THEME_COLORS.sapphireBlue,
        idx === 0 ? 0.72 : 0.42
      );
      ring.renderOrder = 6;
      rangeRingsGroup.add(ring);
    });
    scene.add(rangeRingsGroup);

    // Circular concrete LZ-1 landing pad
    const padRadius = config?.landing_pad.radius_m ?? 18.0;
    const padThick = config?.landing_pad.thickness_m ?? 0.3;
    const padTex = createLz1CanvasTexture(config?.landing_pad);
    const padSideMat = new THREE.MeshStandardMaterial({ color: "#334155", roughness: 0.85 });
    const padTopMat = new THREE.MeshStandardMaterial({ map: padTex, roughness: 0.7 });
    const padMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(padRadius, padRadius * 1.02, padThick, 64),
      [padSideMat, padTopMat, padSideMat]
    );
    padMesh.position.set(0, padThick / 2, 0);
    padMesh.renderOrder = 7;
    scene.add(padMesh);

    // Autonomous Spaceport Drone Ship (ASDS "OCISLY") floating 120 km East in the Atlantic Ocean
    const asdsAssembly = buildAsdsDroneship();
    const asdsSurfaceY = earthSurfaceYAt(ASDS_OCISLY_X_M, -ASDS_OCISLY_Y_M, 0);
    asdsAssembly.group.position.set(ASDS_OCISLY_X_M, asdsSurfaceY, -ASDS_OCISLY_Y_M);
    scene.add(asdsAssembly.group);

    // Dedicated Cape Canaveral Launch Complex LC-39A / SLC-40 (Strongback Tower & Flame Trench)
    const launchPadAssembly = buildLaunchPadComplex();
    const launchPadSurfaceY = earthSurfaceYAt(LAUNCH_PAD_X_M, -LAUNCH_PAD_Y_M, 0);
    launchPadAssembly.group.position.set(LAUNCH_PAD_X_M, launchPadSurfaceY, -LAUNCH_PAD_Y_M);
    scene.add(launchPadAssembly.group);

    // -------------------------------------------------------------------------
    // Articulated Falcon 9 Block 5 First-Stage Booster Assembly
    // -------------------------------------------------------------------------
    const bCfg = config?.booster;
    const totalH = bCfg?.total_height_m ?? 41.2;
    const radius = bCfg?.fuselage_radius_m ?? 1.83;
    const octaH = bCfg?.octaweb_height_m ?? 2.8;
    const interH = bCfg?.interstage_height_m ?? 4.6;
    const comFromBase = bCfg?.com_z_wet_from_base_m ?? 19.6;

    const baseY = -comFromBase;
    const topY = totalH - comFromBase;
    const octaTopY = baseY + octaH;
    const interBotY = topY - interH;
    const tankH = interBotY - octaTopY;

    const boosterGroup = new THREE.Group();
    const falconPbr = createFalconPbrTextures();

    const whiteTankMat = new THREE.MeshStandardMaterial({
      color: "#f8fafc",
      map: falconPbr.tankMap,
      bumpMap: falconPbr.tankBump,
      bumpScale: 0.035,
      roughnessMap: falconPbr.tankRoughness,
      roughness: 0.42,
      metalness: 0.14,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: "#ffffff",
      map: falconPbr.carbonMap,
      bumpMap: falconPbr.carbonBump,
      bumpScale: 0.04,
      roughnessMap: falconPbr.carbonRoughness,
      roughness: 0.62,
      metalness: 0.28,
    });
    const titaniumMat = new THREE.MeshStandardMaterial({
      color: "#8e96a3",
      bumpMap: falconPbr.metalBump,
      bumpScale: 0.045,
      roughnessMap: falconPbr.metalRoughness,
      roughness: 0.34,
      metalness: 0.84,
    });
    const darkTitaniumMat = new THREE.MeshStandardMaterial({
      color: "#4b5362",
      bumpMap: falconPbr.metalBump,
      bumpScale: 0.04,
      roughnessMap: falconPbr.metalRoughness,
      roughness: 0.42,
      metalness: 0.78,
    });
    const chromeRodMat = new THREE.MeshStandardMaterial({
      color: "#e2e8f0",
      roughness: 0.16,
      metalness: 0.92,
    });

    const octaMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.02, radius * 1.04, octaH, 32),
      carbonMat
    );
    octaMesh.position.y = baseY + octaH / 2;
    boosterGroup.add(octaMesh);

    const tankMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, tankH, 36),
      whiteTankMat
    );
    tankMesh.position.y = octaTopY + tankH / 2;
    boosterGroup.add(tankMesh);

    // Physical Falcon 9 Block 5 twin black composite avionics raceways & LOX feedline
    const racewayGeom = new THREE.BoxGeometry(0.16, tankH + 0.6, 0.28);
    for (const side of [-1, 1] as const) {
      const rw = new THREE.Mesh(racewayGeom, carbonMat);
      rw.position.set(side * (radius + 0.04), octaTopY + tankH / 2, 0);
      boosterGroup.add(rw);
    }
    // Lower RP-1/LOX umbilical quick-disconnect housing & interstage flange collar
    const qdHousingGeom = new THREE.BoxGeometry(0.32, 1.35, 0.46);
    const qdHousing = new THREE.Mesh(qdHousingGeom, darkTitaniumMat);
    qdHousing.position.set(-radius - 0.06, octaTopY + 1.8, 0.18);
    boosterGroup.add(qdHousing);
    const flangeCollarGeom = new THREE.CylinderGeometry(radius * 1.025, radius * 1.025, 0.24, 36);
    const flangeCollar = new THREE.Mesh(flangeCollarGeom, darkTitaniumMat);
    flangeCollar.position.y = interBotY;
    boosterGroup.add(flangeCollar);

    const interstageMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.01, radius * 1.01, interH, 32),
      carbonMat
    );
    interstageMesh.position.y = interBotY + interH / 2;
    boosterGroup.add(interstageMesh);

    const nozzleLen = bCfg?.nozzle_length_m ?? 1.45;
    const nozzleR = bCfg?.nozzle_exit_radius_m ?? 0.54;
    const tvcPivot = new THREE.Group();
    tvcPivot.position.set(0, baseY, 0);

    const nozzleBell = new THREE.Mesh(
      new THREE.CylinderGeometry(nozzleR * 0.56, nozzleR, nozzleLen, 24, 1, true),
      titaniumMat
    );
    nozzleBell.position.y = -nozzleLen / 2;
    tvcPivot.add(nozzleBell);

    // 8 Outer Falcon 9 Octaweb Merlin 1D Engine Bells + individual nozzle-anchored exhaust plumes
    const outerBellGeom = new THREE.CylinderGeometry(
      nozzleR * 0.42,
      nozzleR * 0.72,
      nozzleLen * 0.84,
      18,
      1,
      true
    );
    const sidePlumeLen = 8.4;
    const sidePlumeGeom = new THREE.ConeGeometry(nozzleR * 1.02, sidePlumeLen, 20, 1, true);
    sidePlumeGeom.rotateX(Math.PI);
    sidePlumeGeom.translate(0, -sidePlumeLen / 2, 0);

    const sideCoreLen = 4.4;
    const sideCoreGeom = new THREE.ConeGeometry(nozzleR * 0.62, sideCoreLen, 16);
    sideCoreGeom.rotateX(Math.PI);
    sideCoreGeom.translate(0, -sideCoreLen / 2, 0);

    const sidePlumeShader = createMerlinOuterPlumeShader();
    const sideCoreShader = createMerlinCorePlumeShader();
    const sidePlumeMat = sidePlumeShader.material;
    const sideCoreMat = sideCoreShader.material;

    const outerEnginePlumes: Array<{ outer: THREE.Mesh; core: THREE.Mesh }> = [];
    const outerBellRingR = radius * 0.68;
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const bx = Math.cos(ang) * outerBellRingR;
      const bz = Math.sin(ang) * outerBellRingR;
      const bell = new THREE.Mesh(outerBellGeom, darkTitaniumMat);
      bell.position.set(bx, baseY - nozzleLen * 0.40, bz);
      boosterGroup.add(bell);

      const sOuter = new THREE.Mesh(sidePlumeGeom, sidePlumeMat);
      sOuter.position.set(bx, baseY - nozzleLen * 0.80, bz);
      sOuter.renderOrder = 15;
      sOuter.frustumCulled = false;
      sOuter.visible = false;
      boosterGroup.add(sOuter);

      const sCore = new THREE.Mesh(sideCoreGeom, sideCoreMat);
      sCore.position.set(bx, baseY - nozzleLen * 0.80, bz);
      sCore.renderOrder = 16;
      sCore.frustumCulled = false;
      sCore.visible = false;
      boosterGroup.add(sCore);

      outerEnginePlumes.push({ outer: sOuter, core: sCore });
    }

    const outerPlumeLen = 9.0;
    const outerPlumeGeom = new THREE.ConeGeometry(nozzleR * 1.32, outerPlumeLen, 28, 1, true);
    // Point apex AWAY from nozzle (-Y) and anchor base directly at nozzle exit (y = 0)
    // so throttle scaling never detaches the plume or clips into the octaweb!
    outerPlumeGeom.rotateX(Math.PI);
    outerPlumeGeom.translate(0, -outerPlumeLen / 2, 0);
    const outerPlumeShader = createMerlinOuterPlumeShader();
    const outerPlumeMat = outerPlumeShader.material;
    const outerPlume = new THREE.Mesh(outerPlumeGeom, outerPlumeMat);
    outerPlume.position.y = -nozzleLen + 0.08;
    // Render AFTER all transparent Earth LOD patches (1..5), atmosphere (8), and lines (10..11)
    // so dark ocean / terrain patches never overwrite or clip the engine exhaust plume!
    outerPlume.renderOrder = 15;
    outerPlume.frustumCulled = false;
    tvcPivot.add(outerPlume);

    const corePlumeLen = 5.4;
    const corePlumeGeom = new THREE.ConeGeometry(nozzleR * 0.84, corePlumeLen, 24, 1, true);
    corePlumeGeom.rotateX(Math.PI);
    corePlumeGeom.translate(0, -corePlumeLen / 2, 0);
    const corePlumeShader = createMerlinCorePlumeShader();
    const corePlumeMat = corePlumeShader.material;
    const corePlume = new THREE.Mesh(corePlumeGeom, corePlumeMat);
    corePlume.position.y = -nozzleLen + 0.06;
    corePlume.renderOrder = 16;
    corePlume.frustumCulled = false;
    tvcPivot.add(corePlume);

    // High-altitude "SpaceX Jellyfish" parabolic vacuum expansion veil (35-70+ km AGL)
    const vacGlowGeom = createJellyfishPlumeGeometry(nozzleR * 1.35, 22.0, 7.4);
    const vacGlowShader = createVacuumJellyfishShader();
    const vacGlowMat = vacGlowShader.material;
    const vacGlowPlume = new THREE.Mesh(vacGlowGeom, vacGlowMat);
    vacGlowPlume.position.y = -nozzleLen + 0.12;
    vacGlowPlume.renderOrder = 14;
    vacGlowPlume.frustumCulled = false;
    tvcPivot.add(vacGlowPlume);

    boosterGroup.add(tvcPivot);

    const plasmaMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color("#ff2a1a").multiplyScalar(1.65),
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const plasmaSheath = new THREE.Mesh(
      new THREE.SphereGeometry(
        radius * 2.35,
        28,
        20,
        0,
        Math.PI * 2,
        Math.PI * 0.42,
        Math.PI * 0.58
      ),
      plasmaMat
    );
    plasmaSheath.position.y = baseY + 1.2;
    plasmaSheath.renderOrder = 14;
    plasmaSheath.frustumCulled = false;
    boosterGroup.add(plasmaSheath);

    // Dynamic fiery-red reentry point light illuminating the lower hull & legs during peak plasma
    const plasmaLight = new THREE.PointLight("#ff2614", 0.0, 75.0, 1.4);
    plasmaLight.position.set(0, baseY - 2.0, 0);
    boosterGroup.add(plasmaLight);

    // Volumetric 3D VFX: cold-gas N2 RCS jets, Mach 1.0 Prandtl-Glauert cone,
    // enveloping plasma + sparks, pad dust/steam/ocean spray, and progressive carbon soot
    const volumetricVfx = buildBoosterVolumetricVfx({
      radius,
      baseY,
      octaTopY,
      tankH,
      interBotY,
      interH,
    });
    boosterGroup.add(volumetricVfx.localGroup);
    scene.add(volumetricVfx.worldGroup);

    // Full-Stack Upper Stage (Stage 2 + Glowing MVac + Split Payload Fairing + Satellite Payload)
    const upperStageAssembly = buildUpperStageAssembly(radius, falconPbr);
    upperStageAssembly.group.visible = false;
    scene.add(upperStageAssembly.group);

    const finY = bCfg?.grid_fin_z_from_com_m ?? 18.2;
    const finSpan = bCfg?.grid_fin_span_m ?? 1.58;
    const finChord = bCfg?.grid_fin_chord_m ?? 1.24;
    const finDeployGroups: THREE.Group[] = [];
    const finPivots: THREE.Group[] = [];
    const azimuths = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

    azimuths.forEach((az) => {
      const mountGroup = new THREE.Group();
      mountGroup.position.set(
        (radius + 0.14) * Math.cos(az),
        finY,
        -(radius + 0.14) * Math.sin(az)
      );
      mountGroup.rotation.y = az;

      // Outer folding hinge rotates fin from stowed (-90° flat against tank) to deployed (0° horizontal)
      const finDeployGroup = new THREE.Group();
      const finHinge = buildTitaniumGridFin(finSpan, finChord, titaniumMat, darkTitaniumMat);
      finDeployGroup.add(finHinge);
      mountGroup.add(finDeployGroup);
      boosterGroup.add(mountGroup);
      finDeployGroups.push(finDeployGroup);
      finPivots.push(finHinge);
    });

    const legHingeY = bCfg?.leg_hinge_z_from_com_m ?? -19.2;
    const legHingeR = bCfg?.leg_hinge_radial_offset_m ?? 1.8;
    const legLen = bCfg?.leg_length_m ?? 7.6;
    const footR = bCfg?.footpad_radius_m ?? 0.45;
    const stowedAngleRad = Math.PI - (bCfg?.leg_stowed_angle_deg ?? 4.0) * DEG_TO_RAD;
    const deployedAngleRad = (bCfg?.leg_deployed_angle_deg ?? 52.0) * DEG_TO_RAD;

    const legAssemblies: FalconLegAssembly[] = [];

    azimuths.forEach((az) => {
      const legAsm = buildFalconLandingLeg(
        az,
        legHingeR,
        legHingeY,
        legLen,
        footR,
        carbonMat,
        darkTitaniumMat,
        chromeRodMat
      );
      legAsm.updateKinematics(deployedAngleRad);
      boosterGroup.add(legAsm.legMount);
      legAssemblies.push(legAsm);
    });

    scene.add(boosterGroup);

    // Onboard 3D Perspective Cameras attached directly to the Falcon 9 booster so Replay mode
    // (zero-MuJoCo) renders real live 60 FPS Interstage Downlink & Belly LZ-1 feeds via scissor!
    // Mounted at 45° azimuth cleanly BETWEEN the 4 grid fins (0°/90°/180°/270°) and 4 landing legs.
    const camDiag = Math.SQRT1_2;
    const interstagePipCam = new THREE.PerspectiveCamera(68, 16 / 9, 0.35, VIEWPORT_DEFAULTS.farPlaneM);
    interstagePipCam.position.set(
      (radius + 1.45) * camDiag,
      interBotY + 2.4,
      (radius + 1.45) * camDiag
    );
    interstagePipCam.up.set(camDiag, 0, camDiag);
    interstagePipCam.lookAt(0, baseY - 28, 0);
    boosterGroup.add(interstagePipCam);

    const bellyPipCam = new THREE.PerspectiveCamera(70, 16 / 9, 0.35, VIEWPORT_DEFAULTS.farPlaneM);
    bellyPipCam.position.set(
      (radius + 0.72) * camDiag,
      baseY + 0.45,
      (radius + 0.72) * camDiag
    );
    bellyPipCam.up.set(camDiag, 0, camDiag);
    bellyPipCam.lookAt(0, baseY - 240, 0);
    boosterGroup.add(bellyPipCam);

    // Onboard Stage-1 Interstage Separation Camera tracking Stage 2 & Payload
    const upperStagePipCam = new THREE.PerspectiveCamera(
      56,
      16 / 9,
      0.35,
      VIEWPORT_DEFAULTS.farPlaneM
    );
    const dualStage2Cam = new THREE.PerspectiveCamera(
      VIEWPORT_DEFAULTS.fovDeg,
      1,
      VIEWPORT_DEFAULTS.nearPlaneM,
      VIEWPORT_DEFAULTS.farPlaneM
    );
    const dualS2CamDirTmp = new THREE.Vector3();
    const s2PosTmp = new THREE.Vector3();
    const s2QuatTmp = new THREE.Quaternion();
    const s2UpTmp = new THREE.Vector3();
    const s2LookTarget = new THREE.Vector3();
    const s1UpWorld = new THREE.Vector3();
    const s1SideWorld = new THREE.Vector3();
    const pipWorldPos = new THREE.Vector3();
    const skyLocalUpTmp = new THREE.Vector3();

    // Zoomed-out Directional Booster Marker: elongated bright yellow triangle pointing along
    // the exact 3D booster nose direction (+Y local), cylindrically billboarded toward camera
    // so it stays unmistakably readable from every angle when the rocket becomes imperceptible.
    const triShape = new THREE.Shape();
    triShape.moveTo(0, 2.05);
    triShape.lineTo(-0.68, -1.15);
    triShape.lineTo(0, -0.68);
    triShape.lineTo(0.68, -1.15);
    triShape.closePath();

    const orbitalBeaconGeom = new THREE.ShapeGeometry(triShape);
    const orbitalBeaconMat = new THREE.MeshBasicMaterial({
      color: "#facc15",
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
    });
    const orbitalBeaconOutlineGeom = new THREE.EdgesGeometry(orbitalBeaconGeom);
    const orbitalBeaconOutlineMat = new THREE.LineBasicMaterial({
      color: "#020617",
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const orbitalBeacon = new THREE.Mesh(orbitalBeaconGeom, orbitalBeaconMat);
    const orbitalBeaconOutline = new THREE.LineSegments(
      orbitalBeaconOutlineGeom,
      orbitalBeaconOutlineMat
    );
    orbitalBeaconOutline.renderOrder = 26;
    orbitalBeacon.add(orbitalBeaconOutline);
    orbitalBeacon.visible = false;
    orbitalBeacon.renderOrder = 25;
    orbitalBeacon.frustumCulled = false;
    scene.add(orbitalBeacon);

    const markerNoseDir = new THREE.Vector3();
    const markerToCam = new THREE.Vector3();
    const markerRight = new THREE.Vector3();
    const markerFaceNormal = new THREE.Vector3();
    const markerBasis = new THREE.Matrix4();

    // -------------------------------------------------------------------------
    // 1. Full Flown Trajectory Curve (Thick WebGL Line2 Ribbon in Neon Blue #1F51FF)
    // 2. Live Predicted Suborbital / Orbital Trajectory Arc (Thick Cyan #7dd3fc)
    //    + Apogee (`AP`) Beacon + Predicted Earth Touchdown Ring
    // -------------------------------------------------------------------------
    const initW = Math.max(1, container.clientWidth);
    const initH = Math.max(1, container.clientHeight);

    const trailSmoothMaxPts = 9000;
    const trailMaterial = new LineMaterial({
      color: 0xffffff,
      vertexColors: true,
      linewidth: 3.4,
      worldUnits: false,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      resolution: new THREE.Vector2(initW, initH),
    });
    const trailRibbon = createPreallocatedLine2(trailSmoothMaxPts, trailMaterial, 12, true);
    const trailLine = trailRibbon.line;
    scene.add(trailLine);

    // Zero-allocation 60 FPS live tip connector bridging the last frozen history vertex
    // smoothly up to the exact 1.8 m booster clearance capsule (eliminates high-speed flicker!)
    const TRAIL_TIP_PTS = 6;
    const trailTipCoords = new Float32Array(TRAIL_TIP_PTS * 3);
    const trailTipColors = new Float32Array(TRAIL_TIP_PTS * 3);
    for (let i = 0; i < TRAIL_TIP_PTS; i++) {
      writeHeatScoreRgb(0, trailTipColors, i * 3);
    }
    const trailTipGeometry = new LineGeometry();
    trailTipGeometry.setPositions(trailTipCoords);
    trailTipGeometry.setColors(trailTipColors);
    const trailTipLine = new Line2(trailTipGeometry, trailMaterial);
    trailTipLine.frustumCulled = false;
    trailTipLine.renderOrder = 12;
    trailTipLine.visible = false;
    scene.add(trailTipLine);

    const trailRawCoords = new Float32Array((TRAIL_MAX_POINTS + 2) * 3);
    const trailRawHeat = new Float32Array(TRAIL_MAX_POINTS + 2);
    const trailSmoothCoords = new Float32Array(trailSmoothMaxPts * 3);
    const trailSmoothColors = new Float32Array(trailSmoothMaxPts * 3);
    const trailTmpColor = new Float32Array(3);

    const predArcSmoothMaxPts = (PREDICTED_ARC_MAX_POINTS + 4) * 3;
    const predArcMaterial = new LineMaterial({
      color: 0x7dd3fc,
      linewidth: 2.2,
      worldUnits: false,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      resolution: new THREE.Vector2(initW, initH),
    });
    const predArcRibbon = createPreallocatedLine2(predArcSmoothMaxPts, predArcMaterial, 11);
    const predArcLine = predArcRibbon.line;
    scene.add(predArcLine);

    // Full Planned Mission Trajectory Ribbon in Crisp Magenta (#e879f9) — toggled via Trajectory btn
    const plannedTrajMaterial = new LineMaterial({
      color: 0xe879f9,
      linewidth: 3.4,
      worldUnits: false,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      resolution: new THREE.Vector2(initW, initH),
    });
    const plannedTrajRibbon = createPreallocatedLine2(9000, plannedTrajMaterial, 11);
    const plannedTrajLine = plannedTrajRibbon.line;
    scene.add(plannedTrajLine);
    let lastPlannedRunId = "";
    let lastPlannedCount = -1;
    let lastPlannedStream: MissionStreamMode = activeStreamRef.current;
    const plannedRawCoords = new Float32Array((TRAIL_MAX_POINTS + 4) * 3);
    const plannedSmoothCoords = new Float32Array(9000 * 3);
    const predArcRawCoords = new Float32Array((PREDICTED_ARC_MAX_POINTS + 3) * 3);
    const predArcSmoothCoords = new Float32Array(predArcSmoothMaxPts * 3);

    const apogeeMarkerGeom = new THREE.SphereGeometry(1, 16, 12);
    const apogeeMarkerMat = new THREE.MeshBasicMaterial({ color: "#facc15" });
    const apogeeMarker = new THREE.Mesh(apogeeMarkerGeom, apogeeMarkerMat);
    apogeeMarker.visible = false;
    apogeeMarker.renderOrder = 12;
    scene.add(apogeeMarker);

    const periapsisMarkerGeom = new THREE.SphereGeometry(1, 16, 12);
    const periapsisMarkerMat = new THREE.MeshBasicMaterial({ color: "#34d399" });
    const periapsisMarker = new THREE.Mesh(periapsisMarkerGeom, periapsisMarkerMat);
    periapsisMarker.visible = false;
    periapsisMarker.renderOrder = 12;
    scene.add(periapsisMarker);

    const impactRingGeom = new THREE.RingGeometry(0.75, 1.0, 48);
    const impactRingMat = new THREE.MeshBasicMaterial({
      color: "#38bdf8",
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const impactRing = new THREE.Mesh(impactRingGeom, impactRingMat);
    impactRing.rotation.x = -Math.PI / 2;
    impactRing.visible = false;
    impactRing.renderOrder = 9;
    scene.add(impactRing);

    let cachedFullW = initW;
    let cachedFullH = initH;
    let pipRectsDirty = true;
    const cachedPipRects = new Map<
      HTMLElement,
      { vpX: number; vpY: number; vpW: number; vpH: number }
    >();
    let prevPipKey = "";

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      cachedFullW = w;
      cachedFullH = h;
      pipRectsDirty = true;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (composer) {
        composer.setSize(w, h);
      }
      if (bloomPass) {
        bloomPass.resolution.set(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
      }
      trailMaterial.resolution.set(w, h);
      predArcMaterial.resolution.set(w, h);
      plannedTrajMaterial.resolution.set(w, h);
    });
    resizeObserver.observe(container);

    let animId = 0;
    let smoothInitialized = false;
    const smoothPos = new THREE.Vector3();
    const smoothQuat = new THREE.Quaternion();
    const fromPos = new THREE.Vector3();
    const toPos = new THREE.Vector3();
    const fromTan = new THREE.Vector3();
    const toTan = new THREE.Vector3();
    const prevVelThree = new THREE.Vector3();
    const currVelThree = new THREE.Vector3();
    const fromQuat = new THREE.Quaternion();
    const toQuat = new THREE.Quaternion();
    let interpStartMs = performance.now();
    let interpDurationMs = 55;
    let fromSimTimeS = 0;
    let toSimTimeS = 0;
    let smoothSimTimeS = 0;
    let lastPacketSeq = -1;
    let lastPacketSimTime = -1;
    let lastPacketRecvMs = performance.now();
    let lastFrameMs = performance.now();

    // Synchronized 60 FPS direct world-space interpolation for Stage 2 + Fairing + Payload
    // (decoupled from Stage 1's RTLS accelerations for silky-smooth orbital flight & fairing sep)
    let s2InterpInit = false;
    const s2FromPos = new THREE.Vector3();
    const s2ToPos = new THREE.Vector3();
    const s2SmoothPos = new THREE.Vector3();
    const s2VelTmp = new THREE.Vector3();
    const s2FromQuat = new THREE.Quaternion();
    const s2ToQuat = new THREE.Quaternion();
    const s2SmoothQuat = new THREE.Quaternion();
    const s2RawPosTmp = new THREE.Vector3();
    const s2RawQuatTmp = new THREE.Quaternion();
    let s2FromMvac = 0;
    let s2ToMvac = 0;
    let s2SmoothMvac = 0;
    let s2FromFairing = 0;
    let s2ToFairing = 0;
    let s2SmoothFairing = 0;
    let s2FromSat = 0;
    let s2ToSat = 0;
    let s2SmoothSat = 0;
    let s2FromSolar = 0;
    let s2ToSolar = 0;
    let s2SmoothSolar = 0;
    const s2FocusPos = new THREE.Vector3();
    const s2SatWorldTmp = new THREE.Vector3();
    const s2LocalUpTmp = new THREE.Vector3();
    const s2LocalEastTmp = new THREE.Vector3();
    const s2LocalSideTmp = new THREE.Vector3();
    let lastActiveStream: MissionStreamMode = activeStreamRef.current;

    // Smoothly damped 60/120 FPS Apogee & Periapsis targets + exact Predicted-Arc tip lock
    const apogeeTargetPos = new THREE.Vector3();
    let apogeeSmoothInit = false;
    let apogeeLabelAltM = 0;
    const periapsisTargetPos = new THREE.Vector3();
    let periapsisSmoothInit = false;
    let periapsisLabelAltM = 0;
    const projNodeTmp = new THREE.Vector3();
    const predEndLocal = new THREE.Vector3();
    let predHasImpact = false;

    // Stable per-run/stream anchor so historical Line2 vertices NEVER tremble/shimmer on tick!
    let trailAnchorInit = false;
    let trailAnchorRunId = "";
    let trailAnchorStream: MissionStreamMode = activeStreamRef.current;
    const trailOrigin = new THREE.Vector3();
    const trailLastHistLocal = new THREE.Vector3();
    let trailHasHistEnd = false;
    const rawPos = new THREE.Vector3();
    let lastPredStream: MissionStreamMode = activeStreamRef.current;
    let lastTrailStream: MissionStreamMode = activeStreamRef.current;

    // Free-orbit & free-zoom delta-tracking + altitude-adaptive pad-oriented Follow state
    let followInitialized = false;
    let lastFollowSnapNonce = followSnapNonceRef.current;
    const prevFollowPos = new THREE.Vector3();
    const followDelta = new THREE.Vector3();
    const followDesiredDir = new THREE.Vector3();
    const followCurrentOffset = new THREE.Vector3();
    const followHorizDir = new THREE.Vector3();
    const followBaseHorizDir = new THREE.Vector3(0.45, 0, 0.893).normalize();
    const followAwayDir = new THREE.Vector3();
    const followSideDir = new THREE.Vector3();
    let lastPredSeq = -1;
    let lastRunId = "";
    let lastTrailCount = -1;
    let lastTrailRunId = "";
    let lastTrailSimTime = -1;
    let crashTriggeredForRun = false;
    let prevCrashVz = 0;
    let recentPeakDownMps = 0;
    let recentPeakSpeedMps = 0;
    let rudHideAtMs = 0;
    const crashImpactPosTmp = new THREE.Vector3();

    let isTabHidden = typeof document !== "undefined" ? document.hidden : false;
    const onVisibilityChange = () => {
      isTabHidden = document.hidden;
      if (!isTabHidden && animId === 0) {
        lastFrameMs = performance.now();
        animId = window.requestAnimationFrame(animate);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    let lastAppliedFpsCap: 30 | 60 = targetFpsRef.current;

    const animate = () => {
      if (isTabHidden) {
        animId = 0;
        return;
      }
      animId = window.requestAnimationFrame(animate);
      const nowMs = performance.now();

      // Strict FPS frame pacing (60 FPS default / 30 FPS Eco) prevents 120 Hz ProMotion waste!
      const fpsCap = targetFpsRef.current;
      if (fpsCap !== lastAppliedFpsCap) {
        lastAppliedFpsCap = fpsCap;
        currentDprCap = fpsCap === 30 ? 1.25 : 1.5;
        const nextDpr = Math.min(window.devicePixelRatio || 1, currentDprCap);
        renderer.setPixelRatio(nextDpr);
        if (composer) {
          composer.setPixelRatio(nextDpr);
        }
      }
      const minFrameMs = 1000 / fpsCap - 1.5;
      if (nowMs - lastFrameMs < minFrameMs) {
        return;
      }

      const frameDt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const latest = liveTelemetryPropRef.current?.current ?? telemetryRef.current;
      if (latest) {
        telemetryRef.current = latest;
      }

      if (latest) {
        const [rx, ry, rz] = enuToThreeCurvedCoords(latest.pose.x, latest.pose.y, latest.pose.z);
        rawPos.set(rx, ry, rz);
        const [tx, ty, tz, tw] = enuQuaternionToThree(
          latest.pose.qw,
          latest.pose.qx,
          latest.pose.qy,
          latest.pose.qz
        );
        currVelThree.set(latest.velocity.vx, latest.velocity.vz, -latest.velocity.vy);

        // Detect packet arrival & distinguish real seek/reset from smooth high-speed motion
        const packetChanged =
          latest.seq !== lastPacketSeq ||
          latest.run_id !== lastRunId ||
          latest.sim_time_s !== lastPacketSimTime;

        if (packetChanged) {
          const simDt = latest.sim_time_s - lastPacketSimTime;
          const isResetOrSeek =
            !smoothInitialized ||
            latest.run_id !== lastRunId ||
            simDt < -0.25 ||
            simDt > 2.5;

          const wallGapMs = nowMs - lastPacketRecvMs;
          lastPacketSeq = latest.seq;
          lastPacketSimTime = latest.sim_time_s;
          lastPacketRecvMs = nowMs;

          if (isResetOrSeek) {
            lastRunId = latest.run_id;
            fromPos.copy(rawPos);
            toPos.copy(rawPos);
            smoothPos.copy(rawPos);
            fromTan.set(0, 0, 0);
            toTan.set(0, 0, 0);
            prevVelThree.copy(currVelThree);
            fromQuat.set(tx, ty, tz, tw).normalize();
            toQuat.copy(fromQuat);
            smoothQuat.copy(fromQuat);
            fromSimTimeS = latest.sim_time_s;
            toSimTimeS = latest.sim_time_s;
            smoothSimTimeS = latest.sim_time_s;
            interpStartMs = nowMs;
            interpDurationMs = 50;
            smoothInitialized = true;
            followInitialized = false;
            apogeeSmoothInit = false;
            periapsisSmoothInit = false;
            lastPredSeq = -1;
            crashTriggeredForRun = false;
            prevCrashVz = latest.velocity.vz;
            recentPeakDownMps = 0;
            recentPeakSpeedMps = 0;
            volumetricVfx.clearImpact();
            if (rudBannerRef.current) rudBannerRef.current.style.display = "none";

            // Snap Stage 2 world-space interpolation state cleanly on seek/reset
            const uReset = latest.upper_stage;
            if (uReset?.present && !uReset.attached) {
              const [ux, uy, uz] = upperStageToThreeCoords(uReset);
              s2RawPosTmp.set(ux, uy, uz);
              s2FromPos.copy(s2RawPosTmp);
              s2ToPos.copy(s2RawPosTmp);
              s2SmoothPos.copy(s2RawPosTmp);
              const [uqx, uqy, uqz, uqw] = enuQuaternionToThree(
                uReset.qw,
                uReset.qx,
                uReset.qy,
                uReset.qz
              );
              s2FromQuat.set(uqx, uqy, uqz, uqw).normalize();
              s2ToQuat.copy(s2FromQuat);
              s2SmoothQuat.copy(s2FromQuat);
              s2FromMvac = uReset.mvac_throttle;
              s2ToMvac = uReset.mvac_throttle;
              s2SmoothMvac = uReset.mvac_throttle;
              s2FromFairing = uReset.fairing_sep_progress;
              s2ToFairing = uReset.fairing_sep_progress;
              s2SmoothFairing = uReset.fairing_sep_progress;
              s2FromSat = uReset.sat_deploy_progress ?? 0;
              s2ToSat = s2FromSat;
              s2SmoothSat = s2FromSat;
              s2FromSolar = uReset.solar_deploy_progress ?? 0;
              s2ToSolar = s2FromSolar;
              s2SmoothSolar = s2FromSolar;
              s2InterpInit = true;
            } else {
              s2InterpInit = false;
            }
          } else {
            // CRITICAL: Advance the previous interpolation interval to `tPrev` BEFORE starting
            // the new interval! Otherwise whenever render FPS <= packet rate (e.g. 4x/8x replay
            // or software WebGL), `t` resets to 0 on every frame and freezes smoothPos/smoothQuat/Stage 2!
            const tPrev = Math.min(1, Math.max(0, (nowMs - interpStartMs) / interpDurationMs));
            const tp2 = tPrev * tPrev;
            const tp3 = tp2 * tPrev;
            const hp00 = 2 * tp3 - 3 * tp2 + 1;
            const hp10 = tp3 - 2 * tp2 + tPrev;
            const hp01 = -2 * tp3 + 3 * tp2;
            const hp11 = tp3 - tp2;
            smoothPos.set(
              hp00 * fromPos.x + hp10 * fromTan.x + hp01 * toPos.x + hp11 * toTan.x,
              hp00 * fromPos.y + hp10 * fromTan.y + hp01 * toPos.y + hp11 * toTan.y,
              hp00 * fromPos.z + hp10 * fromTan.z + hp01 * toPos.z + hp11 * toTan.z
            );
            smoothQuat.slerpQuaternions(fromQuat, toQuat, tPrev);
            smoothSimTimeS = fromSimTimeS + (toSimTimeS - fromSimTimeS) * tPrev;
            if (s2InterpInit) {
              s2SmoothPos.lerpVectors(s2FromPos, s2ToPos, tPrev);
              s2SmoothQuat.slerpQuaternions(s2FromQuat, s2ToQuat, tPrev);
              s2SmoothMvac = s2FromMvac + (s2ToMvac - s2FromMvac) * tPrev;
              s2SmoothFairing = s2FromFairing + (s2ToFairing - s2FromFairing) * tPrev;
              s2SmoothSat = s2FromSat + (s2ToSat - s2FromSat) * tPrev;
              s2SmoothSolar = s2FromSolar + (s2ToSolar - s2FromSolar) * tPrev;
            }

            // C^1-continuous Cubic Hermite spline using real physical velocity tangents!
            // Produces true curved trajectories through turns, Boostback, and Hoverslam flare.
            const effSimDt = Math.max(0.01, Math.min(1.0, simDt > 0 ? simDt : 0.05));
            fromPos.copy(smoothPos);
            toPos.copy(rawPos);
            fromSimTimeS = smoothSimTimeS;
            toSimTimeS = latest.sim_time_s;

            const chordLen = fromPos.distanceTo(toPos);
            fromTan.copy(prevVelThree).multiplyScalar(effSimDt);
            toTan.copy(currVelThree).multiplyScalar(effSimDt);
            // Guard against tangent overshoot so cubic never loops on sudden throttle steps
            const maxTan = Math.max(0.5, chordLen * 1.45);
            if (fromTan.length() > maxTan) fromTan.setLength(maxTan);
            if (toTan.length() > maxTan) toTan.setLength(maxTan);
            prevVelThree.copy(currVelThree);

            fromQuat.copy(smoothQuat);
            toQuat.set(tx, ty, tz, tw).normalize();
            interpStartMs = nowMs;
            const cleanWallGapMs = wallGapMs > 500 ? 100 : wallGapMs;
            interpDurationMs = Math.max(20, Math.min(240, cleanWallGapMs));

            // Synchronize Stage 2 direct world-space motion to the EXACT same 60 FPS window `t`!
            const uNext = latest.upper_stage;
            if (uNext?.present && !uNext.attached) {
              const [ux, uy, uz] = upperStageToThreeCoords(uNext);
              s2RawPosTmp.set(ux, uy, uz);
              const [uqx, uqy, uqz, uqw] = enuQuaternionToThree(
                uNext.qw,
                uNext.qx,
                uNext.qy,
                uNext.qz
              );
              s2RawQuatTmp.set(uqx, uqy, uqz, uqw).normalize();

              if (!s2InterpInit) {
                // Exact transition frame `attached -> detached`: start cleanly at Stage 1 interstage!
                s1UpWorld.set(0, 1, 0).applyQuaternion(smoothQuat).normalize();
                s2FromPos.copy(smoothPos).addScaledVector(s1UpWorld, topY);
                s2FromQuat.copy(smoothQuat);
                s2FromMvac = 0;
                s2FromFairing = 0;
                s2FromSat = 0;
                s2FromSolar = 0;
                s2InterpInit = true;
              } else {
                s2FromPos.copy(s2SmoothPos);
                s2FromQuat.copy(s2SmoothQuat);
                s2FromMvac = s2SmoothMvac;
                s2FromFairing = s2SmoothFairing;
                s2FromSat = s2SmoothSat;
                s2FromSolar = s2SmoothSolar;
              }
              s2ToPos.copy(s2RawPosTmp);
              s2ToQuat.copy(s2RawQuatTmp);
              s2ToMvac = uNext.mvac_throttle;
              s2ToFairing = uNext.fairing_sep_progress;
              s2ToSat = uNext.sat_deploy_progress ?? 0;
              s2ToSolar = uNext.solar_deploy_progress ?? 0;
            } else {
              s2InterpInit = false;
            }
          }
        }

        const t = Math.min(1, Math.max(0, (nowMs - interpStartMs) / interpDurationMs));
        smoothSimTimeS = fromSimTimeS + (toSimTimeS - fromSimTimeS) * t;
        const t2 = t * t;
        const t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1;
        const h10 = t3 - 2 * t2 + t;
        const h01 = -2 * t3 + 3 * t2;
        const h11 = t3 - t2;
        smoothPos.set(
          h00 * fromPos.x + h10 * fromTan.x + h01 * toPos.x + h11 * toTan.x,
          h00 * fromPos.y + h10 * fromTan.y + h01 * toPos.y + h11 * toTan.y,
          h00 * fromPos.z + h10 * fromTan.z + h01 * toPos.z + h11 * toTan.z
        );
        smoothQuat.slerpQuaternions(fromQuat, toQuat, t);

        const speed = Math.hypot(latest.velocity.vx, latest.velocity.vy, latest.velocity.vz);

        boosterGroup.position.copy(smoothPos);
        boosterGroup.quaternion.copy(smoothQuat);

        tvcPivot.rotation.z = -latest.propulsion.tvc_pitch_deg * DEG_TO_RAD;
        tvcPivot.rotation.x = latest.propulsion.tvc_yaw_deg * DEG_TO_RAD;

        const throttle = latest.propulsion.throttle;
        const thrustKn = latest.propulsion.thrust_kn;
        const armed = latest.safety.propulsion_armed && !latest.safety.fts_active;
        const burn = getActiveMerlinEngines(
          thrustKn,
          throttle,
          armed,
          latest.propulsion.engine_config,
          latest.propulsion.engine_out_index
        );

        const altM = Math.max(0, latest.pose.agl_m);
        // Smooth sea-level -> upper-stratosphere vacuum transition (starts ~22 km, full jellyfish 35-70 km)
        const vacBlend = Math.max(0, Math.min(1, (altM - 18_000) / 48_000));
        const plumeTimeS = nowMs * 0.001;

        outerPlume.visible = burn.centerLit;
        corePlume.visible = burn.centerLit;
        vacGlowPlume.visible = burn.centerLit && vacBlend > 0.025;
        if (burn.centerLit) {
          const jitter = 0.96 + 0.08 * Math.sin(nowMs * 0.045);
          const thVis = burn.perEngineThrottle;
          const vacFactor = 1.0 - Math.exp(-altM / 20000.0);
          const widthScale = 0.84 + 0.24 * thVis + 0.22 * vacBlend;
          const plumeScale = (0.38 + 0.68 * thVis) * (1.0 + 0.18 * vacFactor) * jitter;
          outerPlume.scale.set(widthScale, plumeScale, widthScale);
          corePlume.scale.set(
            0.86 + 0.20 * thVis,
            plumeScale * 0.94,
            0.86 + 0.20 * thVis
          );
          const jellyWidth = (0.65 + 0.95 * vacBlend) * (0.8 + 0.35 * thVis) * (burn.activeCount >= 7 ? 1.55 : burn.activeCount >= 3 ? 1.22 : 1.0);
          const jellyLen = (0.55 + 0.95 * vacBlend) * (0.75 + 0.4 * thVis) * jitter;
          vacGlowPlume.scale.set(jellyWidth, jellyLen, jellyWidth);

          const outerAlpha = Math.min(0.88, 0.36 + 0.50 * thVis);
          const coreAlpha = Math.min(0.96, 0.58 + 0.38 * thVis);
          const jellyAlpha = Math.min(0.68, (0.28 + 0.40 * vacBlend) * Math.min(1.0, thVis));

          outerPlumeShader.uniforms.uTime.value = plumeTimeS;
          outerPlumeShader.uniforms.uThrottle.value = thVis;
          outerPlumeShader.uniforms.uVacBlend.value = vacBlend;
          outerPlumeShader.uniforms.uOpacity.value = outerAlpha;

          corePlumeShader.uniforms.uTime.value = plumeTimeS;
          corePlumeShader.uniforms.uThrottle.value = thVis;
          corePlumeShader.uniforms.uVacBlend.value = vacBlend;
          corePlumeShader.uniforms.uOpacity.value = coreAlpha;

          vacGlowShader.uniforms.uTime.value = plumeTimeS;
          vacGlowShader.uniforms.uThrottle.value = thVis;
          vacGlowShader.uniforms.uVacBlend.value = vacBlend;
          vacGlowShader.uniforms.uOpacity.value = jellyAlpha;

          // Illuminate only the active outer Merlin 1D engines (2 opposing on 3-eng burn, all 8 on 9-eng)
          sidePlumeShader.uniforms.uTime.value = plumeTimeS;
          sidePlumeShader.uniforms.uThrottle.value = thVis;
          sidePlumeShader.uniforms.uVacBlend.value = vacBlend;
          sidePlumeShader.uniforms.uOpacity.value = Math.min(0.86, 0.34 + 0.48 * thVis);

          sideCoreShader.uniforms.uTime.value = plumeTimeS;
          sideCoreShader.uniforms.uThrottle.value = thVis;
          sideCoreShader.uniforms.uVacBlend.value = vacBlend;
          sideCoreShader.uniforms.uOpacity.value = Math.min(0.95, 0.56 + 0.36 * thVis);

          outerEnginePlumes.forEach((ep, idx) => {
            const lit = burn.outerLit[idx];
            ep.outer.visible = lit;
            ep.core.visible = lit;
            if (lit) {
              const sJit = 0.95 + 0.09 * Math.sin(nowMs * 0.048 + idx * 1.3);
              const sLen = (0.38 + 0.66 * thVis) * (1.0 + 0.16 * vacFactor) * sJit;
              ep.outer.scale.set(widthScale * 0.96, sLen, widthScale * 0.96);
              ep.core.scale.set(0.84 + 0.18 * thVis, sLen * 0.92, 0.84 + 0.18 * thVis);
            }
          });
        } else {
          outerPlumeShader.uniforms.uOpacity.value = 0;
          corePlumeShader.uniforms.uOpacity.value = 0;
          vacGlowShader.uniforms.uOpacity.value = 0;
          sidePlumeShader.uniforms.uOpacity.value = 0;
          sideCoreShader.uniforms.uOpacity.value = 0;
          outerEnginePlumes.forEach((ep) => {
            ep.outer.visible = false;
            ep.core.visible = false;
          });
        }

        // Reentry plasma sheath & thermal sparks ONLY occur during tail-first atmospheric
        // descent (never during nose-first ascent / Max-Q climb with Stage 2 attached!).
        const boosterUpAxis = s1UpWorld.set(0, 1, 0).applyQuaternion(smoothQuat).normalize();
        const axialVelMps = currVelThree.dot(boosterUpAxis);
        const isReenteringTailFirst =
          !latest.upper_stage?.attached && latest.velocity.vz < -20.0 && axialVelMps < -20.0;

        const pIdx = isReenteringTailFirst ? latest.aerothermal.plasma_index : 0.0;
        const effectiveHeatFlux = isReenteringTailFirst ? latest.aerothermal.heat_flux_kwpm2 : 0.0;
        const heatGlow = Math.max(0, Math.min(1, (effectiveHeatFlux - 18.0) / 85.0));
        const pEff = isReenteringTailFirst ? Math.max(pIdx, heatGlow * 0.85) : 0.0;
        plasmaMat.opacity = pEff > 0.01 ? Math.min(0.88, Math.pow(pEff, 0.78) * 0.90) : 0.0;
        plasmaLight.intensity = pEff > 0.01 ? pEff * 22.0 : 0.0;

        // Progressive fuselage thermal soot: clean white during ascent; darkens during reentry!
        let sootLevel = latest.upper_stage?.attached ? 0.0 : (latest.aerothermal.soot_index ?? 0);
        if (!latest.upper_stage?.attached && sootLevel <= 0.001) {
          const hist = trailRef.current;
          let heatAccum = 0;
          for (let h = 0; h < hist.length; h += 4) {
            if (hist[h].velocity.vz >= -20.0 || hist[h].upper_stage?.attached) continue;
            const hf = hist[h].aerothermal.heat_flux_kwpm2;
            const mh = hist[h].aerothermal.mach;
            const th = hist[h].propulsion.throttle;
            if (hf > 20) heatAccum += (hf - 20) * 0.00055;
            if (mh > 1.2 && th > 0.15) heatAccum += th * 0.012;
          }
          sootLevel = Math.min(0.92, heatAccum);
        }

        const isOverOcean =
          isAtlanticOceanEnu(
            latest.pose.x,
            latest.pose.y,
            latest.ocean_deck?.target_pad
          ) ||
          Math.hypot(latest.pose.x - ASDS_OCISLY_X_M, latest.pose.y - ASDS_OCISLY_Y_M) < 1200;
        const localGroundY = earthSurfaceYAt(smoothPos.x, smoothPos.z, 0.36);

        // Detect high-energy ground or Atlantic Ocean crash (legs slam, bounce, nose-dive, sideways tip-over)
        if (latest.pose.agl_m > 18.0 && latest.pose.z > 40.0) {
          crashTriggeredForRun = false;
        }
        const curSpd3d = Math.hypot(
          latest.velocity.vx,
          latest.velocity.vy,
          latest.velocity.vz
        );
        const crashEval = evaluateBoosterCrash({
          simTimeS: latest.sim_time_s,
          xM: latest.pose.x,
          yM: latest.pose.y,
          zM: latest.pose.z,
          aglM: latest.pose.agl_m,
          qw: latest.pose.qw,
          qx: latest.pose.qx,
          qy: latest.pose.qy,
          qz: latest.pose.qz,
          vxMps: latest.velocity.vx,
          vyMps: latest.velocity.vy,
          vzMps: latest.velocity.vz,
          prevVzMps: prevCrashVz,
          recentPeakDownMps,
          recentPeakSpeedMps,
          landingClassification: latest.last_landing?.classification,
          landingImpactVzMps: latest.last_landing?.impact_vz_mps,
          maxLegCrushPct: Math.max(0, ...(latest.surfaces.leg_crush_pct ?? [0])),
          targetPad: latest.ocean_deck?.target_pad,
          padDeckZM: latest.ocean_deck?.deck_z_m,
        });

        if (!crashTriggeredForRun && crashEval.crashed) {
          crashTriggeredForRun = true;
          s1UpWorld.set(0, 1, 0).applyQuaternion(smoothQuat).normalize();
          crashImpactPosTmp
            .copy(smoothPos)
            .addScaledVector(s1UpWorld, crashEval.impactBodyOffsetM);
          const impactGroundY = earthSurfaceYAt(
            crashImpactPosTmp.x,
            crashImpactPosTmp.z,
            0.36
          );
          const hitOcean = crashEval.isWater || isOverOcean;
          volumetricVfx.triggerImpact({
            worldPos: crashImpactPosTmp,
            groundSurfaceY: impactGroundY,
            intensity: crashEval.intensity,
            isWater: hitOcean,
          });
          rudHideAtMs = nowMs + 5500;
          if (rudBannerRef.current) {
            rudBannerRef.current.textContent = hitOcean
              ? "RUD DETECTED • ATLANTIC OCEAN IMPACT & SPLASH"
              : "RUD DETECTED • SURFACE IMPACT EXPLOSION";
            rudBannerRef.current.style.display = "block";
          }
        }
        if (rudBannerRef.current && rudHideAtMs > 0 && nowMs > rudHideAtMs) {
          rudBannerRef.current.style.display = "none";
          rudHideAtMs = 0;
        }
        // Maintain decaying 0.45s peak speed memory so high-speed bounces never hide crashes
        const peakDecay = Math.exp(-frameDt * 2.2);
        recentPeakDownMps = Math.max(recentPeakDownMps * peakDecay, Math.max(0, -latest.velocity.vz));
        recentPeakSpeedMps = Math.max(recentPeakSpeedMps * peakDecay, curSpd3d);
        if (packetChanged) {
          prevCrashVz = latest.velocity.vz;
        }

        volumetricVfx.update({
          dtS: frameDt,
          simTimeS: latest.sim_time_s,
          aglM: latest.pose.agl_m,
          mach: latest.aerothermal.mach,
          throttle: burn.activeCount > 0 ? throttle : 0,
          thrustKn,
          plasmaIndex: pIdx,
          heatFluxKwpm2: effectiveHeatFlux,
          sootIndex: sootLevel,
          prandtlGlauertIndex: latest.aerothermal.prandtl_glauert_index ?? 0,
          rcsThrusters: latest.surfaces.rcs_thrusters ?? [],
          isOverOcean,
          boosterWorldPos: smoothPos,
          groundSurfaceY: localGroundY,
          boosterQuat: smoothQuat,
          worldVelThree: currVelThree,
          angVelBody: [latest.velocity.wx, latest.velocity.wy, latest.velocity.wz],
        });

        const finsProg = Math.max(
          0,
          Math.min(1, latest.surfaces.grid_fins_deploy_progress ?? 1.0)
        );
        const finFoldRad = (1.0 - finsProg) * (-Math.PI / 2);
        finDeployGroups.forEach((deployGroup, idx) => {
          deployGroup.rotation.z = finFoldRad;
          const deg = latest.surfaces.grid_fins_deg[idx] ?? 0;
          finPivots[idx].rotation.x = deg * DEG_TO_RAD * finsProg;
        });

        const prog = latest.surfaces.legs_deploy_progress;
        const legAngle = stowedAngleRad + prog * (deployedAngleRad - stowedAngleRad);
        const crushArr = latest.surfaces.leg_crush_pct ?? [0, 0, 0, 0];
        legAssemblies.forEach((legAsm, idx) => {
          const crush = crushArr[idx] ?? 0;
          // Visually compress leg stance slightly if aluminum honeycomb crush-core collapsed
          legAsm.updateKinematics(legAngle + crush * 0.08);
          const contacted = latest.surfaces.leg_contacts[idx] ?? false;
          if (crush > 0.05) {
            legAsm.footMat.emissive.set(crush > 0.5 ? "#ef4444" : "#f59e0b");
          } else {
            legAsm.footMat.emissive.set(contacted ? THEME_COLORS.neonBlue : "#000000");
          }
        });

        // (Orbital beacon visibility is computed AFTER camera tracking below so high-speed
        //  frame steps in Follow mode never trigger a false blue sphere flash on the booster!)

        // Update Full-Stack Upper Stage BEFORE Predicted Arc & Camera Follow so Stage 2 &
        // Satellite tracking + orbital arcs have zero 1-frame lag when `activeStream === "stage2"`.
        const uStageNow = latest.upper_stage;
        let stage2Ready = false;
        if (uStageNow?.present && smoothInitialized) {
          upperStageAssembly.group.visible = true;
          s1UpWorld.set(0, 1, 0).applyQuaternion(smoothQuat).normalize();
          if (uStageNow.attached) {
            s2SmoothPos.copy(smoothPos).addScaledVector(s1UpWorld, topY);
            s2PosTmp.copy(s2SmoothPos);
            s2SmoothQuat.copy(smoothQuat);
            s2QuatTmp.copy(smoothQuat);
            s2VelTmp.copy(currVelThree);
            s2SmoothMvac = 0;
            s2SmoothFairing = 0;
            s2SmoothSat = 0;
            s2SmoothSolar = 0;
          } else if (s2InterpInit) {
            s2SmoothPos.lerpVectors(s2FromPos, s2ToPos, t);
            s2PosTmp.copy(s2SmoothPos);
            s2SmoothQuat.slerpQuaternions(s2FromQuat, s2ToQuat, t);
            s2QuatTmp.copy(s2SmoothQuat);
            s2VelTmp.set(uStageNow.vx ?? 0, uStageNow.vz ?? 0, -(uStageNow.vy ?? 0));
            s2SmoothMvac = s2FromMvac + (s2ToMvac - s2FromMvac) * t;
            s2SmoothFairing = s2FromFairing + (s2ToFairing - s2FromFairing) * t;
            s2SmoothSat = s2FromSat + (s2ToSat - s2FromSat) * t;
            s2SmoothSolar = s2FromSolar + (s2ToSolar - s2FromSolar) * t;
          } else {
            const [sx, sy, sz] = upperStageToThreeCoords(uStageNow);
            s2PosTmp.set(sx, sy, sz);
            s2SmoothPos.copy(s2PosTmp);
            const [qtx, qty, qtz, qtw] = enuQuaternionToThree(
              uStageNow.qw,
              uStageNow.qx,
              uStageNow.qy,
              uStageNow.qz
            );
            s2QuatTmp.set(qtx, qty, qtz, qtw).normalize();
            s2VelTmp.set(uStageNow.vx ?? 0, uStageNow.vz ?? 0, -(uStageNow.vy ?? 0));
            s2SmoothMvac = uStageNow.mvac_throttle;
            s2SmoothFairing = uStageNow.fairing_sep_progress;
            s2SmoothSat = uStageNow.sat_deploy_progress ?? 0;
            s2SmoothSolar = uStageNow.solar_deploy_progress ?? 0;
          }
          upperStageAssembly.group.position.copy(s2PosTmp);
          upperStageAssembly.group.quaternion.copy(s2QuatTmp);
          upperStageAssembly.update({
            mvacThrottle: s2SmoothMvac,
            fairingSepProgress: s2SmoothFairing,
            satDeployProgress: s2SmoothSat,
            solarDeployProgress: s2SmoothSolar,
            timeS: smoothSimTimeS,
          });
          s2UpTmp.set(0, 1, 0).applyQuaternion(s2QuatTmp).normalize();
          s2FocusPos.copy(s2PosTmp).addScaledVector(s2UpTmp, 8.2);
          if (s2SmoothSat > 0.02) {
            upperStageAssembly.getSatelliteWorldPosition(s2SatWorldTmp);
            const satBlend = Math.min(1, s2SmoothSat * 1.45);
            s2FocusPos.lerp(s2SatWorldTmp, satBlend);
          }
          stage2Ready = true;
        } else {
          upperStageAssembly.group.visible = false;
        }

        const isTrackingStage2 = activeStreamRef.current === "stage2" && stage2Ready;
        if (activeStreamRef.current !== lastActiveStream) {
          lastActiveStream = activeStreamRef.current;
          followInitialized = false;
          followAutoOrient = true;
          lastPredSeq = -1;
        }

        // Oriented Clearance Capsule (~1.8-2.2 m clean air gap outside the active vehicle hull)
        const activeQuatForCap = isTrackingStage2 ? s2QuatTmp : smoothQuat;
        const hullAxis = markerNoseDir.set(0, 1, 0).applyQuaternion(activeQuatForCap).normalize();
        const capSMin = isTrackingStage2 ? -3.2 : baseY - nozzleLen + radius;
        const capSMax = isTrackingStage2 ? 26.5 : topY - radius;
        const capClearRadius = radius + (isTrackingStage2 ? 2.4 : 1.8);
        const distToBoosterCapsule = (lx: number, ly: number, lz: number): number => {
          const proj = lx * hullAxis.x + ly * hullAxis.y + lz * hullAxis.z;
          const s = Math.max(capSMin, Math.min(capSMax, proj));
          return Math.hypot(lx - hullAxis.x * s, ly - hullAxis.y * s, lz - hullAxis.z * s);
        };
        const findCapsuleBoundaryPoint = (
          ax: number,
          ay: number,
          az: number,
          bx: number,
          by: number,
          bz: number
        ): [number, number, number] => {
          let lo = 0.0;
          let hi = 1.0;
          const aOut = distToBoosterCapsule(ax, ay, az) >= capClearRadius;
          for (let iter = 0; iter < 6; iter++) {
            const mid = 0.5 * (lo + hi);
            const mx = ax + (bx - ax) * mid;
            const my = ay + (by - ay) * mid;
            const mz = az + (bz - az) * mid;
            const mOut = distToBoosterCapsule(mx, my, mz) >= capClearRadius;
            if (mOut === aOut) {
              lo = mid;
            } else {
              hi = mid;
            }
          }
          const tHit = 0.5 * (lo + hi);
          return [ax + (bx - ax) * tHit, ay + (by - ay) * tHit, az + (bz - az) * tHit];
        };

        // Live Predicted Suborbital / Orbital Trajectory Curve (Stage 1 ballistic OR Stage 2 300 km LEO!)
        const orbitVisible = showOrbitRef.current;
        const curStreamForPred = activeStreamRef.current;
        if (!orbitVisible) {
          predArcLine.visible = false;
          apogeeMarker.visible = false;
          periapsisMarker.visible = false;
          impactRing.visible = false;
          predHasImpact = false;
        } else if (
          latest.seq !== lastPredSeq ||
          curStreamForPred !== lastPredStream ||
          !predArcLine.visible
        ) {
          lastPredSeq = latest.seq;
          lastPredStream = curStreamForPred;

          const useKeplerianOrbital =
            (isTrackingStage2 &&
              Boolean(uStageNow) &&
              (!uStageNow!.attached || (uStageNow!.altitude_m ?? 0) > 100_000)) ||
            (!isTrackingStage2 && latest.pose.z > 100_000);

          if (useKeplerianOrbital) {
            // Exact Analytical Two-Body Keplerian Propagator around Spherical Earth:
            // - Suborbital burn (MVac ascent): osculating ellipse stretching across the globe to impact
            // - Orbital (periapsis > 1 km, e.g. 300 km LEO): full 360° closed ring around Earth!
            const [ox, oy, oz] =
              isTrackingStage2 && uStageNow
                ? upperStageToThreeCoords(uStageNow)
                : enuToThreeCurvedCoords(latest.pose.x, latest.pose.y, latest.pose.z);
            const vxK = isTrackingStage2 && uStageNow ? (uStageNow.vx ?? 0) : latest.velocity.vx;
            const vyK = isTrackingStage2 && uStageNow ? (uStageNow.vz ?? 0) : latest.velocity.vz;
            const vzK = isTrackingStage2 && uStageNow ? -(uStageNow.vy ?? 0) : -latest.velocity.vy;

            const orb = propagateTwoBodyOrbitThree(
              [ox, oy, oz],
              [vxK, vyK, vzK],
              180,
              earthMesh.position.y
            );
            const oCount = Math.min(orb.pointsThree.length, PREDICTED_ARC_MAX_POINTS + 1);
            let written = 0;
            for (let i = 0; i < oCount; i++) {
              const [px, py, pz] = orb.pointsThree[i];
              predArcRawCoords[written * 3] = px - ox;
              predArcRawCoords[written * 3 + 1] = py - oy;
              predArcRawCoords[written * 3 + 2] = pz - oz;
              written++;
            }

            if (written >= 2) {
              const smoothCount = writeCatmullRomCurve(
                predArcRawCoords,
                written,
                predArcSmoothCoords,
                predArcSmoothMaxPts,
                2
              );
              let firstOut = -1;
              for (let i = 0; i < smoothCount; i++) {
                if (
                  distToBoosterCapsule(
                    predArcSmoothCoords[i * 3],
                    predArcSmoothCoords[i * 3 + 1],
                    predArcSmoothCoords[i * 3 + 2]
                  ) >= capClearRadius
                ) {
                  firstOut = i;
                  break;
                }
              }
              // For a closed 360° ring, also trim trailing vertices re-entering the aft capsule
              let endCount = smoothCount;
              if (orb.isClosedOrbit && firstOut >= 0) {
                while (
                  endCount > firstOut + 2 &&
                  distToBoosterCapsule(
                    predArcSmoothCoords[(endCount - 1) * 3],
                    predArcSmoothCoords[(endCount - 1) * 3 + 1],
                    predArcSmoothCoords[(endCount - 1) * 3 + 2]
                  ) < capClearRadius
                ) {
                  endCount--;
                }
              }

              if (firstOut >= 0 && endCount - firstOut >= 2) {
                let sIdx = firstOut;
                if (firstOut > 0) {
                  const [bx, by, bz] = findCapsuleBoundaryPoint(
                    predArcSmoothCoords[(firstOut - 1) * 3],
                    predArcSmoothCoords[(firstOut - 1) * 3 + 1],
                    predArcSmoothCoords[(firstOut - 1) * 3 + 2],
                    predArcSmoothCoords[firstOut * 3],
                    predArcSmoothCoords[firstOut * 3 + 1],
                    predArcSmoothCoords[firstOut * 3 + 2]
                  );
                  sIdx = firstOut - 1;
                  predArcSmoothCoords[sIdx * 3] = bx;
                  predArcSmoothCoords[sIdx * 3 + 1] = by;
                  predArcSmoothCoords[sIdx * 3 + 2] = bz;
                }
                predArcLine.visible = predArcRibbon.updateFromPolyline(
                  predArcSmoothCoords,
                  endCount,
                  sIdx
                );
                const lastIdx = (endCount - 1) * 3;
                predEndLocal.set(
                  predArcSmoothCoords[lastIdx],
                  predArcSmoothCoords[lastIdx + 1],
                  predArcSmoothCoords[lastIdx + 2]
                );
                predHasImpact = !orb.isClosedOrbit && Boolean(orb.impactThree);
              } else {
                predArcLine.visible = false;
                predHasImpact = false;
              }
            } else {
              predArcLine.visible = false;
              predHasImpact = false;
            }

            const curAltKepler =
              isTrackingStage2 && uStageNow ? (uStageNow.altitude_m ?? 0) : latest.pose.z;
            if (
              orb.apoapsisThree &&
              (orb.isClosedOrbit || orb.apoapsisAltM > curAltKepler + 400)
            ) {
              apogeeTargetPos.set(
                orb.apoapsisThree[0],
                orb.apoapsisThree[1],
                orb.apoapsisThree[2]
              );
              apogeeLabelAltM = orb.apoapsisAltM;
              if (!apogeeSmoothInit) {
                apogeeMarker.position.copy(apogeeTargetPos);
                apogeeSmoothInit = true;
              }
              apogeeMarker.visible = true;
            } else {
              apogeeMarker.visible = false;
              apogeeSmoothInit = false;
            }

            if (orb.isClosedOrbit && orb.periapsisThree) {
              periapsisTargetPos.set(
                orb.periapsisThree[0],
                orb.periapsisThree[1],
                orb.periapsisThree[2]
              );
              periapsisLabelAltM = orb.periapsisAltM;
              if (!periapsisSmoothInit) {
                periapsisMarker.position.copy(periapsisTargetPos);
                periapsisSmoothInit = true;
              }
              periapsisMarker.visible = true;
            } else {
              periapsisMarker.visible = false;
              periapsisSmoothInit = false;
            }
            impactRing.visible = predArcLine.visible && predHasImpact;
          } else if (latest.pose.agl_m > 1.2 || speed > 1.5) {
            const pred = predictBallisticArcEnu(
              latest.pose.x,
              latest.pose.y,
              latest.pose.z,
              latest.velocity.vx,
              latest.velocity.vy,
              latest.velocity.vz,
              PREDICTED_ARC_MAX_POINTS
            );
            const pCount = Math.min(pred.pointsEnu.length, PREDICTED_ARC_MAX_POINTS + 2);
            if (pCount >= 2) {
              const [ox, oy, oz] = enuToThreeCurvedCoords(
                latest.pose.x,
                latest.pose.y,
                latest.pose.z
              );
              let written = 0;
              let prevX = 0;
              let prevY = 0;
              let prevZ = 0;
              for (let i = 0; i < pCount; i++) {
                const [ex, ey, ez] = pred.pointsEnu[i];
                // Clamp ground contact cleanly to pad/deck elevation (+0.36 m) so the
                // cyan arc terminates right on the surface instead of poking below the deck.
                const [vx, vy, vz] = enuToThreeCurvedCoords(ex, ey, Math.max(0.36, ez));
                const lx = vx - ox;
                const ly = vy - oy;
                const lz = vz - oz;
                const stepDist = Math.hypot(lx - prevX, ly - prevY, lz - prevZ);
                if (i === pCount - 1 && written >= 2 && stepDist < 2.0) {
                  // Merge tiny final fraction into exact impact vertex to prevent Catmull-Rom overshoot
                  predArcRawCoords[(written - 1) * 3] = lx;
                  predArcRawCoords[(written - 1) * 3 + 1] = ly;
                  predArcRawCoords[(written - 1) * 3 + 2] = lz;
                  prevX = lx;
                  prevY = ly;
                  prevZ = lz;
                } else if (i === 0 || i === pCount - 1 || stepDist >= 1.0) {
                  predArcRawCoords[written * 3] = lx;
                  predArcRawCoords[written * 3 + 1] = ly;
                  predArcRawCoords[written * 3 + 2] = lz;
                  prevX = lx;
                  prevY = ly;
                  prevZ = lz;
                  written++;
                }
              }
              if (written >= 2) {
                const smoothCount = writeCatmullRomCurve(
                  predArcRawCoords,
                  written,
                  predArcSmoothCoords,
                  predArcSmoothMaxPts,
                  3
                );
                // Trim leading vertices inside the 1.8 m booster clearance capsule
                let firstOut = -1;
                for (let i = 0; i < smoothCount; i++) {
                  if (
                    distToBoosterCapsule(
                      predArcSmoothCoords[i * 3],
                      predArcSmoothCoords[i * 3 + 1],
                      predArcSmoothCoords[i * 3 + 2]
                    ) >= capClearRadius
                  ) {
                    firstOut = i;
                    break;
                  }
                }
                if (firstOut >= 0 && smoothCount - firstOut >= 2) {
                  let startIdx = firstOut;
                  if (firstOut > 0) {
                    const [bx, by, bz] = findCapsuleBoundaryPoint(
                      predArcSmoothCoords[(firstOut - 1) * 3],
                      predArcSmoothCoords[(firstOut - 1) * 3 + 1],
                      predArcSmoothCoords[(firstOut - 1) * 3 + 2],
                      predArcSmoothCoords[firstOut * 3],
                      predArcSmoothCoords[firstOut * 3 + 1],
                      predArcSmoothCoords[firstOut * 3 + 2]
                    );
                    startIdx = firstOut - 1;
                    predArcSmoothCoords[startIdx * 3] = bx;
                    predArcSmoothCoords[startIdx * 3 + 1] = by;
                    predArcSmoothCoords[startIdx * 3 + 2] = bz;
                  }
                  predArcLine.visible = predArcRibbon.updateFromPolyline(
                    predArcSmoothCoords,
                    smoothCount,
                    startIdx
                  );

                  // Exact final vertex of predArcLine so impactRing stays 100% locked to the tip
                  const lastIdx = (smoothCount - 1) * 3;
                  predEndLocal.set(
                    predArcSmoothCoords[lastIdx],
                    predArcSmoothCoords[lastIdx + 1],
                    predArcSmoothCoords[lastIdx + 2]
                  );
                  predHasImpact = Boolean(pred.impactEnu);
                } else {
                  predArcLine.visible = false;
                  predHasImpact = false;
                }
              } else {
                predArcLine.visible = false;
                predHasImpact = false;
              }
            } else {
              predArcLine.visible = false;
              predHasImpact = false;
            }

            // Compare local ENU altitude (consistent at LZ-1 and 120 km offshore ASDS-01) and
            // strictly hide the yellow apogee marker during descent (`vz <= 3.5 m/s`)
            const hasRealFutureApogee =
              latest.velocity.vz > 3.5 && pred.apogeeAltM > latest.pose.z + 12.0;

            if (hasRealFutureApogee) {
              const apThree = enuToThree(...pred.apogeeEnu);
              apogeeTargetPos.copy(apThree);
              apogeeLabelAltM = Math.max(0, pred.apogeeAltM - 24.6);
              if (!apogeeSmoothInit) {
                apogeeMarker.position.copy(apThree);
                apogeeSmoothInit = true;
              }
              apogeeMarker.visible = true;
            } else {
              apogeeMarker.visible = false;
              apogeeSmoothInit = false;
            }
            periapsisMarker.visible = false;
            periapsisSmoothInit = false;

            impactRing.visible = predArcLine.visible && predHasImpact;
          } else {
            predArcLine.visible = false;
            apogeeMarker.visible = false;
            apogeeSmoothInit = false;
            periapsisMarker.visible = false;
            periapsisSmoothInit = false;
            impactRing.visible = false;
            predHasImpact = false;
          }
        }
        // Keep predicted arc glued to active vehicle (`s2PosTmp` in Stage 2 stream, `smoothPos` in Stage 1)
        const markerAlpha = 1 - Math.exp(-16 * frameDt);
        if (predArcLine.visible) {
          predArcLine.position.copy(isTrackingStage2 ? s2PosTmp : smoothPos);
        }
        if (apogeeMarker.visible) {
          apogeeMarker.position.lerp(apogeeTargetPos, markerAlpha);
          const apScale = Math.max(
            1.8,
            Math.min(140_000, camera.position.distanceTo(apogeeMarker.position) * 0.007)
          );
          apogeeMarker.scale.setScalar(apScale);
        }
        if (periapsisMarker.visible) {
          periapsisMarker.position.lerp(periapsisTargetPos, markerAlpha);
          const peScale = Math.max(
            1.8,
            Math.min(140_000, camera.position.distanceTo(periapsisMarker.position) * 0.007)
          );
          periapsisMarker.scale.setScalar(peScale);
        }
        if (!isTrackingStage2 && latest.pose.z <= 100_000 && predArcLine.visible && predHasImpact) {
          impactRing.visible = true;
          impactRing.position.copy(smoothPos).add(predEndLocal);
          impactRing.position.y = Math.max(
            impactRing.position.y,
            earthSurfaceYAt(impactRing.position.x, impactRing.position.z, 0.36)
          );
          const impScale = Math.max(
            2.6,
            Math.min(220_000, camera.position.distanceTo(impactRing.position) * 0.012)
          );
          impactRing.scale.setScalar(impScale);
        } else {
          impactRing.visible = false;
        }

        // Camera Modes: Follow uses exact delta-tracking + altitude-adaptive surface tilt
        // (Stage 1: LZ-1/ASDS landing orientation; Stage 2: curved Earth-radial orbital & sat framing)
        if (cameraModeRef.current === "follow") {
          if (followSnapNonceRef.current !== lastFollowSnapNonce) {
            lastFollowSnapNonce = followSnapNonceRef.current;
            followAutoOrient = true;
          }

          if (isTrackingStage2) {
            // Spherical-Earth-aware orbital chase camera framing Stage 2, Fairing Sep & Deploying Satellite
            s2LocalUpTmp.copy(s2FocusPos).sub(earthMesh.position).normalize();
            s2LocalSideTmp.set(0, 0, 1); // Southward (+Z) orbital side view
            s2LocalEastTmp.crossVectors(s2LocalUpTmp, s2LocalSideTmp).normalize();
            // Slightly elevated oblique side-front view so curved glowing Earth limb sits cleanly below
            const satZoomT = Math.min(1, Math.max(0, s2SmoothSat));
            followDesiredDir
              .copy(s2LocalSideTmp)
              .multiplyScalar(0.84)
              .addScaledVector(s2LocalUpTmp, 0.34 - 0.08 * satZoomT)
              .addScaledVector(s2LocalEastTmp, -0.34 + 0.72 * satZoomT)
              .normalize();

            const targetDist = 48.0 - satZoomT * 24.0; // 48 m for Stage 2/Fairing -> 24 m close-up on Satellite!
            if (!followInitialized) {
              followAutoOrient = true;
              camera.position.copy(s2FocusPos).addScaledVector(followDesiredDir, targetDist);
              controls.target.copy(s2FocusPos);
              prevFollowPos.copy(s2FocusPos);
              followInitialized = true;
            } else {
              followDelta.copy(s2FocusPos).sub(prevFollowPos);
              camera.position.add(followDelta);
              controls.target.copy(s2FocusPos);
              prevFollowPos.copy(s2FocusPos);

              if (followAutoOrient) {
                followCurrentOffset.copy(camera.position).sub(s2FocusPos);
                const curR = Math.max(10.0, Math.min(5000.0, followCurrentOffset.length()));
                const nextR = curR + (targetDist - curR) * (1.0 - Math.exp(-2.0 * frameDt));
                const currentDir = followCurrentOffset.normalize();
                const orientAlpha = 1.0 - Math.exp(-2.6 * frameDt);
                currentDir.lerp(followDesiredDir, orientAlpha).normalize();
                camera.position.copy(s2FocusPos).addScaledVector(currentDir, nextR);
              }
            }
          } else {
            // Compute altitude-adaptive viewing direction for Stage 1 Booster RTLS:
            const aglM = Math.max(0, latest.pose.agl_m);
            const logLow =
              1.0 -
              Math.min(
                1.0,
                Math.max(0.0, Math.log10(Math.max(35.0, aglM) / 35.0) / Math.log10(65000.0 / 35.0))
              );
            const elevDeg = 24.0 + logLow * 31.0; // 24° (high) -> 40° (2.5 km) -> 55° (touchdown)
            const elevRad = elevDeg * DEG_TO_RAD;

            const isAsdsMission = latest.run_id === ASDS_OCISLY_RUN_ID;
            const tgtPadX = isAsdsMission ? ASDS_OCISLY_X_M : 0;
            const tgtPadZ = isAsdsMission ? -ASDS_OCISLY_Y_M : 0;
            const relPadX = smoothPos.x - tgtPadX;
            const relPadZ = smoothPos.z - tgtPadZ;
            const horizDist = Math.hypot(relPadX, relPadZ);
            if (horizDist > 5.0) {
              followAwayDir.set(relPadX / horizDist, 0, relPadZ / horizDist);
              if (followAwayDir.x >= 0) {
                followSideDir.set(-followAwayDir.z, 0, followAwayDir.x);
              } else {
                followSideDir.set(followAwayDir.z, 0, -followAwayDir.x);
              }
              const padBias = 0.30 + logLow * 0.34;
              followHorizDir
                .copy(followSideDir)
                .lerp(followAwayDir, padBias)
                .normalize();
              const padWeight = Math.min(1.0, Math.max(0.0, (horizDist - 15.0) / 165.0));
              followHorizDir
                .copy(followBaseHorizDir)
                .lerp(followHorizDir, padWeight)
                .normalize();
            } else {
              followHorizDir.copy(followBaseHorizDir);
            }

            const cosElev = Math.cos(elevRad);
            const sinElev = Math.sin(elevRad);
            followDesiredDir.set(
              followHorizDir.x * cosElev,
              sinElev,
              followHorizDir.z * cosElev
            );

            const defaultFollowDist = 82.0;
            if (!followInitialized) {
              followAutoOrient = true;
              camera.position
                .copy(smoothPos)
                .addScaledVector(followDesiredDir, defaultFollowDist);
              controls.target.copy(smoothPos);
              prevFollowPos.copy(smoothPos);
              followInitialized = true;
            } else {
              followDelta.copy(smoothPos).sub(prevFollowPos);
              camera.position.add(followDelta);
              controls.target.copy(smoothPos);
              prevFollowPos.copy(smoothPos);

              if (followAutoOrient) {
                followCurrentOffset.copy(camera.position).sub(smoothPos);
                const currentRadius = Math.max(18.0, Math.min(5000.0, followCurrentOffset.length()));
                const currentDir = followCurrentOffset.normalize();
                const orientAlpha = 1.0 - Math.exp(-2.8 * frameDt);
                currentDir.lerp(followDesiredDir, orientAlpha).normalize();
                camera.position.copy(smoothPos).addScaledVector(currentDir, currentRadius);
              }
            }
          }
        } else {
          followInitialized = false;
          followAutoOrient = true;
          const isAsdsNow = latest.run_id === ASDS_OCISLY_RUN_ID;
          const padOriginX = isAsdsNow ? ASDS_OCISLY_X_M : 0;
          const padOriginZ = isAsdsNow ? -ASDS_OCISLY_Y_M : 0;
          const padOriginY = isAsdsNow ? asdsSurfaceY : 0;
          if (cameraModeRef.current === "pad") {
            const [sx, sy, sz] = VIEWPORT_DEFAULTS.snapPadCameraPos;
            camera.position.lerp(
              new THREE.Vector3(padOriginX + sx, padOriginY + sy, padOriginZ + sz),
              0.08
            );
            controls.target.lerp(new THREE.Vector3(padOriginX, padOriginY + 14, padOriginZ), 0.12);
          } else if (cameraModeRef.current === "top") {
            const [tx, ty, tz] = VIEWPORT_DEFAULTS.topDownCameraPos;
            camera.position.lerp(
              new THREE.Vector3(padOriginX + tx, padOriginY + ty, padOriginZ + tz),
              0.08
            );
            controls.target.lerp(new THREE.Vector3(padOriginX, padOriginY, padOriginZ), 0.12);
          } else if (cameraModeRef.current === "coast") {
            camera.position.lerp(new THREE.Vector3(...VIEWPORT_DEFAULTS.coastCameraPos), 0.07);
            controls.target.lerp(new THREE.Vector3(0, 12, 0), 0.10);
          } else if (cameraModeRef.current === "globe") {
            camera.position.lerp(new THREE.Vector3(...VIEWPORT_DEFAULTS.globeCameraPos), 0.06);
            controls.target.lerp(new THREE.Vector3(0, -EARTH_RADIUS_M, 0), 0.08);
          }
        }

        // Show elongated yellow directional triangle whenever camera zooms far enough out
        // (> 520 m) that the active spacecraft (Stage 1 or Stage 2) becomes small/imperceptible.
        const beaconPos = isTrackingStage2 ? s2PosTmp : smoothPos;
        const beaconQuat = isTrackingStage2 ? s2QuatTmp : smoothQuat;
        const camDistToBooster = camera.position.distanceTo(beaconPos);
        if (camDistToBooster > 520) {
          orbitalBeacon.visible = true;
          orbitalBeacon.position.copy(beaconPos);

          markerNoseDir.set(0, 1, 0).applyQuaternion(beaconQuat).normalize();
          markerToCam.copy(camera.position).sub(beaconPos).normalize();
          markerRight.crossVectors(markerNoseDir, markerToCam);
          if (markerRight.lengthSq() < 1e-5) {
            markerRight.set(1, 0, 0).applyQuaternion(beaconQuat);
          }
          markerRight.normalize();
          markerFaceNormal.crossVectors(markerRight, markerNoseDir).normalize();
          markerBasis.makeBasis(markerRight, markerNoseDir, markerFaceNormal);
          orbitalBeacon.quaternion.setFromRotationMatrix(markerBasis);

          const bScale = Math.max(8.5, Math.min(260_000, camDistToBooster * 0.0145));
          orbitalBeacon.scale.setScalar(bScale);
        } else {
          orbitalBeacon.visible = false;
        }
      }

      // Render persistent entire-flight flown trajectory curve using a two-layer flicker-free
      // architecture:
      //   1. `trailLine`: immutable frozen history strictly BEHIND `smoothPos` (zero hairpin
      //      reversals, zero zero-length NaN segments, rebuilt ONLY when a new point commits).
      //   2. `trailTipLine`: zero-allocation 60 FPS connector bridging the last frozen history
      //      vertex smoothly to the exact 1.8 m booster clearance capsule boundary!
      const trailAcc = persistentTrailRef.current;
      const persistedPts = trailAcc.points;
      const count = Math.min(persistedPts.length, TRAIL_MAX_POINTS);
      const trailIsStage2 = trailAcc.stream === "stage2" && Boolean(telemetryRef.current?.upper_stage?.present);
      if (!showOrbitRef.current || count < 2) {
        trailLine.visible = false;
        trailTipLine.visible = false;
        trailHasHistEnd = false;
        if (count < 2) lastTrailCount = count;
      } else {
        const activeTrailPos = trailIsStage2 ? s2PosTmp : smoothPos;
        const activeTrailQuat = trailIsStage2 ? s2QuatTmp : smoothQuat;
        const activeTrailVel = trailIsStage2 ? s2VelTmp : currVelThree;

        // Anchor trailOrigin cleanly per (runId, stream); for 300 km LEO Stage 2 quantize
        // anchor to 50 km grid around Stage 2 so float32 precision stays sub-centimeter even at 3,000 km!
        const s2QuantX = Math.round(activeTrailPos.x / 50_000) * 50_000;
        const s2QuantY = Math.round(activeTrailPos.y / 50_000) * 50_000;
        const s2QuantZ = Math.round(activeTrailPos.z / 50_000) * 50_000;
        const s2AnchorShifted =
          trailIsStage2 &&
          (Math.abs(s2QuantX - trailOrigin.x) > 100 ||
            Math.abs(s2QuantY - trailOrigin.y) > 100 ||
            Math.abs(s2QuantZ - trailOrigin.z) > 100);

        if (
          !trailAnchorInit ||
          trailAnchorRunId !== trailAcc.runId ||
          trailAnchorStream !== trailAcc.stream ||
          s2AnchorShifted
        ) {
          if (trailIsStage2) {
            trailOrigin.set(s2QuantX, s2QuantY, s2QuantZ);
          } else {
            const isAsdsTrail =
              trailAcc.runId === ASDS_OCISLY_RUN_ID ||
              telemetryRef.current?.ocean_deck?.target_pad === "ASDS-01";
            const ax = isAsdsTrail ? ASDS_OCISLY_X_M : 0;
            const az = isAsdsTrail ? -ASDS_OCISLY_Y_M : 0;
            trailOrigin.set(ax, earthSurfaceYAt(ax, az, 0), az);
          }
          trailLine.position.copy(trailOrigin);
          trailTipLine.position.copy(trailOrigin);
          trailAnchorInit = true;
          trailAnchorRunId = trailAcc.runId;
          trailAnchorStream = trailAcc.stream;
          lastTrailCount = -1;
          lastTrailRunId = "";
          trailHasHistEnd = false;
        }

        const boosterLocalX = activeTrailPos.x - trailOrigin.x;
        const boosterLocalY = activeTrailPos.y - trailOrigin.y;
        const boosterLocalZ = activeTrailPos.z - trailOrigin.z;
        const trailAxis = markerNoseDir.set(0, 1, 0).applyQuaternion(activeTrailQuat).normalize();
        const tCapSMin = trailIsStage2 ? -3.2 : baseY - nozzleLen + radius;
        const tCapSMax = trailIsStage2 ? 24.0 : topY - radius;
        const tCapClearR = radius + (trailIsStage2 ? 2.4 : 1.8);
        const trailDistCap = (lx: number, ly: number, lz: number): number => {
          const dx = lx - boosterLocalX;
          const dy = ly - boosterLocalY;
          const dz = lz - boosterLocalZ;
          const proj = dx * trailAxis.x + dy * trailAxis.y + dz * trailAxis.z;
          const s = Math.max(tCapSMin, Math.min(tCapSMax, proj));
          return Math.hypot(dx - trailAxis.x * s, dy - trailAxis.y * s, dz - trailAxis.z * s);
        };

        // Determine the last historical point strictly BEHIND the active vehicle & outside its capsule
        // so high-speed 4x/8x playback NEVER folds backward onto smoothPos/s2PosTmp!
        const velMag = activeTrailVel.length();
        const velDirX = velMag > 0.5 ? activeTrailVel.x / velMag : 0;
        const velDirY = velMag > 0.5 ? activeTrailVel.y / velMag : 0;
        const velDirZ = velMag > 0.5 ? activeTrailVel.z / velMag : 0;

        let committedCount = count;
        if (smoothInitialized) {
          while (committedCount > 0) {
            const [vx, vy, vz] = persistedPts[committedCount - 1];
            const lx = vx - trailOrigin.x;
            const ly = vy - trailOrigin.y;
            const lz = vz - trailOrigin.z;
            const aheadDot =
              velMag > 0.5
                ? (lx - boosterLocalX) * velDirX +
                  (ly - boosterLocalY) * velDirY +
                  (lz - boosterLocalZ) * velDirZ
                : -1.0;
            const capDist = trailDistCap(lx, ly, lz);
            if (aheadDot > -0.5 || capDist < tCapClearR + 0.6) {
              committedCount--;
            } else {
              break;
            }
          }
        }

        // Rebuild immutable historical `trailLine` ONLY when committed history length or stream changes
        if (
          committedCount !== lastTrailCount ||
          trailAcc.runId !== lastTrailRunId ||
          trailAcc.stream !== lastTrailStream ||
          (!trailLine.visible && committedCount >= 2)
        ) {
          lastTrailCount = committedCount;
          lastTrailRunId = trailAcc.runId;
          lastTrailStream = trailAcc.stream;
          lastTrailSimTime = trailAcc.lastSimTime;

          if (committedCount >= 2) {
            let written = 0;
            let prevX = 0;
            let prevY = 0;
            let prevZ = 0;
            for (let i = 0; i < committedCount; i++) {
              const [vx, vy, vz, , heatScore] = persistedPts[i];
              const lx = vx - trailOrigin.x;
              const ly = vy - trailOrigin.y;
              const lz = vz - trailOrigin.z;
              if (written === 0 || Math.hypot(lx - prevX, ly - prevY, lz - prevZ) >= 1.0) {
                trailRawCoords[written * 3] = lx;
                trailRawCoords[written * 3 + 1] = ly;
                trailRawCoords[written * 3 + 2] = lz;
                trailRawHeat[written] = heatScore;
                prevX = lx;
                prevY = ly;
                prevZ = lz;
                written++;
              }
            }

            if (written >= 2) {
              const smoothCount = writeCatmullRomCurve(
                trailRawCoords,
                written,
                trailSmoothCoords,
                trailSmoothMaxPts,
                2
              );
              // Final vertex deduplication guarantees ZERO degenerate 0-length Line2 segments
              // while interpolating Mach/aerothermal heat-flux RGB vertex colors smoothly!
              let dedupCount = 0;
              let dpx = 0;
              let dpy = 0;
              let dpz = 0;
              const maxRawIdx = Math.max(1, written - 1);
              const maxSmoothIdx = Math.max(1, smoothCount - 1);
              for (let i = 0; i < smoothCount; i++) {
                const sx = trailSmoothCoords[i * 3];
                const sy = trailSmoothCoords[i * 3 + 1];
                const sz = trailSmoothCoords[i * 3 + 2];
                if (
                  dedupCount === 0 ||
                  Math.hypot(sx - dpx, sy - dpy, sz - dpz) >= 0.45
                ) {
                  trailSmoothCoords[dedupCount * 3] = sx;
                  trailSmoothCoords[dedupCount * 3 + 1] = sy;
                  trailSmoothCoords[dedupCount * 3 + 2] = sz;
                  const fracRaw = (i / maxSmoothIdx) * maxRawIdx;
                  const r0 = Math.min(maxRawIdx, Math.floor(fracRaw));
                  const r1 = Math.min(maxRawIdx, r0 + 1);
                  const hInterp =
                    trailRawHeat[r0] + (trailRawHeat[r1] - trailRawHeat[r0]) * (fracRaw - r0);
                  writeHeatScoreRgb(hInterp, trailSmoothColors, dedupCount * 3);
                  dpx = sx;
                  dpy = sy;
                  dpz = sz;
                  dedupCount++;
                }
              }

              if (dedupCount >= 2) {
                trailLine.visible = trailRibbon.updateFromPolyline(
                  trailSmoothCoords,
                  dedupCount,
                  0,
                  trailSmoothColors
                );
                trailLastHistLocal.set(
                  trailSmoothCoords[(dedupCount - 1) * 3],
                  trailSmoothCoords[(dedupCount - 1) * 3 + 1],
                  trailSmoothCoords[(dedupCount - 1) * 3 + 2]
                );
                trailHasHistEnd = true;
              } else {
                trailLine.visible = false;
                trailHasHistEnd = false;
              }
            } else {
              trailLine.visible = false;
              trailHasHistEnd = false;
            }
          } else {
            trailLine.visible = false;
            trailHasHistEnd = false;
            if (committedCount === 1) {
              const [vx, vy, vz] = persistedPts[0];
              trailLastHistLocal.set(vx - trailOrigin.x, vy - trailOrigin.y, vz - trailOrigin.z);
              trailHasHistEnd = true;
            }
          }
        }

        // Update 60 FPS zero-allocation smooth tip connector from last frozen history vertex
        // right up to the exact 1.8 m booster clearance capsule boundary!
        if (smoothInitialized && trailHasHistEnd) {
          const ax = trailLastHistLocal.x;
          const ay = trailLastHistLocal.y;
          const az = trailLastHistLocal.z;
          const bx = boosterLocalX;
          const by = boosterLocalY;
          const bz = boosterLocalZ;
          const totalGap = Math.hypot(bx - ax, by - ay, bz - az);

          if (totalGap >= 0.4 && trailDistCap(ax, ay, az) >= tCapClearR) {
            let lo = 0.0;
            let hi = 1.0;
            for (let iter = 0; iter < 7; iter++) {
              const mid = 0.5 * (lo + hi);
              if (trailDistCap(ax + (bx - ax) * mid, ay + (by - ay) * mid, az + (bz - az) * mid) >= tCapClearR) {
                lo = mid;
              } else {
                hi = mid;
              }
            }
            const tHit = 0.5 * (lo + hi);
            const ex = ax + (bx - ax) * tHit;
            const ey = ay + (by - ay) * tHit;
            const ez = az + (bz - az) * tHit;
            const tipLen = Math.hypot(ex - ax, ey - ay, ez - az);
            if (tipLen >= 0.25) {
              const tipAttr = trailTipGeometry.getAttribute(
                "instanceStart"
              ) as THREE.InterleavedBufferAttribute;
              const arr = tipAttr.data.array as Float32Array;
              const tipColorAttr = trailTipGeometry.getAttribute(
                "instanceColorStart"
              ) as THREE.InterleavedBufferAttribute | undefined;
              const liveFrame = telemetryRef.current;
              const tipHeat = liveFrame
                ? computeTrailHeatScore(liveFrame, trailAcc.stream)
                : 0.0;
              writeHeatScoreRgb(tipHeat, trailTmpColor, 0);
              const cArr = tipColorAttr ? (tipColorAttr.data.array as Float32Array) : null;
              for (let seg = 0; seg < TRAIL_TIP_PTS - 1; seg++) {
                const u0 = seg / (TRAIL_TIP_PTS - 1);
                const u1 = (seg + 1) / (TRAIL_TIP_PTS - 1);
                const base = seg * 6;
                arr[base + 0] = ax + (ex - ax) * u0;
                arr[base + 1] = ay + (ey - ay) * u0;
                arr[base + 2] = az + (ez - az) * u0;
                arr[base + 3] = ax + (ex - ax) * u1;
                arr[base + 4] = ay + (ey - ay) * u1;
                arr[base + 5] = az + (ez - az) * u1;
                if (cArr) {
                  cArr[base + 0] = trailTmpColor[0];
                  cArr[base + 1] = trailTmpColor[1];
                  cArr[base + 2] = trailTmpColor[2];
                  cArr[base + 3] = trailTmpColor[0];
                  cArr[base + 4] = trailTmpColor[1];
                  cArr[base + 5] = trailTmpColor[2];
                }
              }
              tipAttr.data.needsUpdate = true;
              if (tipColorAttr) tipColorAttr.data.needsUpdate = true;
              trailTipLine.visible = true;
            } else {
              trailTipLine.visible = false;
            }
          } else {
            trailTipLine.visible = false;
          }
        } else {
          trailTipLine.visible = false;
        }
      }

      // Position onboard Stage-1 Separation Camera looking straight at Stage 2 & Payload
      // (Stage 2 pose & kinematics are already updated before Camera Follow above!)
      const uStage = telemetryRef.current?.upper_stage;
      if (uStage?.present && smoothInitialized) {
        s1SideWorld.set(1, 0, 0).applyQuaternion(smoothQuat).normalize();
        s2UpTmp.set(0, 1, 0).applyQuaternion(s2QuatTmp).normalize();
        if (uStage.attached) {
          upperStagePipCam.position
            .copy(smoothPos)
            .addScaledVector(s1UpWorld, topY - 4.5)
            .addScaledVector(s1SideWorld, radius + 3.2);
          s2LookTarget.copy(s2PosTmp).addScaledVector(s2UpTmp, 12.0);
        } else {
          upperStagePipCam.position
            .copy(smoothPos)
            .addScaledVector(s1UpWorld, topY + 2.2)
            .addScaledVector(s1SideWorld, radius + 1.4);
          s2LookTarget.copy(s2PosTmp).addScaledVector(s2UpTmp, 4.5);
        }
        upperStagePipCam.up.copy(s1SideWorld);
        upperStagePipCam.lookAt(s2LookTarget);
      }

      // Animate LC-39A Strongback Umbilical Tower retraction smoothly at 60 FPS (T+1.0s -> T+5.8s)
      const isLaunchRun = telemetryRef.current?.run_id === FULL_LAUNCH_RTLS_RUN_ID;
      const rawRetract = isLaunchRun ? Math.max(0, Math.min(1, (smoothSimTimeS - 1.0) / 4.8)) : 0.15;
      const retractFrac =
        rawRetract < 0.5
          ? 4 * rawRetract * rawRetract * rawRetract
          : 1 - Math.pow(-2 * rawRetract + 2, 3) / 2;
      launchPadAssembly.update(retractFrac, performance.now() * 0.001);

      // Render Magenta Full Planned Trajectory Ribbon for the ACTIVE stage (mutually exclusive with Orbit!)
      const plannedFrames = plannedTrajectoryRef.current;
      const plannedStream: MissionStreamMode =
        activeStreamRef.current === "stage2" &&
        Boolean(plannedFrames[0]?.upper_stage?.present)
          ? "stage2"
          : "stage1";
      if (!showTrajectoryRef.current || plannedFrames.length < 2) {
        plannedTrajLine.visible = false;
      } else {
        const pRunId = plannedFrames[0]?.run_id ?? "";
        const pLen = plannedFrames.length;
        if (
          pRunId !== lastPlannedRunId ||
          pLen !== lastPlannedCount ||
          plannedStream !== lastPlannedStream ||
          !plannedTrajLine.visible
        ) {
          lastPlannedRunId = pRunId;
          lastPlannedCount = pLen;
          lastPlannedStream = plannedStream;
          const isAsdsPlan = pRunId === ASDS_OCISLY_RUN_ID && plannedStream === "stage1";
          const pax = isAsdsPlan ? ASDS_OCISLY_X_M : 0;
          const paz = isAsdsPlan ? -ASDS_OCISLY_Y_M : 0;
          const pay = earthSurfaceYAt(pax, paz, 0);
          plannedTrajLine.position.set(pax, pay, paz);

          // Downsample & deduplicate full planned flight path cleanly for Stage 1 or Stage 2
          const stepStride = Math.max(1, Math.floor(pLen / 900));
          let pw = 0;
          let pPrevX = 0;
          let pPrevY = 0;
          let pPrevZ = 0;
          for (let i = 0; i < pLen; i += stepStride) {
            const f = plannedFrames[i];
            const [vx, vy, vz] = framePointThreeForStream(f, plannedStream);
            const lx = vx - pax;
            const ly = vy - pay;
            const lz = vz - paz;
            if (pw === 0 || Math.hypot(lx - pPrevX, ly - pPrevY, lz - pPrevZ) >= 2.0) {
              plannedRawCoords[pw * 3] = lx;
              plannedRawCoords[pw * 3 + 1] = ly;
              plannedRawCoords[pw * 3 + 2] = lz;
              pPrevX = lx;
              pPrevY = ly;
              pPrevZ = lz;
              pw++;
            }
          }
          // Always include exact final trajectory point (LZ-1/ASDS landing or 300 km LEO orbital deploy)
          const lastF = plannedFrames[pLen - 1];
          const [lvx, lvy, lvz] = framePointThreeForStream(lastF, plannedStream);
          if (
            pw === 0 ||
            Math.hypot(lvx - pax - pPrevX, lvy - pay - pPrevY, lvz - paz - pPrevZ) >= 0.5
          ) {
            plannedRawCoords[pw * 3] = lvx - pax;
            plannedRawCoords[pw * 3 + 1] = lvy - pay;
            plannedRawCoords[pw * 3 + 2] = lvz - paz;
            pw++;
          }
          if (pw >= 2) {
            const smCnt = writeCatmullRomCurve(plannedRawCoords, pw, plannedSmoothCoords, 9000, 2);
            plannedTrajLine.visible = plannedTrajRibbon.updateFromPolyline(
              plannedSmoothCoords,
              smCnt
            );
          } else {
            plannedTrajLine.visible = false;
          }
        }
      }

      // Drive gentle per-star scintillation twinkling, Atlantic ocean wave drift & atmosphere fade
      starUniforms.uTime.value = performance.now() * 0.001;
      const od = telemetryRef.current?.ocean_deck;
      const simT = telemetryRef.current?.sim_time_s;
      asdsAssembly.update(
        frameDt,
        od
          ? {
              heaveM: od.heave_m,
              rollRad: od.roll_rad,
              pitchRad: od.pitch_rad,
              simTimeS: simT,
            }
          : undefined
      );

      const smoothstep = (e0: number, e1: number, x: number): number => {
        const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-6, e1 - e0)));
        return t * t * (3 - 2 * t);
      };

      const applyAtmosphereForCamPos = (camPos: THREE.Vector3) => {
        const distCenter = camPos.distanceTo(earthMesh.position);
        const altM = Math.max(0, distCenter - EARTH_RADIUS_M);
        skyDomeMesh.position.copy(camPos);
        skyLocalUpTmp.copy(camPos).sub(earthMesh.position).normalize();
        skyUniforms.uLocalUp.value.copy(skyLocalUpTmp);

        // Exact spherical Earth geometric horizon depression angle (-sin(theta_hor))
        const ratio = Math.min(1.0, EARTH_RADIUS_M / Math.max(EARTH_RADIUS_M, distCenter));
        const sinHorDip = Math.sqrt(Math.max(0, 1.0 - ratio * ratio));
        skyUniforms.uHorizonElev.value = -sinHorDip;

        // Low-altitude blue daytime sky (0-4 km) fading completely to obsidian space by 32 km
        skyUniforms.uSkyStrength.value = 1.0 - smoothstep(2_500, 32_000, altM);
        // Thin glowing Rayleigh Earth horizon limb active from 12 km -> 320 km, handing off cleanly
        // to the full 3D orbital globe halo (`atmoMesh`) once outside the 115 km Kármán shell!
        const limbIn = smoothstep(10_000, 32_000, altM);
        const limbOut = 1.0 - smoothstep(220_000, 520_000, altM);
        skyUniforms.uLimbStrength.value = limbIn * limbOut;

        // Hide stars near ground; smoothly reveal crisp stars from 8 km -> 30 km
        starUniforms.uStarVisibility.value = smoothstep(8_000, 30_000, altM);

        // Only engage the 3D orbital atmospheric shell when camera is well OUTSIDE its 115 km radius
        // so it NEVER paints deep space blue from the inside!
        const orbitalAtmoFade = smoothstep(175_000, 520_000, altM);
        atmoUniforms.uFade.value = orbitalAtmoFade;
        atmoMesh.visible = orbitalAtmoFade > 0.004;
        atmoInnerMesh.visible = orbitalAtmoFade > 0.004;
      };

      controls.update();
      applyAtmosphereForCamPos(camera.position);

      const fullW = cachedFullW;
      const fullH = cachedFullH;
      const isDualSplitActive =
        activeStreamRef.current === "dual" &&
        upperStageAssembly.group.visible &&
        fullW >= 200;

      if (isDualSplitActive) {
        // SpaceX-Style Simultaneous Split-Screen Broadcast:
        // Left 50% = Stage 1 Booster RTLS (LZ-1), Right 50% = Stage 2 300 km LEO / Sat Deploy
        const leftW = Math.floor(fullW / 2);
        const rightW = fullW - leftW;

        // 1. Render Left Half (Stage 1 Booster)
        camera.aspect = leftW / Math.max(1, fullH);
        camera.updateProjectionMatrix();
        applyAtmosphereForCamPos(camera.position);
        renderer.setRenderTarget(null);
        renderer.setScissorTest(true);
        renderer.setViewport(0, 0, leftW, fullH);
        renderer.setScissor(0, 0, leftW, fullH);
        renderer.render(scene, camera);

        // 2. Position & Render Right Half (Stage 2 + Split Fairing + Satellite @ 300 km LEO)
        s2LocalUpTmp.copy(s2FocusPos).sub(earthMesh.position).normalize();
        s2LocalSideTmp.set(0, 0, 1);
        s2LocalEastTmp.crossVectors(s2LocalUpTmp, s2LocalSideTmp).normalize();
        const satZoomT = Math.min(1, Math.max(0, s2SmoothSat));
        dualS2CamDirTmp
          .copy(s2LocalSideTmp)
          .multiplyScalar(0.84)
          .addScaledVector(s2LocalEastTmp, 0.36 + 0.14 * satZoomT)
          .addScaledVector(s2LocalUpTmp, 0.34 - 0.14 * satZoomT)
          .normalize();
        const dualDist =
          s2SmoothSat > 0.05
            ? 34.0 - 14.0 * Math.min(1, s2SmoothSat)
            : s2SmoothFairing > 0.05
              ? 68.0
              : 54.0;
        dualStage2Cam.aspect = rightW / Math.max(1, fullH);
        dualStage2Cam.updateProjectionMatrix();
        dualStage2Cam.position.copy(s2FocusPos).addScaledVector(dualS2CamDirTmp, dualDist);
        dualStage2Cam.up.copy(s2LocalUpTmp);
        dualStage2Cam.lookAt(s2FocusPos);

        // Hide Stage 1 LZ-1 trajectory overlays in the Stage 2 right pane
        const pTrailD = trailLine.visible;
        const pTipD = trailTipLine.visible;
        const pPredD = predArcLine.visible;
        const pPlanD = plannedTrajLine.visible;
        const pImpD = impactRing.visible;
        const pApoD = apogeeMarker.visible;
        const pPerD = periapsisMarker.visible;
        const pBcnD = orbitalBeacon.visible;
        trailLine.visible = false;
        trailTipLine.visible = false;
        predArcLine.visible = false;
        plannedTrajLine.visible = false;
        impactRing.visible = false;
        apogeeMarker.visible = false;
        periapsisMarker.visible = false;
        orbitalBeacon.visible = false;

        applyAtmosphereForCamPos(dualStage2Cam.position);
        renderer.setViewport(leftW, 0, rightW, fullH);
        renderer.setScissor(leftW, 0, rightW, fullH);
        renderer.render(scene, dualStage2Cam);

        trailLine.visible = pTrailD;
        trailTipLine.visible = pTipD;
        predArcLine.visible = pPredD;
        plannedTrajLine.visible = pPlanD;
        impactRing.visible = pImpD;
        apogeeMarker.visible = pApoD;
        periapsisMarker.visible = pPerD;
        orbitalBeacon.visible = pBcnD;

        camera.aspect = fullW / Math.max(1, fullH);
        camera.updateProjectionMatrix();
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, fullW, fullH);
        applyAtmosphereForCamPos(camera.position);

        if (apBadgeRef.current) apBadgeRef.current.style.display = "none";
        if (peBadgeRef.current) peBadgeRef.current.style.display = "none";
      } else {
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, fullW, fullH);
        if (composer) {
          composer.render();
        } else {
          renderer.render(scene, camera);
        }

        // Project KSP-style 3D Ap / Pe orbital nodes onto crisp zero-re-render floating DOM badges
        const updateOrbitalBadge = (
          el: HTMLDivElement | null,
          marker: THREE.Mesh,
          prefix: string,
          altM: number
        ) => {
          if (!el) return;
          const camDist = camera.position.distanceTo(marker.position);
          // Only show floating orbital Ap/Pe tags when zoomed out to orbital/high-alt scale
          if (!marker.visible || camDist < 8_000) {
            el.style.display = "none";
            return;
          }
          projNodeTmp.copy(marker.position).project(camera);
          if (
            projNodeTmp.z < -1 ||
            projNodeTmp.z > 1 ||
            Math.abs(projNodeTmp.x) > 0.96 ||
            Math.abs(projNodeTmp.y) > 0.94
          ) {
            el.style.display = "none";
            return;
          }
          const sx = (projNodeTmp.x * 0.5 + 0.5) * fullW;
          const sy = (-projNodeTmp.y * 0.5 + 0.5) * fullH;
          el.style.display = "block";
          el.style.transform = `translate3d(${sx.toFixed(1)}px, ${(sy - 18).toFixed(1)}px, 0) translate(-50%, -100%)`;
          el.textContent = `${prefix} ${(altM / 1000).toFixed(1)} km`;
        };
        updateOrbitalBadge(apBadgeRef.current, apogeeMarker, "Ap", apogeeLabelAltM);
        updateOrbitalBadge(peBadgeRef.current, periapsisMarker, "Pe", periapsisLabelAltM);
      }

      // Render live 60 FPS 3D onboard Interstage / Belly / Upper Stage PiP cameras via WebGL scissor
      const needReplayPip =
        !camerasRef.current && (showInterstageRef.current || showBellyRef.current);
      const needUpperPip =
        showUpperStageRef.current && Boolean(telemetryRef.current?.upper_stage?.present);
      if (needReplayPip || needUpperPip) {
        const pipKey = `${Number(!camerasRef.current && showInterstageRef.current)}-${Number(!camerasRef.current && showBellyRef.current)}-${Number(needUpperPip)}-${cachedFullW}x${cachedFullH}`;
        if (pipRectsDirty || pipKey !== prevPipKey) {
          prevPipKey = pipKey;
          pipRectsDirty = false;
          cachedPipRects.clear();
          const cRect = container.getBoundingClientRect();
          const measureSlot = (slotEl: HTMLDivElement | null) => {
            if (!slotEl) return;
            const sRect = slotEl.getBoundingClientRect();
            const vpW = Math.round(sRect.width);
            const vpH = Math.round(sRect.height);
            if (vpW >= 10 && vpH >= 10) {
              cachedPipRects.set(slotEl, {
                vpX: Math.round(sRect.left - cRect.left),
                vpY: Math.round(cRect.bottom - sRect.bottom),
                vpW,
                vpH,
              });
            }
          };
          measureSlot(interstageSlotRef.current);
          measureSlot(bellySlotRef.current);
          measureSlot(upperStageSlotRef.current);
        }
        const prevBeacon = orbitalBeacon.visible;
        const prevTrail = trailLine.visible;
        const prevTrailTip = trailTipLine.visible;
        const prevPred = predArcLine.visible;
        const prevPlanned = plannedTrajLine.visible;
        const prevImpact = impactRing.visible;
        const prevApogee = apogeeMarker.visible;
        const prevPeriapsis = periapsisMarker.visible;

        orbitalBeacon.visible = false;
        trailLine.visible = false;
        trailTipLine.visible = false;
        predArcLine.visible = false;
        plannedTrajLine.visible = false;
        impactRing.visible = false;
        apogeeMarker.visible = false;
        periapsisMarker.visible = false;

        boosterGroup.updateMatrixWorld(true);
        upperStageAssembly.group.updateMatrixWorld(true);

        const renderPipSlot = (slotEl: HTMLDivElement | null, pipCam: THREE.PerspectiveCamera) => {
          if (!slotEl) return;
          const rect = cachedPipRects.get(slotEl);
          if (!rect) return;
          const { vpX, vpY, vpW, vpH } = rect;
          pipCam.aspect = vpW / vpH;
          pipCam.updateProjectionMatrix();
          pipCam.getWorldPosition(pipWorldPos);
          applyAtmosphereForCamPos(pipWorldPos);
          renderer.setRenderTarget(null);
          renderer.setScissorTest(true);
          renderer.setViewport(vpX, vpY, vpW, vpH);
          renderer.setScissor(vpX, vpY, vpW, vpH);
          const prevAutoClear = renderer.autoClear;
          renderer.autoClear = false;
          renderer.clear(true, true, false);
          renderer.render(scene, pipCam);
          renderer.autoClear = prevAutoClear;
        };

        if (!camerasRef.current && showInterstageRef.current) {
          renderPipSlot(interstageSlotRef.current, interstagePipCam);
        }
        if (!camerasRef.current && showBellyRef.current) {
          const prevOuter = outerPlume.visible;
          const prevCore = corePlume.visible;
          const prevVac = vacGlowPlume.visible;
          const prevPlasma = plasmaSheath.visible;
          const prevSideVis = outerEnginePlumes.map((p) => [p.outer.visible, p.core.visible] as const);

          outerPlume.visible = false;
          corePlume.visible = false;
          vacGlowPlume.visible = false;
          plasmaSheath.visible = false;
          for (let i = 0; i < outerEnginePlumes.length; i++) {
            outerEnginePlumes[i].outer.visible = false;
            outerEnginePlumes[i].core.visible = false;
          }

          renderPipSlot(bellySlotRef.current, bellyPipCam);

          outerPlume.visible = prevOuter;
          corePlume.visible = prevCore;
          vacGlowPlume.visible = prevVac;
          plasmaSheath.visible = prevPlasma;
          for (let i = 0; i < outerEnginePlumes.length; i++) {
            outerEnginePlumes[i].outer.visible = prevSideVis[i][0];
            outerEnginePlumes[i].core.visible = prevSideVis[i][1];
          }
        }
        if (needUpperPip) {
          renderPipSlot(upperStageSlotRef.current, upperStagePipCam);
        }

        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, fullW, fullH);
        orbitalBeacon.visible = prevBeacon;
        trailLine.visible = prevTrail;
        trailTipLine.visible = prevTrailTip;
        predArcLine.visible = prevPred;
        plannedTrajLine.visible = prevPlanned;
        impactRing.visible = prevImpact;
        apogeeMarker.visible = prevApogee;
        periapsisMarker.visible = prevPeriapsis;
      }
    };
    animate();

    return () => {
      window.cancelAnimationFrame(animId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controls.removeEventListener("start", onUserControlStart);
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      resizeObserver.disconnect();
      controls.dispose();
      starGeom.dispose();
      starMat.dispose();
      skyDomeGeom.dispose();
      skyDomeMat.dispose();
      earthGeom.dispose();
      earthMat.dispose();
      atmoGeom.dispose();
      atmoMat.dispose();
      atmoInnerGeom.dispose();
      atmoInnerMat.dispose();
      continentalGeom.dispose();
      continentalMat.dispose();
      peninsulaGeom.dispose();
      peninsulaMat.dispose();
      regionalGeom.dispose();
      regionalMat.dispose();
      midGeom.dispose();
      midMat.dispose();
      localGeom.dispose();
      localMat.dispose();
      lc39aGeom.dispose();
      lc39aMat.dispose();
      featherAlphaTex.dispose();
      globeTex.dispose();
      globeBumpTex.dispose();
      continentalTex.dispose();
      peninsulaTex.dispose();
      regionalTex.dispose();
      midTex.dispose();
      localTex.dispose();
      lc39aTex.dispose();
      padTex.dispose();
      trailRibbon.geometry.dispose();
      trailTipGeometry.dispose();
      trailMaterial.dispose();
      predArcRibbon.geometry.dispose();
      predArcMaterial.dispose();
      plannedTrajRibbon.geometry.dispose();
      plannedTrajMaterial.dispose();
      apogeeMarkerGeom.dispose();
      apogeeMarkerMat.dispose();
      periapsisMarkerGeom.dispose();
      periapsisMarkerMat.dispose();
      impactRingGeom.dispose();
      impactRingMat.dispose();
      orbitalBeaconGeom.dispose();
      orbitalBeaconMat.dispose();
      orbitalBeaconOutlineGeom.dispose();
      orbitalBeaconOutlineMat.dispose();
      outerPlumeGeom.dispose();
      outerPlumeMat.dispose();
      corePlumeGeom.dispose();
      corePlumeMat.dispose();
      vacGlowGeom.dispose();
      vacGlowMat.dispose();
      sidePlumeGeom.dispose();
      sidePlumeMat.dispose();
      sideCoreGeom.dispose();
      sideCoreMat.dispose();
      outerBellGeom.dispose();
      racewayGeom.dispose();
      qdHousingGeom.dispose();
      flangeCollarGeom.dispose();
      falconPbr.dispose();
      asdsAssembly.dispose();
      launchPadAssembly.dispose();
      upperStageAssembly.dispose();
      volumetricVfx.dispose();
      bloomPass?.dispose();
      composer?.dispose();
      composerTarget?.dispose();
      renderer.dispose();
    };
  }, [config]);

  const isAsdsActive = telemetry?.run_id === ASDS_OCISLY_RUN_ID;
  const modes: ReadonlyArray<{ id: CameraMode; label: string }> = [
    { id: "orbit", label: "Free Orbit" },
    { id: "follow", label: "Follow" },
    { id: "pad", label: isAsdsActive ? "ASDS-01 Deck" : "LZ-1 Pad" },
    { id: "top", label: "Top-Down" },
    { id: "coast", label: "KSC Coast" },
    { id: "globe", label: "Full Earth" },
  ];

  const originLat = config?.earth_map?.origin_lat_deg ?? 28.4857;
  const originLon = config?.earth_map?.origin_lon_deg ?? -80.5428;
  const gps = enuToLatLon(
    telemetry?.pose.x ?? 0,
    telemetry?.pose.y ?? 0,
    originLat,
    originLon
  );

  // Live predicted apogee readout for orbital awareness
  const livePred =
    telemetry && (telemetry.pose.agl_m > 1.2 || Math.abs(telemetry.velocity.vz) > 1.0)
      ? predictBallisticArcEnu(
          telemetry.pose.x,
          telemetry.pose.y,
          telemetry.pose.z,
          telemetry.velocity.vx,
          telemetry.velocity.vy,
          telemetry.velocity.vz,
          120
        )
      : null;

  const hasUpperStage = Boolean(telemetry?.upper_stage?.present);
  const isStage2Stream = activeStream === "stage2" && hasUpperStage;
  const isDualStream = activeStream === "dual" && hasUpperStage;
  const uHdr = telemetry?.upper_stage;
  const activeOrbitalAltM =
    (isStage2Stream || isDualStream) && uHdr ? uHdr.altitude_m : (telemetry?.pose.z ?? 0);

  // Compute live analytical Keplerian orbital elements whenever active stage exceeds 100 km
  let liveKeplerOrbit: TwoBodyOrbitPrediction | null = null;
  if (telemetry && activeOrbitalAltM > 100_000) {
    const useS2ForKepler = (isStage2Stream || isDualStream) && Boolean(uHdr);
    const posK: [number, number, number] =
      useS2ForKepler && uHdr
        ? upperStageToThreeCoords(uHdr)
        : enuToThreeCurvedCoords(telemetry.pose.x, telemetry.pose.y, telemetry.pose.z);
    const velK: [number, number, number] =
      useS2ForKepler && uHdr
        ? [uHdr.vx ?? 0, uHdr.vz ?? 0, -(uHdr.vy ?? 0)]
        : [telemetry.velocity.vx, telemetry.velocity.vz, -telemetry.velocity.vy];
    liveKeplerOrbit = propagateTwoBodyOrbitThree(posK, velK, 36, -EARTH_RADIUS_M);
  }

  const s1SpeedMps = telemetry
    ? Math.hypot(telemetry.velocity.vx, telemetry.velocity.vy, telemetry.velocity.vz)
    : 0;
  const s2SpeedMps = uHdr ? Math.hypot(uHdr.vx, uHdr.vy, uHdr.vz) : 0;
  const s1Burn = telemetry
    ? getActiveMerlinEngines(
        telemetry.propulsion.thrust_kn,
        telemetry.propulsion.throttle,
        telemetry.safety.propulsion_armed && !telemetry.safety.fts_active,
        telemetry.propulsion.engine_config,
        telemetry.propulsion.engine_out_index
      )
    : null;

  const xFmt = formatDistanceParts(isStage2Stream && uHdr ? uHdr.x : (telemetry?.pose.x ?? 0));
  const yFmt = formatDistanceParts(isStage2Stream && uHdr ? uHdr.y : (telemetry?.pose.y ?? 0));
  const aglFmt = formatDistanceParts(
    Math.max(0, isStage2Stream && uHdr ? uHdr.altitude_m : (telemetry?.pose.agl_m ?? 0))
  );
  const apAltM = liveKeplerOrbit
    ? Math.max(0, liveKeplerOrbit.apoapsisAltM)
    : isStage2Stream && uHdr
      ? Math.max(uHdr.altitude_m, 300_000)
      : livePred
        ? Math.max(0, livePred.apogeeAltM - 24.6)
        : 0;
  const apFmt = formatDistanceParts(apAltM);

  return (
    <section
      className={`relative flex min-h-0 flex-col overflow-hidden rounded-xl border border-sapphire/45 bg-black ${className}`}
    >
      <div className="z-10 flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-sapphire/35 bg-cockpit-panel px-3 py-1.5">
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          {leftHeaderControl}
          <h2 className="shrink-0 whitespace-nowrap text-[11px] font-bold uppercase tracking-wider text-neon">
            {isDualStream
              ? "Dual Stream S1+S2"
              : isStage2Stream
                ? "3D Orbital Twin"
                : "3D Booster Twin"}
          </h2>
          {hasUpperStage && onSelectStream && (
            <div className="inline-flex shrink-0 items-center rounded-md border border-sapphire/55 bg-black/80 p-0.5 font-mono text-[9.5px] font-bold">
              <button
                type="button"
                onClick={() => onSelectStream("stage1")}
                className={`whitespace-nowrap rounded px-2 py-0.5 transition ${
                  !isStage2Stream && !isDualStream
                    ? "bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.5)]"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                STAGE 1
              </button>
              <button
                type="button"
                onClick={() => onSelectStream("stage2")}
                className={`whitespace-nowrap rounded px-2 py-0.5 transition ${
                  isStage2Stream
                    ? "bg-fuchsia-600 text-white shadow-[0_0_10px_rgba(192,38,211,0.55)]"
                    : "text-fuchsia-200/80 hover:text-white"
                }`}
              >
                STAGE 2 · LEO
              </button>
              <button
                type="button"
                onClick={() => onSelectStream("dual")}
                title="SpaceX-style split-screen simultaneous Stage 1 RTLS + Stage 2 300 km LEO view"
                className={`whitespace-nowrap rounded px-2 py-0.5 transition ${
                  isDualStream
                    ? "bg-sky-500 text-black shadow-[0_0_10px_rgba(56,189,248,0.6)]"
                    : "text-sky-200/85 hover:text-white"
                }`}
              >
                DUAL S1+S2
              </button>
            </div>
          )}
          {telemetry && (
            <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-bold tabular-nums">
              <span className="inline-flex w-[76px] shrink-0 items-center justify-between rounded bg-black/70 px-1.5 py-0.5 text-red-400 ring-1 ring-sapphire/25">
                <span className="text-[8.5px] opacity-75">X</span>
                <span className="whitespace-nowrap">{xFmt.value}{xFmt.unit}</span>
              </span>
              <span className="inline-flex w-[72px] shrink-0 items-center justify-between rounded bg-black/70 px-1.5 py-0.5 text-green-400 ring-1 ring-sapphire/25">
                <span className="text-[8.5px] opacity-75">Y</span>
                <span className="whitespace-nowrap">{yFmt.value}{yFmt.unit}</span>
              </span>
              <span className="inline-flex w-[88px] shrink-0 items-center justify-between rounded bg-black/70 px-1.5 py-0.5 text-sky-400 ring-1 ring-sapphire/25">
                <span className="text-[8.5px] opacity-75">{isStage2Stream ? "ALT" : "AGL"}</span>
                <span className="whitespace-nowrap">{aglFmt.value}{aglFmt.unit}</span>
              </span>
              <span
                className={`inline-flex w-[82px] shrink-0 items-center justify-between rounded bg-black/70 px-1.5 py-0.5 text-amber-300 ring-1 ring-sapphire/25 transition-opacity ${
                  livePred || isStage2Stream ? "opacity-100" : "opacity-30"
                }`}
              >
                <span className="text-[8.5px] opacity-75">{isStage2Stream ? "LEO" : "AP"}</span>
                <span className="whitespace-nowrap">
                  {livePred || isStage2Stream ? `${apFmt.value}${apFmt.unit}` : "--"}
                </span>
              </span>
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                if (m.id === "follow") {
                  followSnapNonceRef.current += 1;
                }
                setCameraMode(m.id);
              }}
              className={`shrink-0 whitespace-nowrap rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
                cameraMode === m.id
                  ? "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
                  : "border-sapphire/45 bg-black text-slate-200 hover:bg-sapphire/25 hover:text-white"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={containerRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

        {/* Screen-Projected KSP-Style 3D Orbital Apogee (Ap) & Periapsis (Pe) Node Tags */}
        <div
          ref={apBadgeRef}
          style={{ display: "none" }}
          className="pointer-events-none absolute left-0 top-0 z-20 whitespace-nowrap rounded border border-amber-400/80 bg-black/85 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-amber-300 shadow-[0_0_10px_rgba(250,204,21,0.35)]"
        />
        <div
          ref={peBadgeRef}
          style={{ display: "none" }}
          className="pointer-events-none absolute left-0 top-0 z-20 whitespace-nowrap rounded border border-emerald-400/80 bg-black/85 px-1.5 py-0.5 font-mono text-[9px] font-extrabold text-emerald-300 shadow-[0_0_10px_rgba(52,211,153,0.35)]"
        />

        {/* SpaceX Split-Screen Center Divider + Right-Pane HUD Column (`DUAL S1+S2`) */}
        {isDualStream && telemetry && uHdr && (
          <>
            <div
              className="pointer-events-none absolute inset-y-0 left-1/2 z-20 w-[2px] -translate-x-1/2"
              style={{
                background:
                  "linear-gradient(to bottom, rgba(31,81,255,0.9), rgba(56,189,248,0.85), rgba(217,70,239,0.9))",
                boxShadow: "0 0 12px rgba(56,189,248,0.45)",
              }}
            />

            {/* Right Pane Overlap-Proof Flex Stack: STAGE 2 Mini-HUD + STAGE 2 Orbital Elements
                Positioned at top-10 so it always clears the top-right Orbit/Telemetry/Cam toolbar */}
            <div className="pointer-events-none absolute left-[calc(50%+12px)] top-10 z-20 flex flex-col items-start gap-1.5">
              <div className="flex flex-col gap-1 rounded-lg border border-fuchsia-500/65 bg-black/75 px-2.5 py-1.5 font-mono backdrop-blur-sm">
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-fuchsia-400 shadow-[0_0_8px_#e879f9]" />
                  <span className="text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-white">
                    STAGE 2 · 300 KM LEO
                  </span>
                </div>
                <div className="flex items-center gap-2.5 text-[9.5px] font-bold tabular-nums text-slate-200">
                  <span>
                    SPD{" "}
                    <span className="text-fuchsia-300">
                      {s2SpeedMps >= 1000
                        ? `${(s2SpeedMps / 1000).toFixed(2)} km/s`
                        : `${s2SpeedMps.toFixed(0)} m/s`}
                    </span>
                  </span>
                  <span>
                    ALT{" "}
                    <span className="text-sky-300">
                      {formatDistanceParts(Math.max(0, uHdr.altitude_m)).text}
                    </span>
                  </span>
                  <span className="text-emerald-300">
                    {uHdr.solar_deploy_progress > 0.05
                      ? `SOLAR ${(uHdr.solar_deploy_progress * 100).toFixed(0)}%`
                      : uHdr.sat_deploy_progress > 0.05
                        ? `SAT ${(uHdr.sat_deploy_progress * 100).toFixed(0)}%`
                        : uHdr.fairing_sep_progress > 0.05 && uHdr.fairing_sep_progress < 0.98
                          ? "FAIRING SEP"
                          : uHdr.mvac_throttle > 0.02
                            ? "MVAC 1/1"
                            : uHdr.altitude_m > 290_000
                              ? "SECO-1"
                              : "STACKED"}
                  </span>
                </div>
              </div>

              {liveKeplerOrbit && (
                <OrbitalElementsCard
                  orbit={liveKeplerOrbit}
                  currentAltM={activeOrbitalAltM}
                  label="STAGE 2 ORBITAL ELEMENTS"
                />
              )}
            </div>
          </>
        )}

        {/* Left-Side Overlap-Proof Flexbox HUD Stack: Legend -> Stage 1 Mini-HUD -> Telemetry + Orbital Card */}
        <div
          className={`pointer-events-none absolute left-3 top-2.5 z-20 flex flex-col items-start gap-1.5 overflow-hidden ${
            bottomOverlay ? "bottom-[124px]" : "bottom-16"
          }`}
        >
          {hideBottomLegend && (showOrbit || showTrajectory) && (
            <div className="flex shrink-0 items-center gap-3 rounded bg-black/70 px-2.5 py-0.5 font-mono text-[8.5px] font-bold text-slate-300 ring-1 ring-sapphire/40">
              {showTrajectory ? (
                <span className="flex items-center gap-1.5 text-fuchsia-300">
                  <span className="inline-block h-1.5 w-3.5 rounded bg-fuchsia-400" /> PLANNED
                  TRAJECTORY
                </span>
              ) : (
                <>
                  <span className="flex items-center gap-1">
                    <span className="inline-block h-1.5 w-3 rounded bg-neon" /> FLOWN PATH
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="inline-block h-1.5 w-3 rounded bg-sky-300" /> PREDICTED ARC
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="inline-block h-2 w-2 rounded-full bg-amber-400" /> APOGEE
                  </span>
                </>
              )}
            </div>
          )}

          {isDualStream && telemetry && uHdr && (
            <div className="flex shrink-0 flex-col gap-1 rounded-lg border border-neon/60 bg-black/75 px-2.5 py-1.5 font-mono backdrop-blur-sm">
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-neon shadow-[0_0_8px_#1F51FF]" />
                <span className="text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-white">
                  STAGE 1 · BOOSTER RTLS
                </span>
              </div>
              <div className="flex items-center gap-2.5 text-[9.5px] font-bold tabular-nums text-slate-200">
                <span>
                  SPD{" "}
                  <span className="text-sky-300">
                    {s1SpeedMps >= 1000
                      ? `${(s1SpeedMps / 1000).toFixed(2)} km/s`
                      : `${s1SpeedMps.toFixed(0)} m/s`}
                  </span>
                </span>
                <span>
                  AGL{" "}
                  <span className="text-neon-bright">
                    {formatDistanceParts(Math.max(0, telemetry.pose.agl_m)).text}
                  </span>
                </span>
                <span className="text-amber-300">{s1Burn?.activeCount ?? 0}/9 M1D</span>
              </div>
            </div>
          )}

          <div className="flex min-h-0 items-start gap-2">
            {showTelemetryOverlay && (
              <TranslucentTelemetryOverlay
                history={history ?? trail}
                telemetry={telemetry}
                hasBottomBroadcastOverlay={Boolean(bottomOverlay)}
                inline
              />
            )}

            {liveKeplerOrbit && !isDualStream && (
              <OrbitalElementsCard
                orbit={liveKeplerOrbit}
                currentAltM={activeOrbitalAltM}
                label={isStage2Stream ? "STAGE 2 ORBITAL ELEMENTS" : "ORBITAL ELEMENTS"}
              />
            )}
          </div>
        </div>

        {/* Bottom-Left Geodetic Badge (Live 3D Booster Twin screen when hideBottomLegend is false) */}
        {!hideBottomLegend && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-col gap-1">
            {(showOrbit || showTrajectory) && (
              <div className="flex items-center gap-3 rounded bg-black/80 px-2.5 py-0.5 font-mono text-[8.5px] font-bold text-slate-300 ring-1 ring-sapphire/50">
                {showTrajectory ? (
                  <span className="flex items-center gap-1.5 text-fuchsia-300">
                    <span className="inline-block h-1.5 w-3.5 rounded bg-fuchsia-400" /> PLANNED
                    TRAJECTORY
                  </span>
                ) : (
                  <>
                    <span className="flex items-center gap-1">
                      <span className="inline-block h-1.5 w-3 rounded bg-neon" /> FLOWN PATH
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block h-1.5 w-3 rounded bg-sky-300" /> PREDICTED ARC
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="inline-block h-2 w-2 rounded-full bg-amber-400" /> APOGEE
                    </span>
                  </>
                )}
              </div>
            )}
            <div className="rounded bg-black/80 px-2.5 py-1 font-mono text-[9.5px] font-bold tabular-nums text-slate-200 ring-1 ring-sapphire/60">
              <span className="text-neon-bright">
                {config?.earth_map?.site_label ?? "Kennedy Space Center • LC-13 / LZ-1"}
              </span>{" "}
              • {gps.latDeg.toFixed(4)}°N {Math.abs(gps.lonDeg).toFixed(4)}°W • Scroll out for Full Earth
            </div>
          </div>
        )}

        {bottomOverlay}

        {telemetry?.aerothermal.plasma_blackout && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2">
            <span className="rounded bg-orange-600/90 px-2.5 py-0.5 text-[10px] font-extrabold tracking-widest text-white shadow">
              PLASMA SHEATH GPS BLACKOUT
            </span>
          </div>
        )}

        {/* Transient Crash / RUD Telemetry Alert Banner (Land Explosion vs Ocean Splash) */}
        <div
          ref={rudBannerRef}
          style={{ display: "none" }}
          className="pointer-events-none absolute left-1/2 top-11 z-30 -translate-x-1/2 whitespace-nowrap rounded border border-red-400/80 bg-red-950/90 px-3 py-1 font-mono text-[10px] font-extrabold uppercase tracking-[0.16em] text-red-100 shadow-[0_0_24px_rgba(239,68,68,0.55)]"
        />

        {/* Top-Right Overlay Controls: Orbit / Trajectory (mutually exclusive), Telemetry & Onboard Cams */}
        <div className="pointer-events-none absolute right-3 top-2.5 z-30 flex flex-col items-end gap-2 select-none">
          <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
            {!showTrajectory && (
              <button
                type="button"
                onClick={() => setShowOrbit((v) => !v)}
                title="Show or hide live flown path & predicted ballistic orbital arc"
                className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider transition ${
                  showOrbit
                    ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
                    : "border-sapphire/65 bg-black/80 text-neon-bright hover:bg-sapphire/25 hover:text-white"
                }`}
              >
                Orbit
              </button>
            )}
            {(plannedTrajectory?.length ?? 0) >= 2 && (
              <button
                type="button"
                onClick={() => {
                  setShowTrajectory((prev) => {
                    const next = !prev;
                    if (next) {
                      setShowOrbit(false);
                    }
                    return next;
                  });
                }}
                title="Show full planned mission trajectory in magenta (disables Orbit mode while active)"
                className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider transition ${
                  showTrajectory
                    ? "border-fuchsia-400 bg-fuchsia-600 text-white shadow-[0_0_10px_rgba(232,121,249,0.55)]"
                    : "border-fuchsia-500/55 bg-black/80 text-fuchsia-300 hover:bg-fuchsia-500/20 hover:text-white"
                }`}
              >
                Trajectory
              </button>
            )}
            {showCameraPipControls && (
              <>
                <button
                  type="button"
                  onClick={() => setShowTelemetryOverlay((v) => !v)}
                  className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider transition ${
                    showTelemetryOverlay
                      ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
                      : "border-sapphire/65 bg-black/80 text-neon-bright hover:bg-sapphire/25 hover:text-white"
                  }`}
                >
                  Telemetry
                </button>
                <button
                  type="button"
                  onClick={() => setShowInterstageCam((v) => !v)}
                  className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider transition ${
                    showInterstageCam
                      ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
                      : "border-sapphire/65 bg-black/80 text-neon-bright hover:bg-sapphire/25 hover:text-white"
                  }`}
                >
                  Interstage Cam
                </button>
                <button
                  type="button"
                  onClick={() => setShowBellyCam((v) => !v)}
                  className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider transition ${
                    showBellyCam
                      ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
                      : "border-sapphire/65 bg-black/80 text-neon-bright hover:bg-sapphire/25 hover:text-white"
                  }`}
                >
                  Belly Cam
                </button>
                {telemetry?.upper_stage?.present && (
                  <button
                    type="button"
                    onClick={() => setShowUpperStageCam((v) => !v)}
                    title="Onboard forward separation camera tracking Stage 2, MVac ignition & fairing separation"
                    className={`rounded border px-2 py-0.5 font-mono text-[9.5px] font-bold tracking-wider transition ${
                      showUpperStageCam
                        ? "border-amber-400 bg-amber-500/80 text-white shadow-[0_0_10px_rgba(251,146,60,0.5)]"
                        : "border-amber-400/55 bg-black/80 text-amber-200 hover:bg-amber-500/25 hover:text-white"
                    }`}
                  >
                    Upper Stage Cam
                  </button>
                )}
              </>
            )}
          </div>

          {showCameraPipControls && showUpperStageCam && telemetry?.upper_stage?.present && (
            <div className="flex h-[156px] w-[252px] flex-col overflow-hidden rounded-lg border border-amber-400/70 shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-amber-400/35 bg-cockpit-panel/90 px-2 py-0.5 font-mono text-[8.5px] font-bold text-amber-300 backdrop-blur-sm">
                <span>UPPER STAGE CAM</span>
                <span className="text-slate-300">
                  {telemetry.upper_stage.attached
                    ? "STAGE 2 LOCKED"
                    : telemetry.upper_stage.fairing_sep_progress > 0.05
                      ? `FAIRING SEP • ${formatDistanceParts(telemetry.upper_stage.separation_dist_m).text}`
                      : telemetry.upper_stage.mvac_throttle > 0.05
                        ? `MVAC ON • ${formatDistanceParts(telemetry.upper_stage.separation_dist_m).text}`
                        : `SEP ${formatDistanceParts(telemetry.upper_stage.separation_dist_m).text}`}
                </span>
              </div>
              <div ref={upperStageSlotRef} className="min-h-0 flex-1 bg-transparent" />
            </div>
          )}

          {showCameraPipControls && showInterstageCam && (
            <div className="flex h-[156px] w-[252px] flex-col overflow-hidden rounded-lg border border-sapphire/70 shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-sapphire/40 bg-cockpit-panel/90 px-2 py-0.5 font-mono text-[8.5px] font-bold text-neon-bright backdrop-blur-sm">
                <span>INTERSTAGE CAM</span>
                <span className="text-slate-400">
                  {cameras
                    ? `${cameras.interstage.width_px}x${cameras.interstage.height_px}`
                    : "ONBOARD 3D"}
                </span>
              </div>
              <div
                ref={interstageSlotRef}
                className={`min-h-0 flex-1 ${cameras ? "bg-black" : "bg-transparent"}`}
              >
                {cameras && (
                  <img
                    src={cameraFrameSrc(cameras.interstage)}
                    alt="Interstage downlink feed"
                    className="h-full w-full object-cover"
                  />
                )}
              </div>
            </div>
          )}

          {showCameraPipControls && showBellyCam && (
            <div className="flex h-[156px] w-[252px] flex-col overflow-hidden rounded-lg border border-sapphire/70 shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-sapphire/40 bg-cockpit-panel/90 px-2 py-0.5 font-mono text-[8.5px] font-bold text-neon-bright backdrop-blur-sm">
                <span>BELLY LZ-1 CAM</span>
                <span className="text-slate-400">
                  {cameras
                    ? `${(cameras.fiducials ?? []).length}/${expectedMarkerIds.length} LOCK`
                    : "ONBOARD 3D"}
                </span>
              </div>
              <div
                ref={bellySlotRef}
                className={`min-h-0 flex-1 ${cameras ? "bg-black" : "bg-transparent"}`}
              >
                {cameras && (
                  <PadVisionCameraView
                    frame={cameras.belly}
                    fiducials={cameras.fiducials}
                    expectedMarkerIds={expectedMarkerIds}
                    compact
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
