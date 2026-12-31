"use client";

import { type MutableRefObject, useEffect, useRef } from "react";
import * as THREE from "three";

import { enuQuaternionToThree } from "@/lib/avionics";
import type { TelemetryFrame } from "@/lib/contracts";

interface NavBall3DProps {
  telemetry: TelemetryFrame | null;
  /** Optional full-rate telemetry ref bypassing React HUD throttling for 60 FPS SLERP. */
  liveTelemetryRef?: MutableRefObject<TelemetryFrame | null>;
  targetFps?: 30 | 60;
  padCenter?: [number, number, number];
  sizePx?: number;
}

const TEX_W = 2048;
const TEX_H = 1024;
const FOV_DEG = 38;
const HALF_FOV_RAD = ((FOV_DEG / 2) * Math.PI) / 180;
const TAN_HALF_FOV = Math.tan(HALF_FOV_RAD);
// Place perspective camera so the unit sphere silhouette fills the circular frame edge-to-edge,
// magnifying the front face by ~1.4x for crisp, KSP-style numeral readability.
const CAM_Z = 1.012 / Math.sin(HALF_FOV_RAD);

const Q_ZENITH_TO_CAM = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  Math.PI / 2
);

/**
 * Build a crisp 2048x1024 matte equirectangular NavBall texture with zero specular glare
 * and `1/cos(lat)` horizontal aspect compensation so pitch & heading numerals remain
 * large, bold, and completely undistorted even near +70° / +90° zenith.
 */
function buildNavBallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return new THREE.CanvasTexture(canvas);
  }

  const halfH = TEX_H / 2;

  // Matte sky hemisphere (+90° Zenith at y=0 down to 0° Horizon at y=halfH)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, halfH);
  skyGrad.addColorStop(0.0, "#1948E0");
  skyGrad.addColorStop(0.45, "#0F52BA");
  skyGrad.addColorStop(1.0, "#0C449E");
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, TEX_W, halfH);

  // Matte ground hemisphere (0° Horizon at y=halfH down to -90° Nadir at y=TEX_H)
  const gndGrad = ctx.createLinearGradient(0, halfH, 0, TEX_H);
  gndGrad.addColorStop(0.0, "#B45324");
  gndGrad.addColorStop(0.5, "#8E3916");
  gndGrad.addColorStop(1.0, "#5C200B");
  ctx.fillStyle = gndGrad;
  ctx.fillRect(0, halfH, TEX_W, halfH);

  // Map World ENU aviation heading (0°=N, 90°=E, 180°=S, 270°=W) to texture X
  const headingToX = (hdgDeg: number): number => {
    const wrapped = ((hdgDeg % 360) + 360) % 360;
    const u = ((270 - wrapped + 360) % 360) / 360;
    return u * TEX_W;
  };
  const latToY = (latDeg: number): number => ((90 - latDeg) / 180) * TEX_H;

  /**
   * Draw bold high-contrast text compensated by `1 / cos(lat)` horizontally so digits
   * maintain exact 1:1 proportions when projected onto the 3D sphere at high latitudes.
   */
  const drawSphereLabel = (
    text: string,
    x: number,
    latDeg: number,
    fontSize: number,
    fillStyle = "#ffffff",
    knockoutFill?: string
  ) => {
    const y = latToY(latDeg);
    const cosLat = Math.max(0.44, Math.cos((latDeg * Math.PI) / 180));
    const scaleX = 1 / cosLat;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scaleX, 1);
    ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (knockoutFill) {
      const m = ctx.measureText(text);
      const padW = m.width / 2 + 7;
      const padH = fontSize * 0.52;
      ctx.fillStyle = knockoutFill;
      ctx.fillRect(-padW, -padH, padW * 2, padH * 2);
    }

    ctx.lineWidth = Math.max(1.8, fontSize * 0.065);
    ctx.strokeStyle = "rgba(2, 6, 23, 0.38)";
    ctx.lineJoin = "round";
    ctx.strokeText(text, 0, 1);
    ctx.fillStyle = fillStyle;
    ctx.fillText(text, 0, 1);
    ctx.restore();
  };

  // Crisp latitude parallels at ±45° and ±80° (Zenith/Nadir cap rings)
  for (const lat of [-80, -45, 45, 80]) {
    const y = latToY(lat);
    ctx.strokeStyle = Math.abs(lat) === 45 ? "rgba(255,255,255,0.62)" : "rgba(255,255,255,0.40)";
    ctx.lineWidth = Math.abs(lat) === 45 ? 3.2 : 2.0;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(TEX_W, y);
    ctx.stroke();
  }

  // 8 primary azimuth meridians every 45° (North 0° highlighted in warm crimson)
  const meridians = [0, 45, 90, 135, 180, 225, 270, 315];
  for (const hdg of meridians) {
    const x = headingToX(hdg);
    const isNorth = hdg === 0;
    const isCardinal = hdg % 90 === 0;

    ctx.strokeStyle = isNorth
      ? "#f87171"
      : isCardinal
        ? "rgba(255,255,255,0.88)"
        : "rgba(255,255,255,0.46)";
    ctx.lineWidth = isNorth ? 5.0 : isCardinal ? 3.4 : 2.0;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, TEX_H);
    ctx.stroke();
  }

  // Clean 5°/10° pitch ladder rungs & aspect-compensated numerals across 4 clean sectors
  const sectorStepX = TEX_W / 8;
  for (let s = 0; s < 8; s++) {
    const centerX = (s + 0.5) * sectorStepX;
    const showNumeralInSector = s % 2 === 0; // 4 evenly spaced sectors (90° apart) -> zero crowding!

    for (let lat = -70; lat <= 70; lat += 5) {
      if (lat === 0) continue;
      const y = latToY(lat);
      const isMajor = Math.abs(lat) % 10 === 0;
      const cosLat = Math.max(0.44, Math.cos((lat * Math.PI) / 180));
      const tickHalf = (isMajor ? 20 : 11) / cosLat;

      ctx.strokeStyle = isMajor ? "rgba(255,255,255,0.92)" : "rgba(255,255,255,0.56)";
      ctx.lineWidth = isMajor ? 3.0 : 1.9;

      if (isMajor && showNumeralInSector) {
        const fontSize = Math.abs(lat) >= 70 ? 28 : Math.abs(lat) >= 60 ? 31 : 34;
        const text = `${lat}`;
        drawSphereLabel(text, centerX, lat, fontSize, "#ffffff");

        // Clean flanking ticks outside the compensated numeral
        const gap = (text.length * fontSize * 0.32 + 10) / cosLat;
        const flank = 16 / cosLat;
        ctx.beginPath();
        ctx.moveTo(centerX - gap - flank, y);
        ctx.lineTo(centerX - gap, y);
        ctx.moveTo(centerX + gap, y);
        ctx.lineTo(centerX + gap + flank, y);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(centerX - tickHalf, y);
        ctx.lineTo(centerX + tickHalf, y);
        ctx.stroke();
      }
    }
  }

  // Horizon Equator (0°): sharp solid white band
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 6.0;
  ctx.beginPath();
  ctx.moveTo(0, halfH);
  ctx.lineTo(TEX_W, halfH);
  ctx.stroke();

  // Crisp aspect-compensated compass heading labels along Horizon & ±45° parallels
  const headingLabels: ReadonlyArray<[number, string, boolean]> = [
    [0, "N", true],
    [45, "45", false],
    [90, "90", false],
    [135, "135", false],
    [180, "180", false],
    [225, "225", false],
    [270, "270", false],
    [315, "315", false],
  ];

  const stampHeadingBand = (latDeg: number, cardinalPx: number, interPx: number, bgFill: string) => {
    for (const [hdg, label, isNorth] of headingLabels) {
      const x = headingToX(hdg);
      const isCardinal = hdg % 90 === 0;
      const fontSize = isCardinal ? cardinalPx : interPx;
      drawSphereLabel(
        label,
        x,
        latDeg,
        fontSize,
        isNorth ? "#fecaca" : "#ffffff",
        bgFill
      );
    }
  };

  stampHeadingBand(6.5, 42, 35, "#0C449E");
  stampHeadingBand(45, 39, 32, "#0F52BA");
  stampHeadingBand(-45, 37, 30, "#8E3916");

  // Crisp +90° Zenith center dot & -90° Nadir dot
  const yZen = latToY(87.8);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, TEX_W, yZen);
  const yNad = latToY(-87.8);
  ctx.fillStyle = "#fca5a5";
  ctx.fillRect(0, yNad, TEX_W, TEX_H - yNad);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Project a World ENU direction vector onto the perspective-rendered 3D NavBall surface.
 */
