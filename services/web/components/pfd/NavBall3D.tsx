"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";

import { enuQuaternionToThree } from "@/lib/avionics";
import type { TelemetryFrame } from "@/lib/contracts";

interface NavBall3DProps {
  telemetry: TelemetryFrame | null;
  padCenter?: [number, number, number];
  sizePx?: number;
}

const TEX_W = 2048;
const TEX_H = 1024;
const Q_ZENITH_TO_CAM = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  Math.PI / 2
);

/**
 * Build a crisp 2048x1024 matte equirectangular NavBall texture with zero specular glare:
 * - Upper hemisphere (+90° Zenith to 0° Horizon): matte Neon-to-Sapphire Blue gradient
 * - Lower hemisphere (0° Horizon to -90° Nadir): matte warm aerospace terracotta-copper gradient
 * - High-contrast white 10° pitch ladder ticks & numerals (`10..80`, `-10..-80`) in every 45° sector
 * - Clean borderless compass headings (`N, 45, 90, 135, 180, 225, 270, 315`) & crimson North meridian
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

  // Crisp latitude parallels at ±45° and ±80° (Zenith/Nadir cap rings)
  for (const lat of [-80, -45, 45, 80]) {
    const y = latToY(lat);
    ctx.strokeStyle = Math.abs(lat) === 45 ? "rgba(255,255,255,0.68)" : "rgba(255,255,255,0.45)";
    ctx.lineWidth = Math.abs(lat) === 45 ? 3.5 : 2.2;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(TEX_W, y);
    ctx.stroke();
  }

  // 8 primary azimuth meridians every 45° (North 0° highlighted in warm red)
  const meridians = [0, 45, 90, 135, 180, 225, 270, 315];
  for (const hdg of meridians) {
    const x = headingToX(hdg);
    const isNorth = hdg === 0;
    const isCardinal = hdg % 90 === 0;

    ctx.strokeStyle = isNorth
      ? "#f87171"
      : isCardinal
        ? "rgba(255,255,255,0.92)"
        : "rgba(255,255,255,0.62)";
    ctx.lineWidth = isNorth ? 5.5 : isCardinal ? 4.0 : 2.6;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, TEX_H);
    ctx.stroke();
  }

  // Clean 5° / 10° pitch ladder rungs & crisp numerals inside every 45° sector
  const sectorStepX = TEX_W / 8;
  for (let s = 0; s < 8; s++) {
    const centerX = (s + 0.5) * sectorStepX;
    for (let lat = -80; lat <= 80; lat += 5) {
      if (lat === 0) continue;
      const y = latToY(lat);
      const isMajor = Math.abs(lat) % 10 === 0;
      const tickHalf = isMajor ? 22 : 11;

      // Draw short clean graduation ticks on both sides of sector center
      ctx.strokeStyle = isMajor ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.58)";
      ctx.lineWidth = isMajor ? 3.2 : 2.0;

      if (isMajor && Math.abs(lat) <= 80) {
        // Place bold white pitch numeral centered in sector with clean flanking dashes
        const fontSize = Math.abs(lat) >= 70 ? 22 : Math.abs(lat) >= 50 ? 25 : 27;
        ctx.font = `800 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const text = lat > 0 ? `${lat}` : `${lat}`;
        ctx.fillText(text, centerX, y);

        const gap = Math.abs(lat) >= 70 ? 24 : 30;
        ctx.beginPath();
        ctx.moveTo(centerX - gap - tickHalf, y);
        ctx.lineTo(centerX - gap, y);
        ctx.moveTo(centerX + gap, y);
        ctx.lineTo(centerX + gap + tickHalf, y);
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
  ctx.lineWidth = 6.5;
  ctx.beginPath();
  ctx.moveTo(0, halfH);
  ctx.lineTo(TEX_W, halfH);
  ctx.stroke();

  // Clean borderless heading labels along Horizon (0°) and +45° latitude (visible upright!)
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

  const stampHeadingBand = (latDeg: number, fontSize: number, bgFill: string) => {
    const y = latToY(latDeg);
    ctx.font = `900 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const [hdg, label, isNorth] of headingLabels) {
      const x = headingToX(hdg);
      // Erase meridian stroke behind digits cleanly using local hemisphere color (no ugly dark box!)
      const padW = label.length * fontSize * 0.42 + 12;
      const padH = fontSize * 0.62;
      ctx.fillStyle = bgFill;
      ctx.fillRect(x - padW, y - padH, padW * 2, padH * 2);

      ctx.fillStyle = isNorth ? "#fecaca" : "#ffffff";
      ctx.fillText(label, x, y + 1);
    }
  };

  stampHeadingBand(4.5, 32, "#0C449E");
  stampHeadingBand(45, 30, "#0F52BA");
  stampHeadingBand(-45, 28, "#8E3916");

  // Crisp +90° Zenith center dot & -90° Nadir dot
  const yZen = latToY(88.2);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, TEX_W, yZen);
  const yNad = latToY(-88.2);
  ctx.fillStyle = "#fca5a5";
  ctx.fillRect(0, yNad, TEX_W, TEX_H - yNad);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Project a World ENU direction vector onto the front hemisphere of the 3D NavBall.
 */
