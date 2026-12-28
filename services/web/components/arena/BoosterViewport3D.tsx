"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { DigitalTwinCamPip } from "@/components/cameras/DigitalTwinCamPip";
import { enuQuaternionToThree, enuToLatLon, enuToThreeCoords } from "@/lib/avionics";
import {
  DEFAULT_API_BASE_URL,
  DEG_TO_RAD,
  THEME_COLORS,
  TRAIL_MAX_POINTS,
  VIEWPORT_DEFAULTS,
} from "@/lib/constants";
import type { CameraBundle, PublicConfig, TelemetryFrame } from "@/lib/contracts";

export type CameraMode = "orbit" | "follow" | "pad" | "top" | "coast";

interface BoosterViewport3DProps {
  telemetry: TelemetryFrame | null;
  config: PublicConfig | null;
  trail: TelemetryFrame[];
  cameras?: CameraBundle | null;
  expectedMarkerIds?: number[];
  showCameraPipControls?: boolean;
  className?: string;
}

/** Map World ENU coordinates (x=East, y=North, z=Up) to Three.js Y-Up scene coordinates. */
function enuToThree(x: number, y: number, z: number): THREE.Vector3 {
  const [tx, ty, tz] = enuToThreeCoords(x, y, z);
  return new THREE.Vector3(tx, ty, tz);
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

    // Circular weathered aerospace concrete deck
    ctx.fillStyle = "#161d29";
    ctx.fillRect(0, 0, size, size);
    ctx.beginPath();
    ctx.arc(cx, cy, half * 0.98, 0, Math.PI * 2);
    ctx.fillStyle = "#dce3ec";
    ctx.fill();

    // Outer Sapphire Blue ring & inner Neon Blue ring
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

    // SpaceX-style central 'X' landing bullseye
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

    // Stamp 4 Macro (IDs 0-3) and 4 Micro (IDs 4-7) nested fiducial squares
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
      padCfg?.micro_marker_offset_ratio ?? 0.048,
      padCfg?.micro_marker_size_ratio ?? 0.032,
      "#facc15"
    );
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Interactive Three.js 3D Digital Twin of the Falcon 9 Block 5 First-Stage Booster
 * (gimbaled Merlin TVC + Mach-diamond flame plume, reentry plasma bow-shock sheath,
 * 4 articulated titanium Grid Fins, 4 deploying shock-absorbing Landing Legs) over LZ-1.
 */
