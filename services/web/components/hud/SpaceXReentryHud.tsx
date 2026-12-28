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
import type { CameraBundle, TelemetryFrame } from "@/lib/contracts";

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
  const homeMarkerX = 400 + homeClampedRelDeg * HUD_CONSTANTS.compassPxPerDeg;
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
  const vsiColor =
    vz < -8.0 ? "#f87171" : vz < -2.2 ? "#facc15" : vz > 0.5 ? "#60a5fa" : "#e2e8f0";
  const hvelColor = horizSpeedMps > 6.0 ? "#facc15" : "#60a5fa";
  const vsiBarClamped = Math.max(-1, Math.min(1, vz / 25));
  const vsiNeedleY = 245 - vsiBarClamped * 96;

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
          src={`data:image/jpeg;base64,${cameras.interstage.jpeg_b64}`}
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

      {/* Aerospace Vector HUD SVG */}
      <svg
        viewBox="0 0 800 500"
        className="pointer-events-none absolute inset-0 h-full w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <clipPath id="pitch-ladder-clip">
            <rect x="210" y="92" width="380" height="300" />
          </clipPath>
          <clipPath id="compass-clip">
            <rect x="230" y="14" width="340" height="46" />
          </clipPath>
          <clipPath id="speed-tape-clip">
            <rect x="40" y="110" width="94" height="270" />
          </clipPath>
          <clipPath id="alt-tape-clip">
            <rect x="666" y="110" width="96" height="270" />
          </clipPath>
        </defs>

        {/* Top Heading Compass Tape */}
        <g clipPath="url(#compass-clip)">
          <line x1="230" y1="48" x2="570" y2="48" stroke={hudColor} strokeWidth="1.5" />
          {compassTicks.map((rawDeg) => {
            const wrapped = ((rawDeg % FULL_CIRCLE_DEG) + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
            const x = 400 + (rawDeg - headingDeg) * HUD_CONSTANTS.compassPxPerDeg;
            const label = CARDINAL_LABELS[wrapped] ?? String(wrapped).padStart(3, "0");
            const isMajor = wrapped % 30 === 0;
            return (
              <g key={rawDeg}>
                <line
                  x1={x}
                  y1={48}
                  x2={x}
                  y2={isMajor ? 38 : 42}
                  stroke={hudColor}
                  strokeWidth={isMajor ? 1.8 : 1.1}
                />
                {isMajor && (
                  <text
                    x={x}
                    y={32}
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
            <g transform={`translate(${homeMarkerX.toFixed(1)}, 48)`}>
              <polygon
                points="0,-9 5,-3 0,3 -5,-3"
                fill={homeOffScale ? "rgba(250,204,21,0.35)" : "#facc15"}
                stroke="#facc15"
                strokeWidth="1.4"
              />
              <text
                x="0"
                y="-13"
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

        <polygon points="400,50 395,58 405,58" fill={hudColor} />
        <rect
          x="374"
          y="60"
          width="52"
          height="19"
          rx="2"
          fill="rgba(4,8,20,0.8)"
          stroke={hudColor}
          strokeWidth="1.4"
        />
        <text
          x="400"
          y="73"
          textAnchor="middle"
          fill="#ffffff"
          fontSize="11.5"
          fontFamily="monospace"
          fontWeight="700"
        >
          {String(Math.round(headingDeg)).padStart(3, "0")}°
        </text>

        {/* Central Vertical Rocket Elevation Ladder (+90° Zenith when upright on LZ-1) */}
        <g clipPath="url(#pitch-ladder-clip)">
          <g
            transform={`translate(400, 245) rotate(${-rollDeg.toFixed(2)}) translate(0, ${(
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

            {[80, 70, 60, 50, 40, 30].map((deg) => {
              const y = (90 - deg) * HUD_CONSTANTS.pitchPxPerDeg;
              return (
                <g key={deg}>
                  <line x1="-82" y1={y} x2="-34" y2={y} stroke={hudColor} strokeWidth="1.3" />
                  <line x1="-82" y1={y} x2="-82" y2={y - 7} stroke={hudColor} strokeWidth="1.3" />
                  <line x1="34" y1={y} x2="82" y2={y} stroke={hudColor} strokeWidth="1.3" />
                  <line x1="82" y1={y} x2="82" y2={y - 7} stroke={hudColor} strokeWidth="1.3" />
                  <text x="-92" y={y + 4} textAnchor="end" fill="#e2e8f0" fontSize="10">
                    +{deg}
                  </text>
                  <text x="92" y={y + 4} textAnchor="start" fill="#e2e8f0" fontSize="10">
                    +{deg}
                  </text>
                </g>
              );
            })}
          </g>
        </g>

        {/* Rocket Elevation & Tilt Badge just below Center Reticle */}
        <text x="400" y="274" textAnchor="middle" fill="#93c5fd" fontSize="9.5" fontFamily="monospace" fontWeight="700">
          ELV {elevationDeg.toFixed(1)}° • TILT {tiltDeg.toFixed(1)}°
        </text>

        {/* Booster Centerline Reticle */}
        <circle cx="400" cy="245" r="9" fill="none" stroke="#facc15" strokeWidth="1.8" />
        <line x1="378" y1="245" x2="391" y2="245" stroke="#facc15" strokeWidth="1.8" />
        <line x1="409" y1="245" x2="422" y2="245" stroke="#facc15" strokeWidth="1.8" />
        <line x1="400" y1="226" x2="400" y2="236" stroke="#facc15" strokeWidth="1.8" />

        {/* Left Total Velocity Tape (m/s) */}
        <g clipPath="url(#speed-tape-clip)">
          <line x1="126" y1="110" x2="126" y2="380" stroke={hudColor} strokeWidth="1.5" />
          {speedTicks.map((spd) => {
            const y = 245 - (spd - totalSpeedMps) * HUD_CONSTANTS.speedPxPerMps;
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
        <text x="86" y="102" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="700">
          VEL m/s
        </text>
        <rect
          x="48"
          y="233"
          width="70"
          height="24"
          rx="2"
          fill="rgba(4,8,20,0.85)"
          stroke={hudColor}
          strokeWidth="1.6"
        />
        <text x="83" y="249" textAnchor="middle" fill="#ffffff" fontSize="12.5" fontWeight="700">
          {totalSpeedMps.toFixed(1)}
        </text>

        {/* KSP-Style Split Horizontal (H-VEL) & Vertical (V-VEL) Speed Readouts below Left Tape */}
        <rect
          x="18"
          y="266"
          width="102"
          height="46"
          rx="4"
          fill="rgba(4,8,20,0.9)"
          stroke={THEME_COLORS.sapphireBorder}
          strokeWidth="1.2"
        />
        <text x="25" y="280" fill="#94a3b8" fontSize="8.5" fontFamily="monospace" fontWeight="700">
          H-VEL
        </text>
        <text x="114" y="281" textAnchor="end" fill={hvelColor} fontSize="11" fontFamily="monospace" fontWeight="800">
          {horizSpeedMps.toFixed(1)} m/s
        </text>
        <line x1="24" y1="289" x2="114" y2="289" stroke="rgba(15,82,186,0.35)" strokeWidth="1" />
        <text x="25" y="303" fill="#94a3b8" fontSize="8.5" fontFamily="monospace" fontWeight="700">
          V-VEL
        </text>
        <text x="114" y="304" textAnchor="end" fill={vsiColor} fontSize="11" fontFamily="monospace" fontWeight="800">
          {vz >= 0 ? "+" : ""}
          {vz.toFixed(1)} m/s
        </text>

        {/* Right AGL Altitude Tape (m) */}
        <g clipPath="url(#alt-tape-clip)">
          <line x1="674" y1="110" x2="674" y2="380" stroke={hudColor} strokeWidth="1.5" />
          {altTicks.map((alt) => {
            const y = 245 - (alt - aglM) * HUD_CONSTANTS.altitudePxPerM;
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
        <text x="716" y="102" textAnchor="middle" fill="#ffffff" fontSize="10" fontWeight="700">
          AGL m
        </text>
        <rect
          x="682"
          y="233"
          width="72"
          height="24"
          rx="2"
          fill="rgba(4,8,20,0.85)"
          stroke={hudColor}
          strokeWidth="1.6"
        />
        <text x="718" y="249" textAnchor="middle" fill="#ffffff" fontSize="12.5" fontWeight="700">
          {aglM.toFixed(1)}
        </text>

        {/* KSP-Style Vertical Speed Gauge Bar (Right of AGL Tape) + TWR / TTI */}
        <g>
          <rect
            x="764"
            y="149"
            width="10"
            height="192"
            rx="3"
            fill="rgba(4,8,20,0.85)"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1"
          />
          <rect x="765" y="150" width="8" height="95" fill="rgba(31,81,255,0.22)" />
          <rect x="765" y="245" width="8" height="95" fill="rgba(239,68,68,0.22)" />
          <line x1="762" y1="245" x2="776" y2="245" stroke="#ffffff" strokeWidth="1.4" />
          <polygon
            points={`763,${vsiNeedleY.toFixed(1)} 756,${(vsiNeedleY - 4).toFixed(1)} 756,${(vsiNeedleY + 4).toFixed(1)}`}
            fill={vsiColor}
          />
          <text x="769" y="143" textAnchor="middle" fill="#93c5fd" fontSize="8" fontFamily="monospace" fontWeight="700">
            VSI
          </text>
        </g>

        <rect
          x="676"
          y="266"
          width="80"
          height="38"
          rx="4"
          fill="rgba(4,8,20,0.9)"
          stroke={THEME_COLORS.sapphireBorder}
          strokeWidth="1.2"
        />
        <text x="682" y="279" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
          TWR
        </text>
        <text x="750" y="280" textAnchor="end" fill={THEME_COLORS.neonBlueBright} fontSize="10" fontFamily="monospace" fontWeight="800">
          {kin.twr.toFixed(2)}
        </text>
        <text x="682" y="297" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
          TTI
        </text>
        <text x="750" y="298" textAnchor="end" fill={kin.timeToImpactS !== null && kin.timeToImpactS < 4 ? "#f87171" : "#facc15"} fontSize="10" fontFamily="monospace" fontWeight="800">
          {kin.timeToImpactS !== null ? `${kin.timeToImpactS.toFixed(1)}s` : "--"}
        </text>

        {/* 2D TVC Gimbal Vector Bullseye (Bottom-Left above hint) */}
        <g transform="translate(70, 424)">
          <circle
            cx="0"
            cy="0"
            r="22"
            fill="rgba(4,8,20,0.85)"
            stroke={THEME_COLORS.sapphireBlue}
            strokeWidth="1.5"
          />
          <line x1="-22" y1="0" x2="22" y2="0" stroke={THEME_COLORS.sapphireBorder} strokeWidth="1" />
          <line x1="0" y1="-22" x2="0" y2="22" stroke={THEME_COLORS.sapphireBorder} strokeWidth="1" />
          <circle cx={tvcDx} cy={tvcDy} r="4.5" fill={THEME_COLORS.neonBlue} stroke="#ffffff" strokeWidth="1.2" />
          <text x="0" y="-27" textAnchor="middle" fill="#94a3b8" fontSize="8.5" fontWeight="700">
            TVC GIMBAL
          </text>
        </g>

        {/* SpaceX Bottom-Center Reentry, Velocity & Propulsion Telemetry Bar */}
        <rect
          x="130"
          y="410"
          width="498"
          height="40"
          rx="5"
          fill="rgba(4,8,20,0.92)"
          stroke={THEME_COLORS.sapphireBorder}
          strokeWidth="1.3"
        />
        <text x="168" y="425" textAnchor="middle" fill="#94a3b8" fontSize="7.8" fontWeight="700">
          H-VEL
        </text>
        <text x="168" y="441" textAnchor="middle" fill={hvelColor} fontSize="11" fontWeight="800">
          {horizSpeedMps.toFixed(1)}
        </text>

        <text x="234" y="425" textAnchor="middle" fill="#94a3b8" fontSize="7.8" fontWeight="700">
          V-VEL
        </text>
        <text x="234" y="441" textAnchor="middle" fill={vsiColor} fontSize="11" fontWeight="800">
          {vz >= 0 ? "+" : ""}
          {vz.toFixed(1)}
        </text>

        <text x="298" y="425" textAnchor="middle" fill="#94a3b8" fontSize="7.8" fontWeight="700">
          MACH
        </text>
        <text x="298" y="441" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700">
          {(aero?.mach ?? 0).toFixed(2)}
        </text>

        <text x="364" y="425" textAnchor="middle" fill="#94a3b8" fontSize="7.8" fontWeight="700">
          DYN-Q
        </text>
        <text x="364" y="441" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700">
          {(aero?.dynamic_pressure_kpa ?? 0).toFixed(1)}kPa
        </text>

        <text x="444" y="425" textAnchor="middle" fill="#94a3b8" fontSize="7.8" fontWeight="700">
          THRUST
        </text>
        <text x="444" y="441" textAnchor="middle" fill={THEME_COLORS.neonBlueBright} fontSize="11" fontWeight="800">
          {Math.round((prop?.throttle ?? 0) * 100)}% • {(prop?.thrust_kn ?? 0).toFixed(0)}kN
        </text>

        <text x="528" y="425" textAnchor="middle" fill="#94a3b8" fontSize="7.8" fontWeight="700">
          TWR
        </text>
        <text x="528" y="441" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700">
          {kin.twr.toFixed(2)}
        </text>

        <text x="590" y="425" textAnchor="middle" fill="#94a3b8" fontSize="7.8" fontWeight="700">
          G-LOAD
        </text>
        <text x="590" y="441" textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="700">
          {(aero?.g_load_axial ?? 1.0).toFixed(2)}g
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
          LEGS: {surf?.legs_state ?? "LOCKED"} ({legContactsCount}/4 CONTACT)
        </div>
      </div>

      {/* Top-Right ENU Coordinates & LZ-1 Range/Bearing */}
      {telemetry && (
        <div className="pointer-events-none absolute right-3 top-3 flex flex-col items-end gap-1">
          <div className="flex items-center gap-2 rounded bg-black/85 px-2.5 py-1 text-[10.5px] font-bold ring-1 ring-sapphire/65">
            <span className="text-slate-400">ENU</span>
            <span className="text-red-400">X {telemetry.pose.x.toFixed(1)}</span>
            <span className="text-green-400">Y {telemetry.pose.y.toFixed(1)}</span>
            <span className="text-sky-400">AGL {telemetry.pose.agl_m.toFixed(1)}m</span>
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
            <span>{homeNav.isOverPad ? "IN TARGET RING" : `${homeNav.distanceM.toFixed(1)}m`}</span>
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

      {/* Bottom-Left Controls Hint */}
      <div className="pointer-events-none absolute bottom-3 left-3 rounded bg-slate-950/85 px-2.5 py-1 font-mono text-[9.5px] text-slate-200 ring-1 ring-sapphire/55">
        [SPACE] Burn 70% • [SHIFT/CTRL] Throttle ±5% • [Z/X] 100%/CUT • [WASD] TVC/RCS • [L] Legs • [ESC] FTS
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