function projectEnuDirToNavBall(
  dirEnu: [number, number, number],
  sphereQuat: THREE.Quaternion,
  radiusPx: number
): { x: number; y: number; visible: boolean } {
  const norm = Math.hypot(dirEnu[0], dirEnu[1], dirEnu[2]);
  if (norm < 1e-4) {
    return { x: 0, y: 0, visible: false };
  }
  const vThree = new THREE.Vector3(dirEnu[0] / norm, dirEnu[2] / norm, -dirEnu[1] / norm);
  vThree.applyQuaternion(sphereQuat);
  return {
    x: vThree.x * radiusPx,
    y: -vThree.y * radiusPx,
    visible: vThree.z > 0.08,
  };
}

/**
 * Crisp matte 3D WebGL Rocket NavBall (zero specular glare or plastic reflections).
 * Vertical standing on LZ-1 centers `+90°` Zenith under the golden boresight wings;
 * pitching/rolling rotates smoothly via exact quaternions with Prograde, Retrograde,
 * and LZ-1 target markers projected directly onto the spherical surface.
 */
export function NavBall3D({ telemetry, padCenter = [0, 0, 0], sizePx = 240 }: NavBall3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sphereRef = useRef<THREE.Mesh | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.OrthographicCamera | null>(null);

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
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const frustum = 1.015;
    const camera = new THREE.OrthographicCamera(-frustum, frustum, frustum, -frustum, 0.1, 10);
    camera.position.set(0, 0, 3);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const texture = buildNavBallTexture();
    const geom = new THREE.SphereGeometry(1.0, 64, 48);
    // MeshBasicMaterial guarantees crisp matte readability with zero specular glare
    const mat = new THREE.MeshBasicMaterial({ map: texture });
    const sphere = new THREE.Mesh(geom, mat);
    sphere.quaternion.copy(Q_ZENITH_TO_CAM);
    scene.add(sphere);
    sphereRef.current = sphere;

    renderer.render(scene, camera);

    return () => {
      geom.dispose();
      mat.dispose();
      texture.dispose();
      renderer.dispose();
      rendererRef.current = null;
      sphereRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
    };
  }, [sizePx]);

  const pose = telemetry?.pose;
  const [tx, ty, tz, tw] = enuQuaternionToThree(
    pose?.qw ?? 1,
    pose?.qx ?? 0,
    pose?.qy ?? 0,
    pose?.qz ?? 0
  );
  const boosterQuat = new THREE.Quaternion(tx, ty, tz, tw).normalize();
  const sphereQuat = Q_ZENITH_TO_CAM.clone().multiply(boosterQuat.clone().invert());

  useEffect(() => {
    const sphere = sphereRef.current;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!sphere || !renderer || !scene || !camera) return;

    sphere.quaternion.copy(sphereQuat);
    renderer.render(scene, camera);
  });

  const vel = telemetry?.velocity;
  const speed = vel ? Math.hypot(vel.vx, vel.vy, vel.vz) : 0;
  const radiusPx = sizePx * 0.47;

  const prograde =
    vel && speed > 0.35
      ? projectEnuDirToNavBall([vel.vx, vel.vy, vel.vz], sphereQuat, radiusPx)
      : { x: 0, y: 0, visible: false };
  const retrograde =
    vel && speed > 0.35
      ? projectEnuDirToNavBall([-vel.vx, -vel.vy, -vel.vz], sphereQuat, radiusPx)
      : { x: 0, y: 0, visible: false };

  const padDir =
    pose && pose.agl_m > 2.0
      ? projectEnuDirToNavBall(
          [padCenter[0] - pose.x, padCenter[1] - pose.y, padCenter[2] - pose.z],
          sphereQuat,
          radiusPx
        )
      : { x: 0, y: 0, visible: false };

  const half = sizePx / 2;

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

      {/* Prograde / Retrograde / LZ-1 Markers + Clean Flat Golden Boresight Wings */}
      <svg
        viewBox={`0 0 ${sizePx} ${sizePx}`}
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {/* Prograde Marker */}
        {prograde.visible && (
          <g transform={`translate(${(half + prograde.x).toFixed(1)}, ${(half + prograde.y).toFixed(1)})`}>
            <circle cx="0" cy="0" r="8" fill="none" stroke="#4ade80" strokeWidth="2.2" />
            <circle cx="0" cy="0" r="1.8" fill="#4ade80" />
            <line x1="-13" y1="0" x2="-8" y2="0" stroke="#4ade80" strokeWidth="2" />
            <line x1="8" y1="0" x2="13" y2="0" stroke="#4ade80" strokeWidth="2" />
            <line x1="0" y1="-13" x2="0" y2="-8" stroke="#4ade80" strokeWidth="2" />
          </g>
        )}

        {/* Retrograde Marker */}
        {retrograde.visible && (
          <g transform={`translate(${(half + retrograde.x).toFixed(1)}, ${(half + retrograde.y).toFixed(1)})`}>
            <circle cx="0" cy="0" r="8" fill="none" stroke="#facc15" strokeWidth="2.2" />
            <line x1="-5" y1="-5" x2="5" y2="5" stroke="#facc15" strokeWidth="1.8" />
            <line x1="5" y1="-5" x2="-5" y2="5" stroke="#facc15" strokeWidth="1.8" />
            <line x1="-12" y1="6" x2="-7" y2="4" stroke="#facc15" strokeWidth="1.8" />
            <line x1="12" y1="6" x2="7" y2="4" stroke="#facc15" strokeWidth="1.8" />
            <line x1="0" y1="-13" x2="0" y2="-8" stroke="#facc15" strokeWidth="1.8" />
          </g>
        )}

        {/* LZ-1 Target Pad Diamond */}
        {padDir.visible && (
          <g transform={`translate(${(half + padDir.x).toFixed(1)}, ${(half + padDir.y).toFixed(1)})`}>
            <polygon
              points="0,-8 8,0 0,8 -8,0"
              fill="rgba(31,81,255,0.28)"
              stroke="#93c5fd"
              strokeWidth="2"
            />
          </g>
        )}

        {/* Crisp Flat Golden Rocket Level Reticle (━━┐  ●  ┌━━) */}
        <g transform={`translate(${half}, ${half})`}>
          {/* Left wing */}
          <path
            d="M -52,0 L -16,0 L -16,12"
            fill="none"
            stroke="#020617"
            strokeWidth="7.5"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M -52,0 L -16,0 L -16,12"
            fill="none"
            stroke="#eab308"
            strokeWidth="3.8"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* Right wing */}
          <path
            d="M 52,0 L 16,0 L 16,12"
            fill="none"
            stroke="#020617"
            strokeWidth="7.5"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          <path
            d="M 52,0 L 16,0 L 16,12"
            fill="none"
            stroke="#eab308"
            strokeWidth="3.8"
            strokeLinecap="square"
            strokeLinejoin="miter"
          />
          {/* Center boresight dot */}
          <circle cx="0" cy="0" r="5" fill="#eab308" stroke="#020617" strokeWidth="2" />
        </g>
      </svg>
    </div>
  );
}