export function BoosterViewport3D({
  telemetry,
  config,
  trail,
  cameras = null,
  expectedMarkerIds = [0, 1, 2, 3, 4, 5, 6, 7],
  showCameraPipControls = false,
  className = "h-full",
}: BoosterViewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [cameraMode, setCameraMode] = useState<CameraMode>("orbit");
  const cameraModeRef = useRef<CameraMode>("orbit");
  const telemetryRef = useRef<TelemetryFrame | null>(null);
  const trailRef = useRef<TelemetryFrame[]>([]);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  useEffect(() => {
    telemetryRef.current = telemetry;
  }, [telemetry]);

  useEffect(() => {
    trailRef.current = trail;
  }, [trail]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#010510");
    scene.fog = new THREE.FogExp2("#010510", 0.000038);

    const camera = new THREE.PerspectiveCamera(
      VIEWPORT_DEFAULTS.fovDeg,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      VIEWPORT_DEFAULTS.nearPlaneM,
      VIEWPORT_DEFAULTS.farPlaneM
    );
    camera.position.set(...VIEWPORT_DEFAULTS.initialCameraPos);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 24000;
    controls.target.set(0, 18, 0);

    // Aerospace launch-range lighting
    scene.add(new THREE.HemisphereLight("#93c5fd", "#0a1326", 1.15));
    const sun = new THREE.DirectionalLight("#f8fafc", 1.4);
    sun.position.set(140, 260, 110);
    scene.add(sun);

    // Dual-LOD Georeferenced SpaceX Dark-Theme Cape Canaveral Earth Map (LC-13 / LZ-1)
    const localExtentM = config?.earth_map?.local_extent_m ?? 2400;
    const regionalExtentM = config?.earth_map?.regional_extent_m ?? 48000;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const texLoader = new THREE.TextureLoader();
    texLoader.setCrossOrigin("anonymous");

    const regionalMat = new THREE.MeshBasicMaterial({
      color: "#030917",
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const localMat = new THREE.MeshBasicMaterial({
      color: "#040c1f",
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    const regionalTex = texLoader.load(
      `${DEFAULT_API_BASE_URL}/api/v1/maps/regional`,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        regionalMat.color.set("#ffffff");
        regionalMat.map = tex;
        regionalMat.needsUpdate = true;
      }
    );
    const localTex = texLoader.load(
      `${DEFAULT_API_BASE_URL}/api/v1/maps/local`,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAniso;
        localMat.color.set("#ffffff");
        localMat.map = tex;
        localMat.needsUpdate = true;
      }
    );

    const regionalPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(regionalExtentM, regionalExtentM),
      regionalMat
    );
    regionalPlane.rotation.x = -Math.PI / 2;
    regionalPlane.position.y = -0.35;
    scene.add(regionalPlane);

    const localPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(localExtentM, localExtentM),
      localMat
    );
    localPlane.rotation.x = -Math.PI / 2;
    localPlane.position.y = -0.04;
    scene.add(localPlane);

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
    scene.add(padMesh);

    // Range-corridor geofence wireframe box
    let gfLineMat: THREE.LineBasicMaterial | null = null;
    const gf = config?.corridor_geofence;
    if (gf) {
      const gfW = gf.max_x_m - gf.min_x_m;
      const gfH = Math.min(220, gf.max_z_m - gf.min_z_m);
      const gfD = gf.max_y_m - gf.min_y_m;
      const gfEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(gfW, gfH, gfD));
      gfLineMat = new THREE.LineBasicMaterial({
        color: THEME_COLORS.sapphireBlue,
        transparent: true,
        opacity: 0.28,
      });
      const gfLines = new THREE.LineSegments(gfEdges, gfLineMat);
      gfLines.position.set(
        (gf.min_x_m + gf.max_x_m) / 2,
        gfH / 2,
        -(gf.min_y_m + gf.max_y_m) / 2
      );
      scene.add(gfLines);
    }

    // -------------------------------------------------------------------------
    // Articulated Falcon 9 Block 5 First-Stage Booster Assembly (Y-Up in Three.js)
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

    const whiteTankMat = new THREE.MeshStandardMaterial({
      color: "#f1f5f9",
      roughness: 0.36,
      metalness: 0.15,
    });
    const carbonMat = new THREE.MeshStandardMaterial({
      color: "#0f172a",
      roughness: 0.62,
      metalness: 0.28,
    });
    const titaniumMat = new THREE.MeshStandardMaterial({
      color: "#64748b",
      roughness: 0.34,
      metalness: 0.68,
    });
    const sapphireMat = new THREE.MeshStandardMaterial({
      color: THEME_COLORS.sapphireBlue,
      emissive: THEME_COLORS.sapphireDeep,
      emissiveIntensity: 0.35,
      roughness: 0.35,
    });

    // Octaweb base, LOX/RP-1 white fuselage, dorsal raceway, and carbon Interstage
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

    const raceway = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, tankH * 0.94, 0.26),
      sapphireMat
    );
    raceway.position.set(radius + 0.04, octaTopY + tankH / 2, 0);
    boosterGroup.add(raceway);

    const interstageMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 1.01, radius * 1.01, interH, 32),
      carbonMat
    );
    interstageMesh.position.y = interBotY + interH / 2;
    boosterGroup.add(interstageMesh);

    // 2-Axis Gimbaled Merlin-1D Nozzle + Supersonic Mach-Diamond Exhaust Plume
    const nozzleLen = bCfg?.nozzle_length_m ?? 1.45;
    const nozzleR = bCfg?.nozzle_exit_radius_m ?? 0.54;
    const tvcPivot = new THREE.Group();
    tvcPivot.position.set(0, baseY, 0);

    const nozzleBell = new THREE.Mesh(
      new THREE.CylinderGeometry(nozzleR * 0.58, nozzleR, nozzleLen, 24, 1, true),
      titaniumMat
    );
    nozzleBell.position.y = -nozzleLen / 2;
    tvcPivot.add(nozzleBell);

    const outerPlumeMat = new THREE.MeshBasicMaterial({
      color: "#fb923c",
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const outerPlume = new THREE.Mesh(
      new THREE.ConeGeometry(nozzleR * 1.55, 11.5, 24, 1, true),
      outerPlumeMat
    );
    outerPlume.rotation.x = Math.PI;
    outerPlume.position.y = -nozzleLen - 5.75;
    tvcPivot.add(outerPlume);

    const corePlumeMat = new THREE.MeshBasicMaterial({
      color: "#fef08a",
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const corePlume = new THREE.Mesh(
      new THREE.ConeGeometry(nozzleR * 0.85, 6.2, 20),
      corePlumeMat
    );
    corePlume.rotation.x = Math.PI;
    corePlume.position.y = -nozzleLen - 3.1;
    tvcPivot.add(corePlume);

    boosterGroup.add(tvcPivot);

    // Reentry Ionized Plasma Bow-Shock Sheath (activates when `plasma_index > 0`)
    const plasmaMat = new THREE.MeshBasicMaterial({
      color: "#f97316",
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const plasmaSheath = new THREE.Mesh(
      new THREE.SphereGeometry(radius * 2.15, 28, 20, 0, Math.PI * 2, Math.PI * 0.45, Math.PI * 0.55),
      plasmaMat
    );
    plasmaSheath.position.y = baseY + 1.2;
    boosterGroup.add(plasmaSheath);

    // 4 Articulated Titanium Waffle Grid Fins (+X, +Y_ENU/-Z_Three, -X, -Y_ENU/+Z_Three)
    const finY = bCfg?.grid_fin_z_from_com_m ?? 18.2;
    const finSpan = bCfg?.grid_fin_span_m ?? 1.58;
    const finChord = bCfg?.grid_fin_chord_m ?? 1.24;
    const finPivots: THREE.Group[] = [];
    const azimuths = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2];

    azimuths.forEach((az) => {
      const mountGroup = new THREE.Group();
      mountGroup.position.set(
        (radius + 0.08) * Math.cos(az),
        finY,
        -(radius + 0.08) * Math.sin(az)
      );
      mountGroup.rotation.y = az;

      const finHinge = new THREE.Group();
      const paddle = new THREE.Mesh(
        new THREE.BoxGeometry(finSpan, 0.11, finChord),
        titaniumMat
      );
      paddle.position.x = finSpan / 2 + 0.12;
      finHinge.add(paddle);

      const frameWire = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(finSpan * 0.92, 0.13, finChord * 0.9)),
        new THREE.LineBasicMaterial({ color: "#0f172a" })
      );
      frameWire.position.x = finSpan / 2 + 0.12;
      finHinge.add(frameWire);

      mountGroup.add(finHinge);
      boosterGroup.add(mountGroup);
      finPivots.push(finHinge);
    });

    // 4 Articulated Deployable Carbon-Fiber Landing Legs + Contact Footpads
    const legHingeY = bCfg?.leg_hinge_z_from_com_m ?? -19.2;
    const legHingeR = bCfg?.leg_hinge_radial_offset_m ?? 1.8;
    const legLen = bCfg?.leg_length_m ?? 7.6;
    const footR = bCfg?.footpad_radius_m ?? 0.45;
    const stowedAngleRad = Math.PI - (bCfg?.leg_stowed_angle_deg ?? 4.0) * DEG_TO_RAD;
    const deployedAngleRad = (bCfg?.leg_deployed_angle_deg ?? 52.0) * DEG_TO_RAD;

    const legHinges: THREE.Group[] = [];
    const legFootMats: THREE.MeshStandardMaterial[] = [];

    azimuths.forEach((az) => {
      const legMount = new THREE.Group();
      legMount.position.set(
        legHingeR * Math.cos(az),
        legHingeY,
        -legHingeR * Math.sin(az)
      );
      legMount.rotation.y = az;

      const legHinge = new THREE.Group();
      // Local strut runs down `-Y` when angle = 0; positive Z rotation swings outward `+X`!
      const mainStrut = new THREE.Mesh(
        new THREE.CylinderGeometry(0.16, 0.22, legLen, 14),
        carbonMat
      );
      mainStrut.position.y = -legLen / 2;
      legHinge.add(mainStrut);

      const aeroFairing = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, legLen * 0.84, 0.62),
        carbonMat
      );
      aeroFairing.position.set(0.08, -legLen * 0.44, 0);
      legHinge.add(aeroFairing);

      const footMat = new THREE.MeshStandardMaterial({
        color: "#64748b",
        emissive: "#000000",
        emissiveIntensity: 0.5,
        roughness: 0.4,
      });
      const footPad = new THREE.Mesh(
        new THREE.CylinderGeometry(footR * 1.1, footR * 1.25, 0.18, 18),
        footMat
      );
      footPad.position.y = -legLen;
      legHinge.add(footPad);

      legMount.add(legHinge);
      boosterGroup.add(legMount);
      legHinges.push(legHinge);
      legFootMats.push(footMat);
    });

    scene.add(boosterGroup);

    // 3D Flight Trajectory Ribbon (Neon Blue)
    const trailGeometry = new THREE.BufferGeometry();
    const trailPositions = new Float32Array(TRAIL_MAX_POINTS * 3);
    trailGeometry.setAttribute("position", new THREE.BufferAttribute(trailPositions, 3));
    trailGeometry.setDrawRange(0, 0);
    const trailLine = new THREE.Line(
      trailGeometry,
      new THREE.LineBasicMaterial({
        color: THEME_COLORS.neonBlue,
        transparent: true,
        opacity: 0.92,
      })
    );
    scene.add(trailLine);

    // Vertical Drop-Line & Ground Target Footprint Ring on LZ-1
    const dropLineGeometry = new THREE.BufferGeometry();
    dropLineGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([0, 10, 0, 0, 0.32, 0]), 3)
    );
    const dropLineMaterial = new THREE.LineDashedMaterial({
      color: THEME_COLORS.neonBlue,
      dashSize: 0.8,
      gapSize: 0.5,
      transparent: true,
      opacity: 0.85,
    });
    const dropLine = new THREE.Line(dropLineGeometry, dropLineMaterial);
    dropLine.computeLineDistances();
    scene.add(dropLine);

    const dropRingGeometry = new THREE.RingGeometry(2.2, 2.65, 48);
    const dropRingMaterial = new THREE.MeshBasicMaterial({
      color: THEME_COLORS.neonBlue,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    const dropRing = new THREE.Mesh(dropRingGeometry, dropRingMaterial);
    dropRing.rotation.x = -Math.PI / 2;
    dropRing.position.set(0, 0.34, 0);
    scene.add(dropRing);

    const padCenterX = config?.landing_pad.center_m[0] ?? 0;
    const padCenterY = config?.landing_pad.center_m[1] ?? 0;
    const padTolRadius = config?.landing_pad.landing_tolerance_radius_m ?? 4.5;

    const resizeObserver = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let animId = 0;
    const animate = () => {
      animId = window.requestAnimationFrame(animate);
      const latest = telemetryRef.current;

      if (latest) {
        const pos = enuToThree(latest.pose.x, latest.pose.y, latest.pose.z);
        boosterGroup.position.copy(pos);

        const [tx, ty, tz, tw] = enuQuaternionToThree(
          latest.pose.qw,
          latest.pose.qx,
          latest.pose.qy,
          latest.pose.qz
        );
        boosterGroup.quaternion.set(tx, ty, tz, tw).normalize();

        // 2-axis TVC nozzle gimbal + live throttle exhaust flame animation
        tvcPivot.rotation.z = -latest.propulsion.tvc_pitch_deg * DEG_TO_RAD;
        tvcPivot.rotation.x = latest.propulsion.tvc_yaw_deg * DEG_TO_RAD;

        const throttle = latest.propulsion.throttle;
        const armedActive =
          latest.safety.propulsion_armed && !latest.safety.fts_active && throttle > 0.015;
        outerPlume.visible = armedActive;
        corePlume.visible = armedActive;
        if (armedActive) {
          const jitter = 0.94 + 0.12 * Math.sin(performance.now() * 0.045);
          const plumeScale = (0.45 + 0.85 * throttle) * jitter;
          outerPlume.scale.set(1, plumeScale, 1);
          corePlume.scale.set(1, plumeScale, 1);
          outerPlumeMat.opacity = Math.min(0.88, 0.35 + 0.55 * throttle);
          corePlumeMat.opacity = Math.min(0.96, 0.5 + 0.45 * throttle);
        } else {
          outerPlumeMat.opacity = 0;
          corePlumeMat.opacity = 0;
        }

        // Reentry plasma bow-shock sheath intensity
        const pIdx = latest.aerothermal.plasma_index;
        plasmaMat.opacity = pIdx > 0.01 ? Math.min(0.78, pIdx * 0.82) : 0.0;

        // 4 Titanium Grid-Fin rotations
        finPivots.forEach((finPivot, idx) => {
          const deg = latest.surfaces.grid_fins_deg[idx] ?? 0;
          finPivot.rotation.x = deg * DEG_TO_RAD;
        });

        // 4 Landing-Leg hinge angle + Neon-Blue touchdown contact highlight
        const prog = latest.surfaces.legs_deploy_progress;
        const legAngle = stowedAngleRad + prog * (deployedAngleRad - stowedAngleRad);
        legHinges.forEach((hinge, idx) => {
          hinge.rotation.z = legAngle;
          const contacted = latest.surfaces.leg_contacts[idx] ?? false;
          legFootMats[idx].emissive.set(contacted ? THEME_COLORS.neonBlue : "#000000");
        });

        // Update vertical drop-line & ground footprint ring onto LZ-1
        const deckY = padThick + 0.04;
        const dropAttr = dropLineGeometry.getAttribute("position") as THREE.BufferAttribute;
        dropAttr.setXYZ(0, pos.x, Math.max(deckY, pos.y + baseY), pos.z);
        dropAttr.setXYZ(1, pos.x, deckY, pos.z);
        dropAttr.needsUpdate = true;
        dropLine.computeLineDistances();

        dropRing.position.set(pos.x, deckY, pos.z);
        const overPad =
          Math.hypot(latest.pose.x - padCenterX, latest.pose.y - padCenterY) <= padTolRadius;
        const dropColor = overPad ? THEME_COLORS.neonBlue : "#facc15";
        dropLineMaterial.color.set(dropColor);
        dropRingMaterial.color.set(dropColor);

        if (gfLineMat) {
          gfLineMat.color.set(
            latest.safety.corridor_clamped ? "#ef4444" : THEME_COLORS.sapphireBlue
          );
          gfLineMat.opacity = latest.safety.corridor_clamped ? 0.8 : 0.28;
        }

        if (cameraModeRef.current === "follow") {
          const desired = pos.clone().add(new THREE.Vector3(...VIEWPORT_DEFAULTS.followOffset));
          camera.position.lerp(desired, 0.08);
          controls.target.lerp(pos, 0.14);
        } else if (cameraModeRef.current === "pad") {
          camera.position.lerp(new THREE.Vector3(...VIEWPORT_DEFAULTS.snapPadCameraPos), 0.08);
          controls.target.lerp(new THREE.Vector3(0, 14, 0), 0.12);
        } else if (cameraModeRef.current === "top") {
          camera.position.lerp(new THREE.Vector3(...VIEWPORT_DEFAULTS.topDownCameraPos), 0.08);
          controls.target.lerp(new THREE.Vector3(0, 0, 0), 0.12);
        } else if (cameraModeRef.current === "coast") {
          camera.position.lerp(new THREE.Vector3(...VIEWPORT_DEFAULTS.coastCameraPos), 0.07);
          controls.target.lerp(new THREE.Vector3(0, 12, 0), 0.10);
        }
      }

      const history = trailRef.current;
      const count = Math.min(history.length, TRAIL_MAX_POINTS);
      const startIdx = Math.max(0, history.length - count);
      const attr = trailGeometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        const pt = history[startIdx + i];
        const v = enuToThree(pt.pose.x, pt.pose.y, pt.pose.z);
        attr.setXYZ(i, v.x, v.y, v.z);
      }
      attr.needsUpdate = true;
      trailGeometry.setDrawRange(0, count);

      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      controls.dispose();
      padTex.dispose();
      localTex.dispose();
      regionalTex.dispose();
      localMat.dispose();
      regionalMat.dispose();
      dropLineGeometry.dispose();
      dropLineMaterial.dispose();
      dropRingGeometry.dispose();
      dropRingMaterial.dispose();
      gfLineMat?.dispose();
      renderer.dispose();
    };
  }, [config]);

  const modes: ReadonlyArray<{ id: CameraMode; label: string }> = [
    { id: "orbit", label: "Free Orbit" },
    { id: "follow", label: "Follow Booster" },
    { id: "pad", label: "LZ-1 Tower" },
    { id: "top", label: "Top-Down" },
    { id: "coast", label: "Cape Coast" },
  ];

  const originLat = config?.earth_map?.origin_lat_deg ?? 28.4858;
  const originLon = config?.earth_map?.origin_lon_deg ?? -80.5444;
  const gps = enuToLatLon(
    telemetry?.pose.x ?? 0,
    telemetry?.pose.y ?? 0,
    originLat,
    originLon
  );

  return (
    <section
      className={`relative flex min-h-0 flex-col overflow-hidden rounded-xl border border-sapphire/45 bg-black ${className}`}
    >
      <div className="z-10 flex items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-3 py-1.5">
        <div className="flex items-center gap-2.5">
          <h2 className="text-[11px] font-bold uppercase tracking-wider text-neon">
            3D Falcon Booster Digital Twin
          </h2>
          {telemetry && (
            <span className="flex items-center gap-2 text-[10.5px] font-bold">
              <span className="text-red-400">X {telemetry.pose.x.toFixed(1)}</span>
              <span className="text-green-400">Y {telemetry.pose.y.toFixed(1)}</span>
              <span className="text-sky-400">AGL {telemetry.pose.agl_m.toFixed(1)}m</span>
              <span className="text-neon-bright">
                T {telemetry.propulsion.thrust_kn.toFixed(0)}kN
              </span>
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setCameraMode(m.id)}
              className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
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
        {/* Cape Canaveral LC-13 / LZ-1 Live Geodetic Telemetry Badge */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded bg-black/80 px-2.5 py-1 font-mono text-[9.5px] font-bold text-slate-200 ring-1 ring-sapphire/60">
          <span className="text-neon-bright">
            {config?.earth_map?.site_label ?? "Cape Canaveral SFS • LC-13 / LZ-1"}
          </span>{" "}
          • {gps.latDeg.toFixed(4)}°N {Math.abs(gps.lonDeg).toFixed(4)}°W
        </div>
        {(telemetry?.aerothermal.plasma_blackout || telemetry?.safety.corridor_clamped) && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2">
            {telemetry.aerothermal.plasma_blackout && (
              <span className="rounded bg-orange-600/90 px-2.5 py-0.5 text-[10px] font-extrabold tracking-widest text-white shadow">
                PLASMA SHEATH GPS BLACKOUT
              </span>
            )}
            {telemetry.safety.corridor_clamped && (
              <span className="rounded bg-amber-500/90 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-black shadow">
                RANGE CORRIDOR CLAMP
              </span>
            )}
          </div>
        )}
        {showCameraPipControls && (
          <DigitalTwinCamPip cameras={cameras} expectedMarkerIds={expectedMarkerIds} />
        )}
      </div>
    </section>
  );
}