const _tmpNavVec = new THREE.Vector3();

function projectEnuDirToNavBall(
  dirEnu: [number, number, number],
  sphereQuat: THREE.Quaternion,
  halfPx: number
): { x: number; y: number; visible: boolean } {
  const norm = Math.hypot(dirEnu[0], dirEnu[1], dirEnu[2]);
  if (norm < 1e-4) {
    return { x: 0, y: 0, visible: false };
  }
  _tmpNavVec.set(dirEnu[0] / norm, dirEnu[2] / norm, -dirEnu[1] / norm);
  _tmpNavVec.applyQuaternion(sphereQuat);
  const denom = Math.max(0.5, CAM_Z - _tmpNavVec.z);
  const ndcX = _tmpNavVec.x / (denom * TAN_HALF_FOV);
  const ndcY = _tmpNavVec.y / (denom * TAN_HALF_FOV);
  return {
    x: ndcX * halfPx,
    y: -ndcY * halfPx,
    visible: _tmpNavVec.z > 0.14 && Math.hypot(ndcX, ndcY) <= 0.96,
  };
}

/**
 * Crisp matte 3D WebGL Rocket NavBall (zero specular glare or plastic reflections).
 * Vertical standing on LZ-1 centers `+90°` Zenith under the golden boresight wings;
 * perspective projection magnifies center numerals for instant readability.
 */
