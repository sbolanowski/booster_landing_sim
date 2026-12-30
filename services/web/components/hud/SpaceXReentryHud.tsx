"use client";

import { PadVisionCameraView } from "@/components/cameras/PadVisionCameraView";
import {
  computeBoosterKinematics,
  computeHomeNavigation,
  computeRocketElevationDeg,
  computeRocketTiltDeg,
  enuToLatLon,
  normalizeHeadingDeg,
} from "@/lib/avionics";
import { FULL_CIRCLE_DEG, HUD_CONSTANTS, RAD_TO_DEG, THEME_COLORS } from "@/lib/constants";
import { cameraFrameSrc, type CameraBundle, type TelemetryFrame } from "@/lib/contracts";
import { formatDistanceParts, formatSpeedParts } from "@/lib/units";

interface SpaceXReentryHudProps {
  cameras: CameraBundle | null;
  telemetry: TelemetryFrame | null;
  expectedMarkerIds: number[];
  padCenter?: [number, number, number];
  padToleranceM?: number;
  latencyMs: number | null;
  wsCommandConnected: boolean;
  showBellyPip: boolean;
  onTogglePip: () => void;
}

const CARDINAL_LABELS: Record<number, string> = {
  0: "N",
  90: "E",
  180: "S",
  270: "W",
};

const COMPASS_HALF_SPAN_DEG = 56;

/**
 * SpaceX-style Booster Reentry & Landing Head-Up Display overlaid over `interstage_cam`.
 * Renders Neon/Sapphire Blue vector attitude/altitude/speed ladders, Mach/Max-Q/Heat-Flux
 * aerothermal telemetry, 2-axis TVC gimbal bullseye, 4-leg lock status, and `belly_cam` PiP.
 */
