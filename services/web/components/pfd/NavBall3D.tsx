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

const TEX_W = 1024;
const TEX_H = 512;
const Q_ZENITH_TO_CAM = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  Math.PI / 2
);

/**
 * Build a crisp 1024x512 equirectangular KSP-style NavBall texture preserving the
 * Neon Blue (#1F51FF) / Sapphire Blue (#0F52BA) upper sky hemisphere gradient and
 * warm aerospace crimson-terracotta lower ground hemisphere gradient, with full
 * latitude/azimuth degree graduations, zenith/nadir poles, and crimson North meridian.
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

  // Sky hemisphere (+90° Zenith at y=0 down to 0° Horizon at y=halfH)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, halfH);
  skyGrad.addColorStop(0.0, "#1F51FF");
  skyGrad.addColorStop(0.35, "#1548D8");
  skyGrad.addColorStop(0.78, "#0F52BA");
  skyGrad.addColorStop(1.0, "#0A367F");
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, TEX_W, halfH);

  // Ground hemisphere (0° Horizon at y=halfH down to -90° Nadir at y=TEX_H)
  const gndGrad = ctx.createLinearGradient(0, halfH, 0, TEX_H);
  gndGrad.addColorStop(0.0, "#A93324");
  gndGrad.addColorStop(0.32, "#7C2217");
  gndGrad.addColorStop(0.75, "#4A130D");
  gndGrad.addColorStop(1.0, "#2B0906");
  ctx.fillStyle = gndGrad;
  ctx.fillRect(0, halfH, TEX_W, halfH);

  // Helper: map World ENU aviation heading (0°=N, 90°=E, 180°=S, 270°=W) to texture X.
  // Three.js SphereGeometry equator: u=0.0->West(270), 0.25->South(180), 0.50->East(90), 0.75->North(0).
  const headingToX = (hdgDeg: number): number => {
    const wrapped = ((hdgDeg % 360) + 360) % 360;
    const u = ((270 - wrapped + 360) % 360) / 360;
    return u * TEX_W;
  };
  const latToY = (latDeg: number): number => ((90 - latDeg) / 180) * TEX_H;

  // Subtle 15° latitude parallels
  for (let lat = -75; lat <= 75; lat += 15) {
    if (lat === 0) continue;
    const y = latToY(lat);
    const isMajor = Math.abs(lat) % 30 === 0;
    ctx.strokeStyle = isMajor ? "rgba(226,240,255,0.45)" : "rgba(226,240,255,0.18)";
    ctx.lineWidth = isMajor ? 1.8 : 1.0;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(TEX_W, y);
    ctx.stroke();
  }

  // Azimuth meridians every 45° (with North 0° highlighted in KSP red-orange)
  const majorHeadings = [0, 45, 90, 135, 180, 225, 270, 315];
  for (const hdg of majorHeadings) {
    const x = headingToX(hdg);
    const isNorth = hdg === 0;
    const isCardinal = hdg % 90 === 0;
    ctx.strokeStyle = isNorth
      ? "rgba(251, 113, 133, 0.92)"
      : isCardinal
        ? "rgba(226, 240, 255, 0.58)"
        : "rgba(226, 240, 255, 0.30)";
    ctx.lineWidth = isNorth ? 3.2 : isCardinal ? 2.0 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, TEX_H);
    ctx.stroke();

    // Pitch ladder tick marks every 10° along each cardinal meridian
    if (isCardinal) {
      for (let lat = -80; lat <= 80; lat += 10) {
        if (lat === 0) continue;
        const y = latToY(lat);
        const tickHalf = Math.abs(lat) % 30 === 0 ? 18 : 10;
        ctx.strokeStyle = isNorth ? "rgba(254,205,211,0.9)" : "rgba(241,245,249,0.85)";
        ctx.lineWidth = Math.abs(lat) % 30 === 0 ? 2.2 : 1.4;
        ctx.beginPath();
        ctx.moveTo(x - tickHalf, y);
        ctx.lineTo(x + tickHalf, y);
        ctx.stroke();

        // Crisp numeric pitch graduations at ±20, ±40, ±60
        if (Math.abs(lat) === 20 || Math.abs(lat) === 40 || Math.abs(lat) === 60) {
          ctx.fillStyle = "rgba(255,255,255,0.96)";
          ctx.font = "800 18px monospace";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(`${lat > 0 ? lat : Math.abs(lat)}`, x + tickHalf + 6, y);
        }
      }
    }
  }

  // Horizon Equator (0°): crisp bright line + 5° compass ticks
  ctx.strokeStyle = "#f8fafc";
  ctx.lineWidth = 4.0;
  ctx.beginPath();
  ctx.moveTo(0, halfH);
  ctx.lineTo(TEX_W, halfH);
  ctx.stroke();

  for (let hdg = 0; hdg < 360; hdg += 5) {
    const x = headingToX(hdg);
    const isMajor = hdg % 15 === 0;
    const tickH = isMajor ? 10 : 5;
    ctx.strokeStyle = hdg === 0 ? "#fb7185" : "rgba(248,250,252,0.85)";
    ctx.lineWidth = isMajor ? 2.0 : 1.2;
    ctx.beginPath();
    ctx.moveTo(x, halfH - tickH);
    ctx.lineTo(x, halfH + tickH);
    ctx.stroke();
  }

  // Heading labels around horizon & +45° / +72° latitude (visible right away when vertical!)
  const hdgLabels: Array<[number, string, boolean]> = [
    [0, "N", true],
    [45, "045", false],
    [90, "E", false],
    [135, "135", false],
    [180, "S", false],
    [225, "225", false],
    [270, "W", false],
    [315, "315", false],
  ];

  const drawLabelBand = (latDeg: number, fontSize: number) => {
    const y = latToY(latDeg);
    ctx.font = `800 ${fontSize}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const [hdg, text, isN] of hdgLabels) {
      const x = headingToX(hdg);
      ctx.fillStyle = "rgba(2,6,23,0.72)";
      const boxW = text.length > 1 ? fontSize * 2.1 : fontSize * 1.4;
      ctx.fillRect(x - boxW / 2, y - fontSize * 0.65, boxW, fontSize * 1.3);
      ctx.fillStyle = isN ? "#fb7185" : "#ffffff";
      ctx.fillText(text, x, y + 1);
    }
  };

  drawLabelBand(9, 23);
  drawLabelBand(45, 22);
  drawLabelBand(-45, 20);

  // +90° Zenith cap ring & +80° inner ring (bright Neon Blue / white target)
  const y80 = latToY(80);
  ctx.strokeStyle = "rgba(147, 197, 253, 0.9)";
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(0, y80);
  ctx.lineTo(TEX_W, y80);
  ctx.stroke();

  const yZen = latToY(87);
  ctx.fillStyle = "#e0f2fe";
  ctx.fillRect(0, 0, TEX_W, yZen);

  // -90° Nadir cap
  const yNad = latToY(-87);
  ctx.fillStyle = "#fca5a5";
  ctx.fillRect(0, yNad, TEX_W, TEX_H - yNad);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Compute projected 2D NavBall screen coordinate for a World ENU direction vector.
 * Returns null when the vector lies on the hidden back hemisphere of the sphere.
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
 * Interactive-clarity 3D WebGL Kerbal Space Program style Rocket NavBall.
 * Standing vertical on LZ-1 centers the `+90°` Zenith sky pole directly under the
 * crosshair; pitching/rolling smoothly rotates the graduated 3D sphere using true
 * quaternion math with zero gimbal lock, overlaid with Prograde, Retrograde, and LZ-1 markers.
 */