export function NavBall3D({
  telemetry,
  liveTelemetryRef,
  targetFps = 60,
  padCenter = [0, 0, 0],
  sizePx = 320,
}: NavBall3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const telemetryRef = useRef<TelemetryFrame | null>(telemetry);
  telemetryRef.current = telemetry;
  const liveTelemetryPropRef = useRef<MutableRefObject<TelemetryFrame | null> | undefined>(
    liveTelemetryRef
  );
  liveTelemetryPropRef.current = liveTelemetryRef;
  const targetFpsRef = useRef<30 | 60>(targetFps);
  targetFpsRef.current = targetFps;
  const padCenterRef = useRef<[number, number, number]>(padCenter);
  padCenterRef.current = padCenter;

  const radialOutGRef = useRef<SVGGElement | null>(null);
  const radialInGRef = useRef<SVGGElement | null>(null);
  const normalGRef = useRef<SVGGElement | null>(null);
  const antinormalGRef = useRef<SVGGElement | null>(null);
  const progradeGRef = useRef<SVGGElement | null>(null);
  const retrogradeGRef = useRef<SVGGElement | null>(null);
  const padDirGRef = useRef<SVGGElement | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "low-power",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(sizePx, sizePx, false);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.1, 10);
    camera.position.set(0, 0, CAM_Z);
    camera.lookAt(0, 0, 0);

    const texture = buildNavBallTexture();
    const geom = new THREE.SphereGeometry(1.0, 64, 48);
    // MeshBasicMaterial guarantees crisp matte readability with zero specular glare
    const mat = new THREE.MeshBasicMaterial({ map: texture });
    const sphere = new THREE.Mesh(geom, mat);
    sphere.quaternion.copy(Q_ZENITH_TO_CAM);
    scene.add(sphere);

    const boosterQuat = new THREE.Quaternion();
    const targetSphereQuat = Q_ZENITH_TO_CAM.clone();
    const smoothSphereQuat = Q_ZENITH_TO_CAM.clone();
    const lastRenderedQuat = new THREE.Quaternion(0, 0, 0, 0);
    let smoothInit = false;
    let lastRunId = "";
    let lastSimTime = -1;
    let smoothVx = 0;
    let smoothVy = 0;
    let smoothVz = 0;
    let lastFrameMs = performance.now();
    let animId = 0;
    const half = sizePx / 2;

    const applyMarker = (
      el: SVGGElement | null,
      proj: { x: number; y: number; visible: boolean }
    ) => {
      if (!el) return;
      if (proj.visible) {
        el.style.display = "";
        el.setAttribute(
          "transform",
          `translate(${(half + proj.x).toFixed(1)}, ${(half + proj.y).toFixed(1)})`
        );
      } else {
        el.style.display = "none";
      }
    };

    const syncMarkers = (frame: TelemetryFrame | null) => {
      const pose = frame?.pose;
      const pc = padCenterRef.current;
      const speed = Math.hypot(smoothVx, smoothVy, smoothVz);

      const prograde =
        frame && speed > 0.35
          ? projectEnuDirToNavBall([smoothVx, smoothVy, smoothVz], smoothSphereQuat, half)
          : { x: 0, y: 0, visible: false };
      const retrograde =
        frame && speed > 0.35
          ? projectEnuDirToNavBall([-smoothVx, -smoothVy, -smoothVz], smoothSphereQuat, half)
          : { x: 0, y: 0, visible: false };

      let normalVec: [number, number, number] = [0, 1, 0];
      if (pose && speed > 0.35) {
        const rx = pose.x;
        const ry = pose.y;
        const rz = pose.z + 6_371_000;
        const nx = ry * smoothVz - rz * smoothVy;
        const ny = rz * smoothVx - rx * smoothVz;
        const nz = rx * smoothVy - ry * smoothVx;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen > 1e-3) {
          normalVec = [nx / nLen, ny / nLen, nz / nLen];
        }
      }

      applyMarker(radialOutGRef.current, projectEnuDirToNavBall([0, 0, 1], smoothSphereQuat, half));
      applyMarker(radialInGRef.current, projectEnuDirToNavBall([0, 0, -1], smoothSphereQuat, half));
      applyMarker(normalGRef.current, projectEnuDirToNavBall(normalVec, smoothSphereQuat, half));
      applyMarker(
        antinormalGRef.current,
        projectEnuDirToNavBall(
          [-normalVec[0], -normalVec[1], -normalVec[2]],
          smoothSphereQuat,
          half
        )
      );
      applyMarker(progradeGRef.current, prograde);
      applyMarker(retrogradeGRef.current, retrograde);
      applyMarker(
        padDirGRef.current,
        pose && pose.agl_m > 2.0
          ? projectEnuDirToNavBall(
              [pc[0] - pose.x, pc[1] - pose.y, pc[2] - pose.z],
              smoothSphereQuat,
              half
            )
          : { x: 0, y: 0, visible: false }
      );
    };

    let isHidden = typeof document !== "undefined" ? document.hidden : false;
    const onVisibilityChange = () => {
      isHidden = document.hidden;
      if (!isHidden && animId === 0) {
        lastFrameMs = performance.now();
        animId = window.requestAnimationFrame(tick);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    const tick = () => {
      if (isHidden) {
        animId = 0;
        return;
      }
      animId = window.requestAnimationFrame(tick);
      const nowMs = performance.now();
      const minFrameMs = 1000 / targetFpsRef.current - 1.5;
      if (nowMs - lastFrameMs < minFrameMs) {
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const latest = liveTelemetryPropRef.current?.current ?? telemetryRef.current;
      if (latest) {
        const p = latest.pose;
        const [tx, ty, tz, tw] = enuQuaternionToThree(p.qw, p.qx, p.qy, p.qz);
        boosterQuat.set(tx, ty, tz, tw).normalize();
        targetSphereQuat.copy(Q_ZENITH_TO_CAM).multiply(boosterQuat.invert());

        const v = latest.velocity;
        const isJump =
          !smoothInit ||
          latest.run_id !== lastRunId ||
          Math.abs(latest.sim_time_s - lastSimTime) > 1.5;

        if (isJump) {
          smoothSphereQuat.copy(targetSphereQuat);
          smoothVx = v.vx;
          smoothVy = v.vy;
          smoothVz = v.vz;
          smoothInit = true;
        } else {
          // Smooth frame-rate-independent 60 FPS SLERP between incoming packets
          const alpha = 1 - Math.exp(-22 * dt);
          smoothSphereQuat.slerp(targetSphereQuat, alpha);
          smoothVx += (v.vx - smoothVx) * alpha;
          smoothVy += (v.vy - smoothVy) * alpha;
          smoothVz += (v.vz - smoothVz) * alpha;
        }
        lastRunId = latest.run_id;
        lastSimTime = latest.sim_time_s;
      }

      // Skip redundant WebGL draw when stationary on pad (0% idle GPU)
      if (lastRenderedQuat.angleTo(smoothSphereQuat) > 1e-5 || !smoothInit) {
        sphere.quaternion.copy(smoothSphereQuat);
        renderer.render(scene, camera);
        lastRenderedQuat.copy(smoothSphereQuat);
      }
      syncMarkers(latest);
    };

    renderer.render(scene, camera);
    syncMarkers(liveTelemetryPropRef.current?.current ?? telemetryRef.current);
    animId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(animId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      geom.dispose();
      mat.dispose();
      texture.dispose();
      renderer.dispose();
    };
  }, [sizePx]);

  const half = sizePx / 2;
  const activeSasMode = telemetry?.safety.sas_mode ?? "STABILITY";

  return (
    <div className="relative h-full w-full overflow-hidden rounded-full bg-black">
      {/* Matte 3D WebGL Graduated Sphere */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Subtle Edge-Only Spherical Depth Shadow (No Gloss or Glare) */}
      <div
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          boxShadow: "inset 0 0 22px 4px rgba(0, 0, 0, 0.52)",
        }}
      />

      {/* KSP Vector Markers (Pro/Retro, Normal/Anti, Radial Out/In, LZ-1) + Golden Wings */}
      <svg
        viewBox={`0 0 ${sizePx} ${sizePx}`}
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {/* Radial Out (Zenith +Z, Cyan) */}
        <g ref={radialOutGRef} style={{ display: "none" }}>
          {activeSasMode === "RADIAL_OUT" && (
            <circle cx="0" cy="0" r="15" fill="none" stroke="#22d3ee" strokeWidth="1.6" strokeDasharray="3 2" />
          )}
          <circle cx="0" cy="0" r="8" fill="none" stroke="#22d3ee" strokeWidth="2.2" />
          <line x1="-13" y1="-13" x2="-6" y2="-6" stroke="#22d3ee" strokeWidth="2" />
          <line x1="13" y1="-13" x2="6" y2="-6" stroke="#22d3ee" strokeWidth="2" />
          <line x1="-13" y1="13" x2="-6" y2="6" stroke="#22d3ee" strokeWidth="2" />
          <line x1="13" y1="13" x2="6" y2="6" stroke="#22d3ee" strokeWidth="2" />
        </g>

        {/* Radial In (Nadir -Z, Cyan) */}
        <g ref={radialInGRef} style={{ display: "none" }}>
          {activeSasMode === "RADIAL_IN" && (
            <circle cx="0" cy="0" r="15" fill="none" stroke="#22d3ee" strokeWidth="1.6" strokeDasharray="3 2" />
          )}
          <circle cx="0" cy="0" r="8.5" fill="none" stroke="#22d3ee" strokeWidth="2.2" />
          <line x1="-5" y1="-5" x2="0" y2="0" stroke="#22d3ee" strokeWidth="2" />
          <line x1="5" y1="-5" x2="0" y2="0" stroke="#22d3ee" strokeWidth="2" />
          <line x1="-5" y1="5" x2="0" y2="0" stroke="#22d3ee" strokeWidth="2" />
          <line x1="5" y1="5" x2="0" y2="0" stroke="#22d3ee" strokeWidth="2" />
        </g>

        {/* Normal Marker (Magenta Upward Triangle) */}
        <g ref={normalGRef} style={{ display: "none" }}>
          {activeSasMode === "NORMAL" && (
            <circle cx="0" cy="0" r="15" fill="none" stroke="#e879f9" strokeWidth="1.6" strokeDasharray="3 2" />
          )}
          <polygon points="0,-10 9,7 -9,7" fill="none" stroke="#e879f9" strokeWidth="2.2" />
          <circle cx="0" cy="2" r="2" fill="#e879f9" />
        </g>

        {/* Anti-Normal Marker (Magenta Inverted Triangle) */}
        <g ref={antinormalGRef} style={{ display: "none" }}>
          {activeSasMode === "ANTINORMAL" && (
            <circle cx="0" cy="0" r="15" fill="none" stroke="#e879f9" strokeWidth="1.6" strokeDasharray="3 2" />
          )}
          <polygon points="0,10 9,-7 -9,-7" fill="none" stroke="#e879f9" strokeWidth="2.2" />
          <line x1="0" y1="10" x2="0" y2="15" stroke="#e879f9" strokeWidth="2" />
          <line x1="-9" y1="-7" x2="-13" y2="-10" stroke="#e879f9" strokeWidth="2" />
          <line x1="9" y1="-7" x2="13" y2="-10" stroke="#e879f9" strokeWidth="2" />
        </g>

        {/* Prograde Marker */}
        <g ref={progradeGRef} style={{ display: "none" }}>
          {activeSasMode === "PROGRADE" && (
            <circle cx="0" cy="0" r="16" fill="none" stroke="#4ade80" strokeWidth="1.6" strokeDasharray="3 2" />
          )}
          <circle cx="0" cy="0" r="10" fill="none" stroke="#4ade80" strokeWidth="2.6" />
          <circle cx="0" cy="0" r="2.2" fill="#4ade80" />
          <line x1="-16" y1="0" x2="-10" y2="0" stroke="#4ade80" strokeWidth="2.4" />
          <line x1="10" y1="0" x2="16" y2="0" stroke="#4ade80" strokeWidth="2.4" />
          <line x1="0" y1="-16" x2="0" y2="-10" stroke="#4ade80" strokeWidth="2.4" />
        </g>

        {/* Retrograde Marker */}
        <g ref={retrogradeGRef} style={{ display: "none" }}>
          {activeSasMode === "RETROGRADE" && (
            <circle cx="0" cy="0" r="16" fill="none" stroke="#facc15" strokeWidth="1.6" strokeDasharray="3 2" />
          )}
          <circle cx="0" cy="0" r="10" fill="none" stroke="#facc15" strokeWidth="2.6" />
          <line x1="-6" y1="-6" x2="6" y2="6" stroke="#facc15" strokeWidth="2.2" />
          <line x1="6" y1="-6" x2="-6" y2="6" stroke="#facc15" strokeWidth="2.2" />
          <line x1="-15" y1="7" x2="-9" y2="5" stroke="#facc15" strokeWidth="2.2" />
          <line x1="15" y1="7" x2="9" y2="5" stroke="#facc15" strokeWidth="2.2" />
          <line x1="0" y1="-16" x2="0" y2="-10" stroke="#facc15" strokeWidth="2.2" />
        </g>

        {/* LZ-1 Target Pad Diamond */}
        <g ref={padDirGRef} style={{ display: "none" }}>
          {activeSasMode === "TARGET_PAD" && (
            <circle cx="0" cy="0" r="15" fill="none" stroke="#93c5fd" strokeWidth="1.6" strokeDasharray="3 2" />
          )}
          <polygon
            points="0,-10 10,0 0,10 -10,0"
            fill="rgba(31,81,255,0.28)"
            stroke="#93c5fd"
            strokeWidth="2.4"
          />
        </g>

        {/* Crisp Flat Golden Rocket Level Reticle (━━┐  ●  ┌━━) */}
        <g transform={`translate(${half}, ${half})`}>
          {/* Left wing */}
          <path
            d="M -64,0 L -20,0 L -20,14"
            fill="none"
            stroke="#020617"
            strokeWidth="8.5"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M -64,0 L -20,0 L -20,14"
            fill="none"
            stroke="#eab308"
            strokeWidth="4.4"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* Right wing */}
          <path
            d="M 64,0 L 20,0 L 20,14"
            fill="none"
            stroke="#020617"
            strokeWidth="8.5"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 64,0 L 20,0 L 20,14"
            fill="none"
            stroke="#eab308"
            strokeWidth="4.4"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* Center boresight dot */}
          <circle cx="0" cy="0" r="6" fill="#eab308" stroke="#020617" strokeWidth="2.4" />
        </g>
      </svg>
    </div>
  );
}