export function SpaceXReentryHud({
  cameras,
  telemetry,
  expectedMarkerIds,
  padCenter = [0, 0, 0],
  padToleranceM = 4.5,
  latencyMs,
  wsCommandConnected,
  showBellyPip,
  onTogglePip,
}: SpaceXReentryHudProps) {
  const rollDeg = (telemetry?.pose.roll ?? 0) * RAD_TO_DEG;
  const elevationDeg = computeRocketElevationDeg(
    telemetry?.pose.qw ?? 1,
    telemetry?.pose.qx ?? 0,
    telemetry?.pose.qy ?? 0,
    telemetry?.pose.qz ?? 0
  );
  const tiltDeg = computeRocketTiltDeg(
    telemetry?.pose.qw ?? 1,
    telemetry?.pose.qx ?? 0,
    telemetry?.pose.qy ?? 0,
    telemetry?.pose.qz ?? 0
  );
  const yawRad = telemetry?.pose.yaw ?? 0;
  const headingDeg = normalizeHeadingDeg(yawRad);

  const homeNav = computeHomeNavigation(
    telemetry?.pose.x ?? 0,
    telemetry?.pose.y ?? 0,
    yawRad,
    padCenter[0],
    padCenter[1],
    padToleranceM
  );
  const gps = enuToLatLon(telemetry?.pose.x ?? 0, telemetry?.pose.y ?? 0);
  const homeClampedRelDeg = Math.max(
    -COMPASS_HALF_SPAN_DEG,
    Math.min(COMPASS_HALF_SPAN_DEG, homeNav.relativeDeg)
  );
  const compassMarkerX = 170 + homeClampedRelDeg * HUD_CONSTANTS.compassPxPerDeg;
  const homeOffScale = Math.abs(homeNav.relativeDeg) > COMPASS_HALF_SPAN_DEG;

  const vx = telemetry?.velocity.vx ?? 0;
  const vy = telemetry?.velocity.vy ?? 0;
  const vz = telemetry?.velocity.vz ?? 0;
  const aglM = telemetry?.pose.agl_m ?? 0;

  const detectedIds = new Set((cameras?.fiducials ?? []).map((m) => m.marker_id));
  const ftsActive = telemetry?.safety.fts_active ?? false;
  const armed = telemetry?.safety.propulsion_armed ?? false;
  const corridorClamped = telemetry?.safety.corridor_clamped ?? false;
  const propellantDepleted = telemetry?.safety.propellant_depleted ?? false;
  const plasmaBlackout = telemetry?.aerothermal.plasma_blackout ?? false;

  const prop = telemetry?.propulsion;
  const aero = telemetry?.aerothermal;
  const surf = telemetry?.surfaces;
  const legContactsCount = (surf?.leg_contacts ?? []).filter(Boolean).length;

  const kin = computeBoosterKinematics(
    vx,
    vy,
    vz,
    aglM,
    prop?.thrust_kn ?? 0,
    prop?.total_mass_kg ?? 34200
  );
  const totalSpeedMps = kin.totalSpeedMps;
  const horizSpeedMps = kin.horizontalSpeedMps;
  const totalSpeedFmt = formatSpeedParts(totalSpeedMps);
  const horizSpeedFmt = formatSpeedParts(horizSpeedMps);
  const vertSpeedFmt = formatSpeedParts(vz, true);
  const aglFmt = formatDistanceParts(Math.max(0, aglM));
  const poseXFmt = formatDistanceParts(telemetry?.pose.x ?? 0);
  const poseYFmt = formatDistanceParts(telemetry?.pose.y ?? 0);
  const homeDistFmt = formatDistanceParts(homeNav.distanceM);
  const vsiColor =
    vz < -8.0 ? "#f87171" : vz < -2.2 ? "#facc15" : vz > 0.5 ? "#60a5fa" : "#e2e8f0";
  const hvelColor = horizSpeedMps > 6.0 ? "#facc15" : "#60a5fa";
  const vsiBarClamped = Math.max(-1, Math.min(1, vz / 25));
  const vsiNeedleY = 232 - vsiBarClamped * 96;

  const hudColor = ftsActive ? "#f87171" : THEME_COLORS.neonBlue;
  const hudDim = ftsActive ? "rgba(248,113,113,0.45)" : THEME_COLORS.neonBlueDim;

  const baseHeadingTick = Math.floor(headingDeg / 15) * 15;
  const compassTicks: number[] = [];
  for (let offset = -60; offset <= 60; offset += 15) {
    compassTicks.push(baseHeadingTick + offset);
  }

  const speedStep = 5;
  const baseSpeed = Math.floor(totalSpeedMps / speedStep) * speedStep;
  const speedTicks = [-15, -10, -5, 0, 5, 10, 15]
    .map((d) => baseSpeed + d)
    .filter((v) => v >= 0);

  const altStep = 10;
  const baseAlt = Math.floor(aglM / altStep) * altStep;
  const altTicks = [-30, -20, -10, 0, 10, 20, 30, 40]
    .map((d) => baseAlt + d)
    .filter((v) => v >= 0);

  // TVC nozzle vector indicator inside mini bullseye
  const tvcDx = Math.max(-16, Math.min(16, (prop?.tvc_yaw_deg ?? 0) * 2.3));
  const tvcDy = Math.max(-16, Math.min(16, -(prop?.tvc_pitch_deg ?? 0) * 2.3));

  return (
    <div
      className={`relative h-full w-full overflow-hidden rounded-xl border bg-black select-none transition-colors ${
        ftsActive
          ? "border-red-500 shadow-[inset_0_0_24px_rgba(239,68,68,0.4)]"
          : plasmaBlackout
            ? "border-orange-500 shadow-[inset_0_0_24px_rgba(249,115,22,0.35)]"
            : corridorClamped
              ? "border-amber-400"
              : "border-sapphire/50"
      }`}
    >
      {/* Live Interstage Downlink Camera Backdrop */}
      {cameras ? (
        <img
          src={cameraFrameSrc(cameras.interstage)}
          alt="Booster Interstage Camera"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-slate-950 text-slate-400">
          <div className="font-mono text-xs uppercase tracking-widest text-neon-bright">
            Acquiring Booster Interstage Downlink...
          </div>
          <div className="mt-1 text-[11px] text-slate-500">interstage_cam @ MuJoCo OSMesa</div>
        </div>
      )}

      {/* Vignette for high-contrast HUD legibility */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at center, transparent 52%, rgba(2, 6, 23, 0.65) 100%)",
        }}
      />

      {/* Top-Center Docked Heading Compass Tape (hugs top edge cleanly with 80% HUD opacity) */}
      <div className="pointer-events-none absolute left-1/2 top-2 z-10 w-[340px] -translate-x-1/2 opacity-80">
        <svg viewBox="0 0 340 66" className="h-[66px] w-full">
          <defs>
            <clipPath id="compass-clip-top">
              <rect x="0" y="0" width="340" height="44" />
            </clipPath>
          </defs>
          <g clipPath="url(#compass-clip-top)">
            <line x1="0" y1="36" x2="340" y2="36" stroke={hudColor} strokeWidth="1.5" />
            {compassTicks.map((rawDeg) => {
              const wrapped = ((rawDeg % FULL_CIRCLE_DEG) + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
              const x = 170 + (rawDeg - headingDeg) * HUD_CONSTANTS.compassPxPerDeg;
              const label = CARDINAL_LABELS[wrapped] ?? String(wrapped).padStart(3, "0");
              const isMajor = wrapped % 30 === 0;
              return (
                <g key={rawDeg}>
                  <line
                    x1={x}
                    y1={36}
                    x2={x}
                    y2={isMajor ? 26 : 30}
                    stroke={hudColor}
                    strokeWidth={isMajor ? 1.8 : 1.1}
                  />
                  {isMajor && (
                    <text
                      x={x}
                      y={20}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="11"
                      fontFamily="monospace"
                      fontWeight="700"
                    >
                      {label}
                    </text>
                  )}
                </g>
              );
            })}
            {!homeNav.isOverPad && (
              <g transform={`translate(${compassMarkerX.toFixed(1)}, 36)`}>
                <polygon
                  points="0,-9 5,-3 0,3 -5,-3"
                  fill={homeOffScale ? "rgba(250,204,21,0.35)" : "#facc15"}
                  stroke="#facc15"
                  strokeWidth="1.4"
                />
                <text
                  x="0"
                  y="-12"
                  textAnchor="middle"
                  fill="#facc15"
                  fontSize="8.5"
                  fontFamily="monospace"
                  fontWeight="700"
                >
                  LZ1
                </text>
              </g>
            )}
          </g>
          <polygon points="170,38 165,45 175,45" fill={hudColor} />
          <rect
            x="144"
            y="47"
            width="52"
            height="18"
            rx="2"
            fill="rgba(4,8,20,0.85)"
            stroke={hudColor}
            strokeWidth="1.4"
          />
          <text
            x="170"
            y="60"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="11.5"
            fontFamily="monospace"
            fontWeight="700"
          >
            {String(Math.round(headingDeg)).padStart(3, "0")}°
          </text>
        </svg>
      </div>

      {/* Central Aerospace Vector HUD SVG (Full +90° to -90° Pitch Ladder + Velocity & Altitude Tapes @ 80% opacity) */}
      <svg
        viewBox="0 0 800 500"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-80"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <clipPath id="pitch-ladder-clip">
            <rect x="210" y="72" width="380" height="328" />
          </clipPath>
          <clipPath id="speed-tape-clip">
            <rect x="34" y="96" width="98" height="270" />
          </clipPath>
          <clipPath id="alt-tape-clip">
            <rect x="668" y="96" width="98" height="270" />
          </clipPath>
        </defs>

        {/* Central Full-Range Rocket Elevation Ladder (+90° Zenith -> 0° Horizon -> -90° Nadir) */}
        <g clipPath="url(#pitch-ladder-clip)">
          <g
            transform={`translate(400, 232) rotate(${-rollDeg.toFixed(2)}) translate(0, ${(
              (elevationDeg - 90) * HUD_CONSTANTS.pitchPxPerDeg
            ).toFixed(2)})`}
          >
            {/* +90° Zenith Vertical Reference Ring */}
            <circle cx="0" cy="0" r="26" fill="none" stroke={hudDim} strokeWidth="1.3" strokeDasharray="5 4" />
            <line x1="-112" y1="0" x2="-38" y2="0" stroke={hudColor} strokeWidth="1.8" />
            <line x1="38" y1="0" x2="112" y2="0" stroke={hudColor} strokeWidth="1.8" />
            <text x="-120" y="4" textAnchor="end" fill="#93c5fd" fontSize="10" fontWeight="700">
              +90°
            </text>
            <text x="120" y="4" textAnchor="start" fill="#93c5fd" fontSize="10" fontWeight="700">
              +90°
            </text>

            {/* Positive Elevation Rungs (+80° down to +10°): solid Neon Blue bars, ticks toward 0° */}
            {[80, 70, 60, 50, 40, 30, 20, 10].map((deg) => {
              const y = (90 - deg) * HUD_CONSTANTS.pitchPxPerDeg;
              return (
                <g key={deg}>
                  <line x1="-82" y1={y} x2="-34" y2={y} stroke={hudColor} strokeWidth="1.3" />
                  <line x1="-82" y1={y} x2="-82" y2={y + 7} stroke={hudColor} strokeWidth="1.3" />
                  <line x1="34" y1={y} x2="82" y2={y} stroke={hudColor} strokeWidth="1.3" />
                  <line x1="82" y1={y} x2="82" y2={y + 7} stroke={hudColor} strokeWidth="1.3" />
                  <text x="-92" y={y + 4} textAnchor="end" fill="#e2e8f0" fontSize="10">
                    +{deg}
                  </text>
                  <text x="92" y={y + 4} textAnchor="start" fill="#e2e8f0" fontSize="10">
                    +{deg}
                  </text>
                </g>
              );
            })}

            {/* 0° Artificial Horizon Separator Line dividing Positive (+) and Negative (-) Elevations */}
            {(() => {
              const horizonY = 90 * HUD_CONSTANTS.pitchPxPerDeg;
              return (
                <g>
                  <line
                    x1="-156"
                    y1={horizonY}
                    x2="156"
                    y2={horizonY}
                    stroke="#93c5fd"
                    strokeWidth="2.0"
                  />
                  <line
                    x1="-156"
                    y1={horizonY - 5}
                    x2="-156"
                    y2={horizonY + 5}
                    stroke="#93c5fd"
                    strokeWidth="1.6"
                  />
                  <line
                    x1="156"
                    y1={horizonY - 5}
                    x2="156"
                    y2={horizonY + 5}
                    stroke="#93c5fd"
                    strokeWidth="1.6"
                  />
                  <text
                    x="-164"
                    y={horizonY + 4}
                    textAnchor="end"
                    fill="#ffffff"
                    fontSize="10.5"
                    fontWeight="800"
                  >
                    0°
                  </text>
                  <text
                    x="164"
                    y={horizonY + 4}
                    textAnchor="start"
                    fill="#ffffff"
                    fontSize="10.5"
                    fontWeight="800"
                  >
                    0°
                  </text>
                </g>
              );
            })()}

            {/* Negative Elevation Rungs (-10° down to -80°): dashed amber bars, ticks toward 0° */}
            {[-10, -20, -30, -40, -50, -60, -70, -80].map((deg) => {
              const y = (90 - deg) * HUD_CONSTANTS.pitchPxPerDeg;
              return (
                <g key={deg}>
                  <line
                    x1="-82"
                    y1={y}
                    x2="-34"
                    y2={y}
                    stroke="#fb923c"
                    strokeWidth="1.3"
                    strokeDasharray="6 4"
                  />
                  <line x1="-82" y1={y} x2="-82" y2={y - 7} stroke="#fb923c" strokeWidth="1.3" />
                  <line
                    x1="34"
                    y1={y}
                    x2="82"
                    y2={y}
                    stroke="#fb923c"
                    strokeWidth="1.3"
                    strokeDasharray="6 4"
                  />
                  <line x1="82" y1={y} x2="82" y2={y - 7} stroke="#fb923c" strokeWidth="1.3" />
                  <text x="-92" y={y + 4} textAnchor="end" fill="#fed7aa" fontSize="10">
                    {deg}
                  </text>
                  <text x="92" y={y + 4} textAnchor="start" fill="#fed7aa" fontSize="10">
                    {deg}
                  </text>
                </g>
              );
            })}

            {/* -90° Nadir Reference Ring */}
            {(() => {
              const nadirY = 180 * HUD_CONSTANTS.pitchPxPerDeg;
              return (
                <g>
                  <circle
                    cx="0"
                    cy={nadirY}
                    r="26"
                    fill="none"
                    stroke="rgba(251, 146, 60, 0.55)"
                    strokeWidth="1.3"
                    strokeDasharray="5 4"
                  />
                  <line
                    x1="-112"
                    y1={nadirY}
                    x2="-38"
                    y2={nadirY}
                    stroke="#fb923c"
                    strokeWidth="1.8"
                    strokeDasharray="6 4"
                  />
                  <line
                    x1="38"
                    y1={nadirY}
                    x2="112"
                    y2={nadirY}
                    stroke="#fb923c"
                    strokeWidth="1.8"
                    strokeDasharray="6 4"
                  />
                  <text x="-120" y={nadirY + 4} textAnchor="end" fill="#fdba74" fontSize="10" fontWeight="700">
                    -90°
                  </text>
                  <text x="120" y={nadirY + 4} textAnchor="start" fill="#fdba74" fontSize="10" fontWeight="700">
                    -90°
                  </text>
                </g>
              );
            })()}
          </g>
        </g>

        {/* Rocket Elevation & Tilt Badge just below Center Reticle */}
        <text x="400" y="261" textAnchor="middle" fill="#93c5fd" fontSize="9.5" fontFamily="monospace" fontWeight="700">
          ELV {elevationDeg.toFixed(1)}° • TILT {tiltDeg.toFixed(1)}°
        </text>

        {/* Booster Centerline Reticle */}
        <circle cx="400" cy="232" r="9" fill="none" stroke="#facc15" strokeWidth="1.8" />
        <line x1="378" y1="232" x2="391" y2="232" stroke="#facc15" strokeWidth="1.8" />
        <line x1="409" y1="232" x2="422" y2="232" stroke="#facc15" strokeWidth="1.8" />
        <line x1="400" y1="213" x2="400" y2="223" stroke="#facc15" strokeWidth="1.8" />

        {/* Left Total Velocity Tape (m/s) */}
        <g clipPath="url(#speed-tape-clip)">
          <line x1="126" y1="96" x2="126" y2="366" stroke={hudColor} strokeWidth="1.5" />
          {speedTicks.map((spd) => {
            const y = 232 - (spd - totalSpeedMps) * HUD_CONSTANTS.speedPxPerMps;
            return (
              <g key={spd}>
                <line x1="116" y1={y} x2="126" y2={y} stroke={hudColor} strokeWidth="1.5" />
                <text x="110" y={y + 4} textAnchor="end" fill="#e2e8f0" fontSize="11">
                  {spd.toFixed(0)}
                </text>
              </g>
            );
          })}
        </g>
        <text x="86" y="88" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="700">
          VEL {totalSpeedFmt.unit}
        </text>
        <rect
          x="46"
          y="220"
          width="72"
          height="24"
          rx="2"
          fill="rgba(4,8,20,0.88)"
          stroke={hudColor}
          strokeWidth="1.6"
        />
        <text x="82" y="236" textAnchor="middle" fill="#ffffff" fontSize="12.5" fontWeight="700">
          {totalSpeedFmt.value}
        </text>

        {/* Split H-VEL & V-VEL Box docked cleanly BELOW the Left Tape (zero tick overlap) */}
        <rect
          x="18"
          y="374"
          width="112"
          height="42"
          rx="4"
          fill="rgba(4,8,20,0.9)"
          stroke={THEME_COLORS.sapphireBorder}
          strokeWidth="1.2"
        />
        <text x="25" y="388" fill="#94a3b8" fontSize="8.2" fontFamily="monospace" fontWeight="700">
          H-VEL
        </text>
        <text x="124" y="389" textAnchor="end" fill={hvelColor} fontSize="10.2" fontFamily="monospace" fontWeight="800">
          {horizSpeedFmt.text}
        </text>
        <line x1="24" y1="396" x2="124" y2="396" stroke="rgba(15,82,186,0.35)" strokeWidth="1" />
        <text x="25" y="409" fill="#94a3b8" fontSize="8.2" fontFamily="monospace" fontWeight="700">
          V-VEL
        </text>
        <text x="124" y="410" textAnchor="end" fill={vsiColor} fontSize="10.2" fontFamily="monospace" fontWeight="800">
          {vertSpeedFmt.text}
        </text>

        {/* Right AGL Altitude Tape (m) */}
        <g clipPath="url(#alt-tape-clip)">
          <line x1="674" y1="96" x2="674" y2="366" stroke={hudColor} strokeWidth="1.5" />
          {altTicks.map((alt) => {
            const y = 232 - (alt - aglM) * HUD_CONSTANTS.altitudePxPerM;
            return (
              <g key={alt}>
                <line x1="674" y1={y} x2="684" y2={y} stroke={hudColor} strokeWidth="1.5" />
                <text x="690" y={y + 4} textAnchor="start" fill="#e2e8f0" fontSize="11">
                  {alt.toFixed(0)}
                </text>
              </g>
            );
          })}
        </g>
        <text x="716" y="88" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="700">
          AGL {aglFmt.unit}
        </text>
        <rect
          x="682"
          y="220"
          width="72"
          height="24"
          rx="2"
          fill="rgba(4,8,20,0.88)"
          stroke={hudColor}
          strokeWidth="1.6"
        />
        <text x="718" y="236" textAnchor="middle" fill="#ffffff" fontSize="12.5" fontWeight="700">
          {aglFmt.value}
        </text>

        {/* Vertical Speed Gauge Bar (Right of AGL Tape) + TWR / TTI cleanly below tape */}
        <g>
          <rect
            x="766"
            y="136"
            width="10"
            height="192"
            rx="3"
            fill="rgba(4,8,20,0.85)"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1"
          />
          <rect x="767" y="137" width="8" height="95" fill="rgba(31,81,255,0.22)" />
          <rect x="767" y="232" width="8" height="95" fill="rgba(239,68,68,0.22)" />
          <line x1="764" y1="232" x2="778" y2="232" stroke="#ffffff" strokeWidth="1.4" />
          <polygon
            points={`765,${vsiNeedleY.toFixed(1)} 758,${(vsiNeedleY - 4).toFixed(1)} 758,${(vsiNeedleY + 4).toFixed(1)}`}
            fill={vsiColor}
          />
          <text x="771" y="130" textAnchor="middle" fill="#93c5fd" fontSize="8" fontFamily="monospace" fontWeight="700">
            VSI
          </text>
        </g>

        <rect
          x="674"
          y="374"
          width="88"
          height="38"
          rx="4"
          fill="rgba(4,8,20,0.9)"
          stroke={THEME_COLORS.sapphireBorder}
          strokeWidth="1.2"
        />
        <text x="681" y="387" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
          TWR
        </text>
        <text x="756" y="388" textAnchor="end" fill={THEME_COLORS.neonBlueBright} fontSize="10" fontFamily="monospace" fontWeight="800">
          {kin.twr.toFixed(2)}
        </text>
        <text x="681" y="405" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
          TTI
        </text>
        <text x="756" y="406" textAnchor="end" fill={kin.timeToImpactS !== null && kin.timeToImpactS < 4 ? "#f87171" : "#facc15"} fontSize="10" fontFamily="monospace" fontWeight="800">
          {kin.timeToImpactS !== null ? `${kin.timeToImpactS.toFixed(1)}s` : "--"}
        </text>
      </svg>

      {/* Top-Left Flight Phase, Propulsion & Legs Pill Stack */}
      <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-1 text-[10.5px]">
        <div className="flex items-center gap-1.5 rounded bg-black/85 px-2 py-0.5 text-white ring-1 ring-sapphire/65">
          <span className="font-bold text-neon-bright">{telemetry?.reentry_phase ?? "TESTBENCH"}</span>
          <span className="text-sapphire">|</span>
          <span>
            CMD: {wsCommandConnected ? (latencyMs !== null ? `${latencyMs}ms` : "LIVE") : "REST"}
          </span>
        </div>
        <div className="rounded bg-black/85 px-2 py-0.5 text-[10px] font-bold text-slate-100 ring-1 ring-sapphire/65">
          LOX/RP-1 {(prop?.propellant_mass_kg ?? 4800).toFixed(0)}kg (
          {(prop?.propellant_pct ?? 100).toFixed(0)}%) • MASS{" "}
          {((prop?.total_mass_kg ?? 27000) / 1000).toFixed(1)}t
        </div>
        <div className="rounded bg-black/85 px-2 py-0.5 text-[10px] font-bold text-neon-bright ring-1 ring-sapphire/65">
          LEGS: {surf?.legs_state ?? "LOCKED"} ({legContactsCount}/4) • FINS:{" "}
          {surf?.grid_fins_state ?? "DEPLOYED"}
        </div>
      </div>

      {/* Top-Right ENU Coordinates & LZ-1 Range/Bearing (Fixed-Width Zero-Jitter Slots) */}
      {telemetry && (
        <div className="pointer-events-none absolute right-3 top-3 flex flex-col items-end gap-1 font-mono tabular-nums">
          <div className="flex items-center gap-1.5 rounded bg-black/85 px-2 py-1 text-[10px] font-bold ring-1 ring-sapphire/65">
            <span className="text-slate-400">ENU</span>
            <span className="inline-block w-[68px] text-right whitespace-nowrap text-red-400">
              X {poseXFmt.value}{poseXFmt.unit}
            </span>
            <span className="inline-block w-[64px] text-right whitespace-nowrap text-green-400">
              Y {poseYFmt.value}{poseYFmt.unit}
            </span>
            <span className="inline-block w-[82px] text-right whitespace-nowrap text-sky-400">
              AGL {aglFmt.value}{aglFmt.unit}
            </span>
          </div>
          <div className="rounded bg-black/85 px-2.5 py-0.5 font-mono text-[9.5px] font-bold text-slate-300 ring-1 ring-sapphire/50">
            CAPE CANAVERAL • {gps.latDeg.toFixed(4)}°N {Math.abs(gps.lonDeg).toFixed(4)}°W
          </div>
          <div
            className={`flex items-center gap-1.5 rounded px-2.5 py-0.5 text-[10px] font-bold ring-1 ${
              homeNav.isOverPad
                ? "bg-sapphire-deep/90 text-white ring-neon/75"
                : "bg-black/85 text-amber-300 ring-amber-400/40"
            }`}
          >
            <span>◆ LZ-1</span>
            <span>{homeNav.isOverPad ? "IN TARGET RING" : homeDistFmt.text}</span>
            {!homeNav.isOverPad && (
              <span className="text-amber-300/70">
                {String(Math.round(homeNav.bearingDeg)).padStart(3, "0")}°
              </span>
            )}
          </div>
        </div>
      )}

      {/* Center Operational & Safety Alert Banners */}
      {(ftsActive || !armed || propellantDepleted || plasmaBlackout || corridorClamped) && (
        <div className="pointer-events-none absolute left-1/2 top-20 -translate-x-1/2 space-y-1 text-center font-mono">
          {ftsActive && (
            <div className="rounded bg-red-600/90 px-3 py-1 text-xs font-bold tracking-wider text-white shadow">
              FLIGHT TERMINATION (FTS) ENGAGED — CLICK RESET TO RE-ARM
            </div>
          )}
          {!ftsActive && propellantDepleted && (
            <div className="rounded bg-red-600/90 px-3 py-1 text-xs font-bold tracking-wider text-white shadow">
              PROPELLANT DEPLETED (MECO FLAMEOUT) — CLICK RESET TO REFUEL
            </div>
          )}
          {!ftsActive && !propellantDepleted && !armed && (
            <div className="rounded bg-slate-950/90 px-3 py-1 text-xs font-bold tracking-wider text-amber-300 ring-1 ring-amber-400/60 shadow">
              MERLIN PROPULSION SAFE — PRESS &quot;ARM PROPULSION&quot; FOR FLIGHT
            </div>
          )}
          {plasmaBlackout && (
            <div className="rounded bg-orange-600/90 px-3 py-0.5 text-[11px] font-extrabold tracking-widest text-white shadow">
              PLASMA SHEATH IONIZATION — GPS/RF BLACKOUT
            </div>
          )}
          {corridorClamped && (
            <div className="rounded bg-amber-500/85 px-2.5 py-0.5 text-[11px] font-bold text-slate-950">
              RANGE CORRIDOR BOUNDARY CLAMP
            </div>
          )}
        </div>
      )}

      {/* Bottom-Docked TVC Gimbal + Telemetry Strip + Hotkey Hint (zero dead air!) */}
      <div
        className={`pointer-events-none absolute bottom-2.5 left-3 z-10 flex flex-col gap-1.5 ${
          showBellyPip ? "right-[248px]" : "right-3"
        }`}
      >
        <div className="flex items-end gap-2.5">
          {/* 2D TVC Gimbal Vector Bullseye */}
          <div className="flex shrink-0 flex-col items-center rounded-md bg-slate-950/88 px-2 py-1 ring-1 ring-sapphire/60">
            <span className="font-mono text-[8px] font-bold tracking-wider text-slate-400">
              TVC GIMBAL
            </span>
            <svg viewBox="-26 -26 52 52" className="mt-0.5 h-11 w-11">
              <circle
                cx="0"
                cy="0"
                r="22"
                fill="rgba(4,8,20,0.9)"
                stroke={THEME_COLORS.sapphireBlue}
                strokeWidth="1.5"
              />
              <line x1="-22" y1="0" x2="22" y2="0" stroke={THEME_COLORS.sapphireBorder} strokeWidth="1" />
              <line x1="0" y1="-22" x2="0" y2="22" stroke={THEME_COLORS.sapphireBorder} strokeWidth="1" />
              <circle
                cx={tvcDx}
                cy={tvcDy}
                r="4.5"
                fill={THEME_COLORS.neonBlue}
                stroke="#ffffff"
                strokeWidth="1.2"
              />
            </svg>
          </div>

          {/* SpaceX Bottom-Docked Reentry, Velocity & Propulsion Telemetry Bar */}
          <div className="grid flex-1 grid-cols-7 divide-x divide-sapphire/35 rounded-md bg-slate-950/90 px-1.5 py-2 font-mono tabular-nums ring-1 ring-sapphire/65">
            <div className="flex flex-col items-center px-1">
              <span className="text-[8.5px] font-bold tracking-wider text-slate-400">
                H-VEL ({horizSpeedFmt.unit})
              </span>
              <span className="mt-0.5 text-[13px] font-extrabold" style={{ color: hvelColor }}>
                {horizSpeedFmt.value}
              </span>
            </div>
            <div className="flex flex-col items-center px-1">
              <span className="text-[8.5px] font-bold tracking-wider text-slate-400">
                V-VEL ({vertSpeedFmt.unit})
              </span>
              <span className="mt-0.5 text-[13px] font-extrabold" style={{ color: vsiColor }}>
                {vertSpeedFmt.value}
              </span>
            </div>
            <div className="flex flex-col items-center px-1">
              <span className="text-[8.5px] font-bold tracking-wider text-slate-400">MACH</span>
              <span className="mt-0.5 text-[13px] font-bold text-white">
                {(aero?.mach ?? 0).toFixed(2)}
              </span>
            </div>
            <div className="flex flex-col items-center px-1">
              <span className="text-[8.5px] font-bold tracking-wider text-slate-400">DYN-Q</span>
              <span className="mt-0.5 text-[13px] font-bold text-white">
                {(aero?.dynamic_pressure_kpa ?? 0).toFixed(1)}kPa
              </span>
            </div>
            <div className="flex flex-col items-center px-1">
              <span className="text-[8.5px] font-bold tracking-wider text-slate-400">THRUST</span>
              <span
                className="mt-0.5 whitespace-nowrap text-[12px] font-extrabold"
                style={{ color: THEME_COLORS.neonBlueBright }}
              >
                {Math.round((prop?.throttle ?? 0) * 100)}% • {(prop?.thrust_kn ?? 0).toFixed(0)}kN
              </span>
            </div>
            <div className="flex flex-col items-center px-1">
              <span className="text-[8.5px] font-bold tracking-wider text-slate-400">TWR</span>
              <span className="mt-0.5 text-[13px] font-bold text-white">
                {kin.twr.toFixed(2)}
              </span>
            </div>
            <div className="flex flex-col items-center px-1">
              <span className="text-[8.5px] font-bold tracking-wider text-slate-400">G-LOAD</span>
              <span className="mt-0.5 text-[13px] font-bold text-white">
                {(aero?.g_load_axial ?? 1.0).toFixed(2)}g
              </span>
            </div>
          </div>
        </div>

        {/* Compact Bottom Controls Hint */}
        <div className="w-fit rounded bg-slate-950/85 px-2.5 py-0.5 font-mono text-[9.5px] text-slate-200 ring-1 ring-sapphire/50">
          [SPACE] Burn 70% • [SHIFT/CTRL] Throttle ±5% • [Z/X] 100%/CUT • [WASD] TVC/RCS • [L] Legs • [G] Fins • [ESC] FTS
        </div>
      </div>

      {/* Bottom-Right Downward Belly LZ-1 Camera PiP */}
      <div className="absolute bottom-3 right-3 flex flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={onTogglePip}
          className="rounded border border-sapphire/65 bg-black/85 px-2 py-0.5 font-mono text-[10px] font-bold text-neon-bright hover:border-neon hover:bg-sapphire/25 hover:text-white"
        >
          {showBellyPip ? "Hide Belly Cam" : "Show Belly Cam"} ({detectedIds.size}/
          {expectedMarkerIds.length})
        </button>

        {showBellyPip && (
          <div className="flex h-40 w-56 flex-col overflow-hidden rounded-lg border border-sapphire/65 bg-black shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-2 py-0.5 font-mono text-[9px] font-bold text-neon-bright">
              <span>BELLY LZ-1 VISION</span>
              <div className="flex gap-0.5">
                {expectedMarkerIds.map((id) => (
                  <span
                    key={id}
                    className={`rounded px-1 text-[8px] ${
                      detectedIds.has(id)
                        ? "bg-neon text-white"
                        : "bg-black text-slate-600"
                    }`}
                  >
                    {id}
                  </span>
                ))}
              </div>
            </div>
            <div className="min-h-0 flex-1">
              <PadVisionCameraView
                frame={cameras?.belly ?? null}
                fiducials={cameras?.fiducials ?? []}
                expectedMarkerIds={expectedMarkerIds}
                compact
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