export function NavBall3D({ telemetry, padCenter = [0, 0, 0], sizePx = 232 }: NavBall3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sphereRef = useRef<THREE.Mesh | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const telemetryRef = useRef<TelemetryFrame | null>(telemetry);
  telemetryRef.current = telemetry;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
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

    // Orthographic view matches KSP's crisp circular NavBall projection
    const frustum = 1.03;
    const camera = new THREE.OrthographicCamera(-frustum, frustum, frustum, -frustum, 0.1, 10);
    camera.position.set(0, 0, 3);
    camera.lookAt(0, 0, 0);
    cameraRef.current = camera;

    const ambient = new THREE.AmbientLight(0xffffff, 1.05);
    scene.add(ambient);
    const keyLight = new THREE.DirectionalLight(0xe0f2fe, 0.72);
    keyLight.position.set(-1.5, 2.0, 3.0);
    scene.add(keyLight);

    const texture = buildNavBallTexture();
    const geom = new THREE.SphereGeometry(1.0, 48, 36);
    const mat = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.42,
      metalness: 0.08,
    });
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

  // Compute current sphere quaternion for both WebGL sphere & 2D vector markers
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
  const radiusPx = sizePx * 0.46;

  const prograde =
    vel && speed > 0.35
      ? projectEnuDirToNavBall([vel.vx, vel.vy, vel.vz], sphereQuat, radiusPx)
      : { x: 0, y: 0, visible: false };
  const retrograde =
    vel && speed > 0.35
      ? projectEnuDirToNavBall([-vel.vx, -vel.vy, -vel.vz], sphereQuat, radiusPx)
      : { x: 0, y: 0, visible: false };

  // Vector from booster toward LZ-1 center (useful during descent/approach)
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
    <div
      className="relative h-full w-full overflow-hidden rounded-full border-2 border-sapphire/80 bg-black shadow-[inset_0_0_18px_rgba(0,0,0,0.9),0_0_18px_rgba(31,81,255,0.28)]"
    >
      {/* 3D WebGL Graduated Sphere Canvas */}
      <div ref={mountRef} className="h-full w-full" />

      {/* Spherical Rim Lighting & Depth Vignette */}
      <div
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          background:
            "radial-gradient(circle at 36% 30%, rgba(255,255,255,0.14) 0%, transparent 45%, rgba(0,4,16,0.68) 100%)",
        }}
      />

      {/* Prograde / Retrograde / LZ-1 Markers + Central KSP Rocket Level Indicator */}
      <svg
        viewBox={`0 0 ${sizePx} ${sizePx}`}
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {/* Prograde Marker (Neon Green-Cyan Velocity Circle) */}
        {prograde.visible && (
          <g transform={`translate(${(half + prograde.x).toFixed(1)}, ${(half + prograde.y).toFixed(1)})`}>
            <circle cx="0" cy="0" r="6" fill="none" stroke="#4ade80" strokeWidth="1.8" />
            <circle cx="0" cy="0" r="1.4" fill="#4ade80" />
            <line x1="-10" y1="0" x2="-6" y2="0" stroke="#4ade80" strokeWidth="1.6" />
            <line x1="6" y1="0" x2="10" y2="0" stroke="#4ade80" strokeWidth="1.6" />
            <line x1="0" y1="-10" x2="0" y2="-6" stroke="#4ade80" strokeWidth="1.6" />
          </g>
        )}

        {/* Retrograde Marker (Amber X-Circle — align nose here for Hoverslam braking!) */}
        {retrograde.visible && (
          <g transform={`translate(${(half + retrograde.x).toFixed(1)}, ${(half + retrograde.y).toFixed(1)})`}>
            <circle cx="0" cy="0" r="6" fill="none" stroke="#facc15" strokeWidth="1.8" />
            <line x1="-4" y1="-4" x2="4" y2="4" stroke="#facc15" strokeWidth="1.5" />
            <line x1="4" y1="-4" x2="-4" y2="4" stroke="#facc15" strokeWidth="1.5" />
            <line x1="-9" y1="5" x2="-5" y2="3" stroke="#facc15" strokeWidth="1.4" />
            <line x1="9" y1="5" x2="5" y2="3" stroke="#facc15" strokeWidth="1.4" />
            <line x1="0" y1="-10" x2="0" y2="-6" stroke="#facc15" strokeWidth="1.4" />
          </g>
        )}

        {/* LZ-1 Target Pad Marker (Cyan-Neon Diamond) */}
        {padDir.visible && (
          <g transform={`translate(${(half + padDir.x).toFixed(1)}, ${(half + padDir.y).toFixed(1)})`}>
            <polygon
              points="0,-6 6,0 0,6 -6,0"
              fill="rgba(31,81,255,0.28)"
              stroke="#60a5fa"
              strokeWidth="1.5"
            />
          </g>
        )}

        {/* KSP-Style Fixed Center Rocket Boresight Wings (-v-) */}
        <g transform={`translate(${half}, ${half})`}>
          <path
            d="M -28,0 L -11,0 L 0,9 L 11,0 L 28,0"
            fill="none"
            stroke="#020617"
            strokeWidth="4.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M -28,0 L -11,0 L 0,9 L 11,0 L 28,0"
            fill="none"
            stroke="#f8fafc"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="0" cy="0" r="2.6" fill="#facc15" stroke="#020617" strokeWidth="1" />
        </g>
      </svg>
    </div>
  );
}
