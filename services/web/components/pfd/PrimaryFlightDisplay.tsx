"use client";

import type { MutableRefObject } from "react";

import { NavBall3D } from "@/components/pfd/NavBall3D";
import {
  computeBoosterKinematics,
  computeHomeNavigation,
  computeRocketElevationDeg,
  computeRocketTiltDeg,
  normalizeHeadingDeg,
} from "@/lib/avionics";
import { THEME_COLORS } from "@/lib/constants";
import type { SasMode, TelemetryFrame } from "@/lib/contracts";
import { formatDistanceParts, formatSpeedParts } from "@/lib/units";

interface PrimaryFlightDisplayProps {
  telemetry: TelemetryFrame | null;
  /** Optional full-rate telemetry ref bypassing React HUD throttling for 60 FPS NavBall3D. */
  liveTelemetryRef?: MutableRefObject<TelemetryFrame | null>;
  targetFps?: 30 | 60;
  padCenter?: [number, number, number];
  padToleranceM?: number;
  /** Optional commanded throttle percentage `[0, 100]` shown as setpoint notch on the left arc. */
  throttleSetpointPct?: number;
  /** Optional click handler to set throttle directly from the curved throttle gauge. */
  onSelectThrottlePct?: (pct: number) => void;
  /** Optional click handler to toggle flight-control attitude override directly from the OVR pill. */
  onToggleOverride?: () => void;
  /** Optional click handler to command a KSP-style SAS attitude hold vector mode. */
  onSelectSasMode?: (mode: SasMode) => void;
}

interface SasButtonSpec {
  mode: SasMode;
  label: string;
  title: string;
  color: string;
}

const KSP_SAS_BUTTONS: ReadonlyArray<SasButtonSpec> = [
  { mode: "STABILITY", label: "STAB", title: "Stability Assist (Manual WASD)", color: "#60a5fa" },
  { mode: "PROGRADE", label: "PRO", title: "Hold Prograde (Nose along velocity)", color: "#4ade80" },
  { mode: "RETROGRADE", label: "RET", title: "Hold Retrograde (Tail/Engine into airflow)", color: "#facc15" },
  { mode: "TARGET_PAD", label: "LZ-1", title: "Point toward LZ-1 Landing Pad", color: "#93c5fd" },
  { mode: "NORMAL", label: "NRM", title: "Hold Orbital Normal (r × v)", color: "#e879f9" },
  { mode: "ANTINORMAL", label: "ANRM", title: "Hold Anti-Normal (-(r × v))", color: "#e879f9" },
  { mode: "RADIAL_OUT", label: "RAD+", title: "Hold Radial Out (Zenith / Up)", color: "#22d3ee" },
  { mode: "RADIAL_IN", label: "RAD-", title: "Hold Radial In (Nadir / Down)", color: "#22d3ee" },
];

function SasModeIcon({ mode, color }: { mode: SasMode; color: string }) {
  return (
    <svg viewBox="-12 -12 24 24" className="h-3.5 w-3.5 shrink-0">
      {mode === "STABILITY" && (
        <>
          <circle cx="0" cy="0" r="7.5" fill="none" stroke={color} strokeWidth="1.9" />
          <line x1="-10" y1="0" x2="-4" y2="0" stroke={color} strokeWidth="1.9" />
          <line x1="4" y1="0" x2="10" y2="0" stroke={color} strokeWidth="1.9" />
          <circle cx="0" cy="0" r="2" fill={color} />
        </>
      )}
      {mode === "PROGRADE" && (
        <>
          <circle cx="0" cy="0" r="6" fill="none" stroke={color} strokeWidth="2" />
          <circle cx="0" cy="0" r="1.6" fill={color} />
          <line x1="-10" y1="0" x2="-6" y2="0" stroke={color} strokeWidth="2" />
          <line x1="6" y1="0" x2="10" y2="0" stroke={color} strokeWidth="2" />
          <line x1="0" y1="-10" x2="0" y2="-6" stroke={color} strokeWidth="2" />
        </>
      )}
      {mode === "RETROGRADE" && (
        <>
          <circle cx="0" cy="0" r="6" fill="none" stroke={color} strokeWidth="2" />
          <line x1="-3.5" y1="-3.5" x2="3.5" y2="3.5" stroke={color} strokeWidth="1.8" />
          <line x1="3.5" y1="-3.5" x2="-3.5" y2="3.5" stroke={color} strokeWidth="1.8" />
          <line x1="-9.5" y1="4.5" x2="-5.5" y2="3" stroke={color} strokeWidth="1.8" />
          <line x1="9.5" y1="4.5" x2="5.5" y2="3" stroke={color} strokeWidth="1.8" />
          <line x1="0" y1="-10" x2="0" y2="-6" stroke={color} strokeWidth="1.8" />
        </>
      )}
      {mode === "TARGET_PAD" && (
        <>
          <polygon points="0,-8 8,0 0,8 -8,0" fill="none" stroke={color} strokeWidth="2" />
          <circle cx="0" cy="0" r="2" fill={color} />
        </>
      )}
      {mode === "NORMAL" && (
        <>
          <polygon points="0,-8 7.5,6 -7.5,6" fill="none" stroke={color} strokeWidth="2" />
          <circle cx="0" cy="1.8" r="1.7" fill={color} />
        </>
      )}
      {mode === "ANTINORMAL" && (
        <>
          <polygon points="0,8 7.5,-6 -7.5,-6" fill="none" stroke={color} strokeWidth="2" />
          <line x1="0" y1="8" x2="0" y2="11" stroke={color} strokeWidth="1.8" />
          <line x1="-7.5" y1="-6" x2="-10.5" y2="-8.5" stroke={color} strokeWidth="1.8" />
          <line x1="7.5" y1="-6" x2="10.5" y2="-8.5" stroke={color} strokeWidth="1.8" />
        </>
      )}
      {mode === "RADIAL_OUT" && (
        <>
          <circle cx="0" cy="0" r="5.5" fill="none" stroke={color} strokeWidth="2" />
          <line x1="-9" y1="-9" x2="-4" y2="-4" stroke={color} strokeWidth="1.8" />
          <line x1="9" y1="-9" x2="4" y2="-4" stroke={color} strokeWidth="1.8" />
          <line x1="-9" y1="9" x2="-4" y2="4" stroke={color} strokeWidth="1.8" />
          <line x1="9" y1="9" x2="4" y2="4" stroke={color} strokeWidth="1.8" />
        </>
      )}
      {mode === "RADIAL_IN" && (
        <>
          <circle cx="0" cy="0" r="6.5" fill="none" stroke={color} strokeWidth="2" />
          <line x1="-4" y1="-4" x2="0" y2="0" stroke={color} strokeWidth="1.8" />
          <line x1="4" y1="-4" x2="0" y2="0" stroke={color} strokeWidth="1.8" />
          <line x1="-4" y1="4" x2="0" y2="0" stroke={color} strokeWidth="1.8" />
          <line x1="4" y1="4" x2="0" y2="0" stroke={color} strokeWidth="1.8" />
        </>
      )}
    </svg>
  );
}

const VB_W = 396;
const VB_H = 342;
const CX = 198;
const CY = 172;
const NAVBALL_DIAMETER = 268;
const NAVBALL_R = NAVBALL_DIAMETER / 2; // 134
const TICK_R_IN = 138;
const TICK_R_OUT = 144;
const ARC_R_IN = 147;
const ARC_R_OUT = 160;
const THROTTLE_SEGMENTS = 20;

/** Convert polar angle (degrees, 0° = 3 o'clock, counter-clockwise) into SVG (x, y). */
function polarToSvg(cx: number, cy: number, radius: number, angleDeg: number): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  return [cx + radius * Math.cos(rad), cy - radius * Math.sin(rad)];
}

/** Build a curved annular sector SVG path between `a0Deg` and `a1Deg` (`a0Deg < a1Deg`). */
function annularSectorPath(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  a0Deg: number,
  a1Deg: number
): string {
  const [x0o, y0o] = polarToSvg(cx, cy, rOuter, a0Deg);
  const [x1o, y1o] = polarToSvg(cx, cy, rOuter, a1Deg);
  const [x1i, y1i] = polarToSvg(cx, cy, rInner, a1Deg);
  const [x0i, y0i] = polarToSvg(cx, cy, rInner, a0Deg);
  const largeArc = Math.abs(a1Deg - a0Deg) > 180 ? 1 : 0;
  return (
    `M ${x0o.toFixed(1)} ${y0o.toFixed(1)} ` +
    `A ${rOuter} ${rOuter} 0 ${largeArc} 0 ${x1o.toFixed(1)} ${y1o.toFixed(1)} ` +
    `L ${x1i.toFixed(1)} ${y1i.toFixed(1)} ` +
    `A ${rInner} ${rInner} 0 ${largeArc} 1 ${x0i.toFixed(1)} ${y0i.toFixed(1)} Z`
  );
}

/**
 * Sleek, glare-free Kerbal-inspired Rocket NavBall Primary Flight Display.
 * Integrates a crisp matte 3D sphere (`+90°` zenith when vertical on LZ-1) inside a
 * clean continuous outer housing with zero floating/overlapping labels:
 * - Top integrated crown: Surface Speed + Heading (`090°`)
 * - Left curved graduated arc: Clickable Merlin Throttle (`0–100%`) with ticks & setpoint needle
 * - Right upper graduated arc: Vertical Speed (`VSI`) bar with zero-mark & live fill
 * - Right lower arc: LOX/RP-1 Propellant segments + status indicator pills (`RCS`, `SAS`, `LZ-1`)
 * - Bottom integrated crown: Live Rocket Elevation (`+90.0°`)
 * - Clean bottom digital telemetry strip: `THR`, `H-VEL`, `V-VEL`, `AGL`, `TWR`
 */
export function PrimaryFlightDisplay({
  telemetry,
  liveTelemetryRef,
  targetFps = 60,
  padCenter = [0, 0, 0],
  padToleranceM = 4.5,
  throttleSetpointPct,
  onSelectThrottlePct,
  onToggleOverride,
  onSelectSasMode,
}: PrimaryFlightDisplayProps) {
  const pose = telemetry?.pose;
  const qw = pose?.qw ?? 1;
  const qx = pose?.qx ?? 0;
  const qy = pose?.qy ?? 0;
  const qz = pose?.qz ?? 0;

  const elevationDeg = computeRocketElevationDeg(qw, qx, qy, qz);
  const tiltDeg = computeRocketTiltDeg(qw, qx, qy, qz);
  const yawRad = pose?.yaw ?? 0;
  const headingDeg = normalizeHeadingDeg(yawRad);

  const homeNav = computeHomeNavigation(
    pose?.x ?? 0,
    pose?.y ?? 0,
    yawRad,
    padCenter[0],
    padCenter[1],
    padToleranceM
  );

  const vx = telemetry?.velocity.vx ?? 0;
  const vy = telemetry?.velocity.vy ?? 0;
  const vz = telemetry?.velocity.vz ?? 0;
  const agl = pose?.agl_m ?? 0;
  const thrustKn = telemetry?.propulsion.thrust_kn ?? 0;
  const kin = computeBoosterKinematics(
    vx,
    vy,
    vz,
    agl,
    thrustKn,
    telemetry?.propulsion.total_mass_kg ?? 34200
  );

  const actualThrottlePct = Math.round((telemetry?.propulsion.throttle ?? 0) * 100);
  const surfaceSpeedFmt = formatSpeedParts(kin.totalSpeedMps);
  const hVelFmt = formatSpeedParts(kin.horizontalSpeedMps);
  const vVelFmt = formatSpeedParts(vz, true);
  const aglFmt = formatDistanceParts(Math.max(0, agl));
  const homeDistFmt = formatDistanceParts(homeNav.distanceM);
  const setpointPct =
    throttleSetpointPct ?? Math.round((telemetry?.command_applied.throttle_cmd ?? 0) * 100);
  const propPct = telemetry?.propulsion.propellant_pct ?? 100;
  const armed = telemetry?.safety.propulsion_armed ?? false;
  const fts = telemetry?.safety.fts_active ?? false;
  const overrideActive = telemetry?.safety.attitude_override ?? false;
  const activeSasMode: SasMode = telemetry?.safety.sas_mode ?? "STABILITY";
  const rcsActive = armed && !fts;
  const sasActive = armed && !fts && (!overrideActive || activeSasMode !== "STABILITY");

  // Left Throttle Arc: clean sweep from 220° (0% bottom-left) up to 122° (100% top-left)
  const thrBotDeg = 220;
  const thrTopDeg = 122;
  const thrSweep = thrBotDeg - thrTopDeg; // 98°
  const thrSegStep = thrSweep / THROTTLE_SEGMENTS;
  const thrLabels = [0, 20, 50, 70, 100];

  // Setpoint indicator on throttle arc
  const spDeg = thrBotDeg - (Math.max(0, Math.min(100, setpointPct)) / 100) * thrSweep;
  const [spX1, spY1] = polarToSvg(CX, CY, ARC_R_IN - 4, spDeg);
  const [spX2, spY2] = polarToSvg(CX, CY, ARC_R_OUT + 4, spDeg);

  // Right Upper VSI Arc: -4° (bottom, -25 m/s) to +58° (top, +25 m/s), zero at +27°
  const vsiMinDeg = -4;
  const vsiMaxDeg = 58;
  const vsiZeroDeg = (vsiMinDeg + vsiMaxDeg) / 2; // 27°
  const vsiHalfSpan = (vsiMaxDeg - vsiMinDeg) / 2; // 31°
  const vsiClamped = Math.max(-1, Math.min(1, vz / 25));
  const vsiValDeg = vsiZeroDeg + vsiClamped * vsiHalfSpan;
  const [vsiZ1x, vsiZ1y] = polarToSvg(CX, CY, TICK_R_IN - 1, vsiZeroDeg);
  const [vsiZ2x, vsiZ2y] = polarToSvg(CX, CY, ARC_R_OUT + 4, vsiZeroDeg);

  // Right Lower Propellant Arc: -58° (0%) to -14° (100%)
  const propMinDeg = -58;
  const propMaxDeg = -14;
  const propSegments = 10;
  const propStep = (propMaxDeg - propMinDeg) / propSegments;

  // Responsive exact NavBall sphere placement inside SVG
  const navW = (NAVBALL_DIAMETER / VB_W) * 100;
  const navH = (NAVBALL_DIAMETER / VB_H) * 100;
  const navTop = (CY / VB_H) * 100;

  return (
    <section className="flex shrink-0 flex-col rounded-xl border border-sapphire/50 bg-black p-1.5">
      {/* Compact Header (Zero Right-Edge Clipping) */}
      <div className="mb-0.5 flex items-center justify-between gap-2 px-1 text-[9px]">
        <span className="truncate font-bold uppercase tracking-wider text-neon-bright">
          NavBall PFD
        </span>
        <span className="shrink-0 whitespace-nowrap font-mono text-slate-300/90">
          HDG {String(Math.round(headingDeg) % 360).padStart(3, "0")}° • TILT {tiltDeg.toFixed(1)}°
        </span>
      </div>

      {/* Main Clean Integrated NavBall Housing (Exact VB_W/VB_H ratio so sphere stays 1:1) */}
      <div
        className="relative mx-auto w-full max-w-[356px] select-none"
        style={{ aspectRatio: `${VB_W} / ${VB_H}` }}
      >
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="absolute inset-0 h-full w-full">
          {/* Outer Sleek Structural Housing Ring */}
          <circle
            cx={CX}
            cy={CY}
            r={ARC_R_OUT + 5}
            fill="#040814"
            stroke={THEME_COLORS.sapphireBlue}
            strokeWidth="1.6"
          />
          <circle
            cx={CX}
            cy={CY}
            r={NAVBALL_R + 2}
            fill="#000000"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.4"
          />

          {/* TOP INTEGRATED SURFACE SPEED & HEADING CROWN (Zero Overlap) */}
          <path
            d={`M ${CX - 62},26 L ${CX - 50},3 L ${CX + 50},3 L ${CX + 62},26 L ${CX + 48},37 L ${CX - 48},37 Z`}
            fill="#060c1c"
            stroke={THEME_COLORS.neonBlue}
            strokeWidth="1.5"
          />
          <text
            x={CX}
            y="14.5"
            textAnchor="middle"
            fill="#93c5fd"
            fontSize="8.2"
            fontFamily="monospace"
            fontWeight="700"
            letterSpacing="1.0"
          >
            SURFACE • {String(Math.round(headingDeg) % 360).padStart(3, "0")}°
          </text>
          <text
            x={CX}
            y="30.5"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="14.5"
            fontFamily="monospace"
            fontWeight="800"
          >
            {surfaceSpeedFmt.text}
          </text>

          {/* BOTTOM INTEGRATED ELEVATION CROWN (+90.0° Zenith when vertical) */}
          <path
            d={`M ${CX - 50},307 L ${CX + 50},307 L ${CX + 60},320 L ${CX + 48},339 L ${CX - 48},339 L ${CX - 60},320 Z`}
            fill="#060c1c"
            stroke={THEME_COLORS.sapphireBlue}
            strokeWidth="1.5"
          />
          <text
            x={CX}
            y="319"
            textAnchor="middle"
            fill="#94a3b8"
            fontSize="7.5"
            fontFamily="monospace"
            fontWeight="700"
          >
            ELEVATION
          </text>
          <text
            x={CX}
            y="333.5"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="13.5"
            fontFamily="monospace"
            fontWeight="800"
          >
            {elevationDeg >= 0 ? "+" : ""}
            {elevationDeg.toFixed(1)}°
          </text>

          {/* LEFT CURVED MERLIN THROTTLE GAUGE (0% -> 100%, Clickable, Clean Ticks) */}
          <path
            d={annularSectorPath(CX, CY, ARC_R_IN, ARC_R_OUT, thrTopDeg, thrBotDeg)}
            fill="#091224"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.2"
          />
          {Array.from({ length: THROTTLE_SEGMENTS }).map((_, idx) => {
            const pctHigh = ((idx + 1) / THROTTLE_SEGMENTS) * 100;
            const pctMid = ((idx + 0.5) / THROTTLE_SEGMENTS) * 100;
            const aBot = thrBotDeg - idx * thrSegStep;
            const aTop = thrBotDeg - (idx + 1) * thrSegStep;
            const lit = actualThrottlePct >= pctMid && actualThrottlePct > 0;
            const inSp = setpointPct >= pctMid && setpointPct > 0;

            let fill = "transparent";
            if (lit) {
              fill = pctHigh > 85 ? "#60a5fa" : pctHigh > 40 ? THEME_COLORS.neonBlue : THEME_COLORS.sapphireBlue;
            } else if (inSp) {
              fill = "rgba(31, 81, 255, 0.28)";
            }

            return (
              <path
                key={idx}
                d={annularSectorPath(CX, CY, ARC_R_IN + 1, ARC_R_OUT - 1, aTop + 0.5, aBot - 0.5)}
                fill={fill}
                className={onSelectThrottlePct ? "cursor-pointer hover:opacity-90" : undefined}
                onClick={() => onSelectThrottlePct?.(Math.round(pctHigh))}
              />
            );
          })}

          {/* Inner Fine Graduations along Left Throttle Arc */}
          {Array.from({ length: 21 }).map((_, idx) => {
            const ang = thrBotDeg - (idx / 20) * thrSweep;
            const major = idx % 4 === 0;
            const [x1, y1] = polarToSvg(CX, CY, major ? TICK_R_IN : TICK_R_IN + 2.5, ang);
            const [x2, y2] = polarToSvg(CX, CY, TICK_R_OUT, ang);
            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={major ? "#e2e8f0" : "rgba(148,163,184,0.55)"}
                strokeWidth={major ? 1.5 : 1}
              />
            );
          })}

          {/* Outer Clear Throttle Labels (0 / 20 / 50 / 70 / 100) — Zero Obstruction */}
          {thrLabels.map((mark) => {
            const ang = thrBotDeg - (mark / 100) * thrSweep;
            const [lx, ly] = polarToSvg(CX, CY, ARC_R_OUT + 14, ang);
            return (
              <text
                key={mark}
                x={lx}
                y={ly + 3.5}
                textAnchor="middle"
                fill={actualThrottlePct >= mark && mark > 0 ? "#93c5fd" : "#94a3b8"}
                fontSize="9"
                fontFamily="monospace"
                fontWeight="800"
              >
                {mark}
              </text>
            );
          })}

          {/* Setpoint Needle on Throttle Arc */}
          <line
            x1={spX1}
            y1={spY1}
            x2={spX2}
            y2={spY2}
            stroke="#eab308"
            strokeWidth="2.5"
            strokeLinecap="round"
          />

          {/* Top-Left Clean Throttle Readout (Above Arc, Zero Overlap) */}
          <text x="36" y="24" textAnchor="middle" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
            THRUST
          </text>
          <text
            x="36"
            y="40"
            textAnchor="middle"
            fill={actualThrottlePct > 0 ? "#60a5fa" : "#ffffff"}
            fontSize="13.5"
            fontFamily="monospace"
            fontWeight="800"
          >
            {actualThrottlePct}%
          </text>
          <text x="36" y="53" textAnchor="middle" fill="#64748b" fontSize="8" fontFamily="monospace" fontWeight="700">
            {thrustKn.toFixed(0)} kN
          </text>

          {/* Bottom-Left Status Pills: OVR (clickable), RCS & SAS cleanly stacked */}
          <g
            transform="translate(26, 262)"
            onClick={onToggleOverride}
            className={onToggleOverride ? "cursor-pointer" : undefined}
          >
            <title>
              {overrideActive
                ? "Flight Control OVERRIDE Active (360° Unlimited Tilt) — Click or [O] to restore 20° SAS"
                : "20° SAS Tilt Limit Active — Click or [O] to engage 360° Override"}
            </title>
            <circle
              cx="0"
              cy="0"
              r="11.5"
              fill={overrideActive ? "rgba(245,158,11,0.38)" : "#070d1c"}
              stroke={overrideActive ? "#f59e0b" : "#334155"}
              strokeWidth={overrideActive ? "1.8" : "1.4"}
            />
            <text
              x="0"
              y="3"
              textAnchor="middle"
              fill={overrideActive ? "#fef3c7" : "#64748b"}
              fontSize="7.4"
              fontFamily="monospace"
              fontWeight="800"
            >
              OVR
            </text>
          </g>
          <g transform="translate(26, 291)">
            <circle
              cx="0"
              cy="0"
              r="11.5"
              fill={rcsActive ? "rgba(15,82,186,0.45)" : "#070d1c"}
              stroke={rcsActive ? THEME_COLORS.neonBlue : "#334155"}
              strokeWidth="1.5"
            />
            <text x="0" y="3" textAnchor="middle" fill={rcsActive ? "#ffffff" : "#64748b"} fontSize="7.4" fontFamily="monospace" fontWeight="800">
              RCS
            </text>
          </g>
          <g transform="translate(26, 320)">
            <circle
              cx="0"
              cy="0"
              r="11.5"
              fill={sasActive ? "rgba(15,82,186,0.45)" : "#070d1c"}
              stroke={sasActive ? THEME_COLORS.neonBlue : "#334155"}
              strokeWidth="1.5"
            />
            <text x="0" y="3" textAnchor="middle" fill={sasActive ? "#ffffff" : "#64748b"} fontSize="7.4" fontFamily="monospace" fontWeight="800">
              SAS
            </text>
          </g>

          {/* RIGHT UPPER GRADUATED VSI ARC (-25 to +25 m/s) */}
          <path
            d={annularSectorPath(CX, CY, ARC_R_IN, ARC_R_OUT, vsiMinDeg, vsiMaxDeg)}
            fill="#091224"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.2"
          />
          {Math.abs(vsiClamped) > 0.01 && (
            <path
              d={annularSectorPath(
                CX,
                CY,
                ARC_R_IN + 1,
                ARC_R_OUT - 1,
                Math.min(vsiZeroDeg, vsiValDeg),
                Math.max(vsiZeroDeg, vsiValDeg)
              )}
              fill={vz >= 0 ? THEME_COLORS.neonBlue : vz < -6 ? "#ef4444" : "#f59e0b"}
            />
          )}
          {/* Inner Ticks along VSI Arc */}
          {Array.from({ length: 13 }).map((_, idx) => {
            const ang = vsiMinDeg + (idx / 12) * (vsiMaxDeg - vsiMinDeg);
            const major = idx % 3 === 0;
            const [x1, y1] = polarToSvg(CX, CY, major ? TICK_R_IN : TICK_R_IN + 2.5, ang);
            const [x2, y2] = polarToSvg(CX, CY, TICK_R_OUT, ang);
            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={major ? "#e2e8f0" : "rgba(148,163,184,0.55)"}
                strokeWidth={major ? 1.5 : 1}
              />
            );
          })}
          {/* Crisp Zero-VSI Reference Mark */}
          <line x1={vsiZ1x} y1={vsiZ1y} x2={vsiZ2x} y2={vsiZ2y} stroke="#ffffff" strokeWidth="1.8" />

          {/* Top-Right Clean VSI & AGL Readouts (Outside Arc, Zero Overlap) */}
          <text x="360" y="24" textAnchor="middle" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
            AGL
          </text>
          <text x="360" y="40" textAnchor="middle" fill="#ffffff" fontSize="13" fontFamily="monospace" fontWeight="800">
            {aglFmt.value}{aglFmt.unit}
          </text>
          <text
            x="360"
            y="53"
            textAnchor="middle"
            fill={vz < -6 ? "#f87171" : vz < -2 ? "#facc15" : "#93c5fd"}
            fontSize="8.2"
            fontFamily="monospace"
            fontWeight="800"
          >
            VSI {vVelFmt.value}
          </text>

          {/* RIGHT LOWER PROPELLANT ARC */}
          <path
            d={annularSectorPath(CX, CY, ARC_R_IN, ARC_R_OUT, propMinDeg, propMaxDeg)}
            fill="#091224"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.2"
          />
          {Array.from({ length: propSegments }).map((_, idx) => {
            const pctMid = ((idx + 0.5) / propSegments) * 100;
            const a0 = propMinDeg + idx * propStep + 0.6;
            const a1 = propMinDeg + (idx + 1) * propStep - 0.6;
            const lit = propPct >= pctMid && propPct > 0;
            return (
              <path
                key={idx}
                d={annularSectorPath(CX, CY, ARC_R_IN + 1, ARC_R_OUT - 1, a0, a1)}
                fill={
                  lit
                    ? propPct <= 20
                      ? "#ef4444"
                      : THEME_COLORS.neonBlue
                    : "transparent"
                }
              />
            );
          })}

          {/* Bottom-Right Clean Propellant & LZ-1 Range Readouts */}
          <text x="360" y="294" textAnchor="middle" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
            LOX/RP-1
          </text>
          <text
            x="360"
            y="309"
            textAnchor="middle"
            fill={propPct <= 20 ? "#f87171" : "#60a5fa"}
            fontSize="13"
            fontFamily="monospace"
            fontWeight="800"
          >
            {propPct.toFixed(0)}%
          </text>
          <text x="360" y="322" textAnchor="middle" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
            {homeNav.isOverPad ? "ON LZ-1" : `LZ-1 ${homeDistFmt.value}${homeDistFmt.unit}`}
          </text>
        </svg>

        {/* Centered Matte 3D WebGL Graduated NavBall Sphere */}
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{
            top: `${navTop.toFixed(2)}%`,
            width: `${navW.toFixed(2)}%`,
            height: `${navH.toFixed(2)}%`,
          }}
        >
          <NavBall3D
            telemetry={telemetry}
            liveTelemetryRef={liveTelemetryRef}
            targetFps={targetFps}
            padCenter={padCenter}
            sizePx={320}
          />
        </div>
      </div>

      {/* Clean Overlap-Free Bottom Kinematic Readout Bar (H-VEL, V-VEL, TWR, TTI) */}
      <div className="mt-1 grid grid-cols-4 gap-1 border-t border-sapphire/35 pt-1 text-center font-mono text-[9.5px] tabular-nums">
        <div className="rounded bg-cockpit-panel px-1 py-0.5 whitespace-nowrap">
          <span className="text-[7.5px] text-slate-400">H-VEL </span>
          <span className="font-bold text-neon-bright">{hVelFmt.value}</span>
          <span className="text-[7px] text-slate-400">{hVelFmt.unit === "km/s" ? "k" : ""}</span>
        </div>
        <div className="rounded bg-cockpit-panel px-1 py-0.5 whitespace-nowrap">
          <span className="text-[7.5px] text-slate-400">V-VEL </span>
          <span
            className={`font-bold ${
              vz < -6 ? "text-red-400" : vz < -2 ? "text-amber-300" : "text-white"
            }`}
          >
            {vVelFmt.value}
          </span>
          <span className="text-[7px] text-slate-400">{vVelFmt.unit === "km/s" ? "k" : ""}</span>
        </div>
        <div className="rounded bg-cockpit-panel px-1 py-0.5">
          <span className="text-[7.5px] text-slate-400">TWR </span>
          <span className="font-bold text-white">{kin.twr.toFixed(2)}</span>
        </div>
        <div className="rounded bg-cockpit-panel px-1 py-0.5">
          <span className="text-[7.5px] text-slate-400">TTI </span>
          <span className="font-bold text-amber-300">
            {kin.timeToImpactS !== null ? `${kin.timeToImpactS.toFixed(1)}s` : "--"}
          </span>
        </div>
      </div>

      {/* KSP-Style NavBall SAS Attitude-Hold Vector Mode Buttons */}
      <div className="mt-1 grid grid-cols-4 gap-1 border-t border-sapphire/35 pt-1 font-mono text-[8.5px]">
        {KSP_SAS_BUTTONS.map((btn) => {
          const isActive = activeSasMode === btn.mode;
          return (
            <button
              key={btn.mode}
              type="button"
              disabled={!onSelectSasMode || fts}
              title={btn.title}
              onClick={() => {
                if (!onSelectSasMode) return;
                const nextMode: SasMode =
                  isActive && btn.mode !== "STABILITY" ? "STABILITY" : btn.mode;
                onSelectSasMode(nextMode);
              }}
              className={`flex items-center justify-center gap-1 rounded border px-1 py-1 font-bold tracking-wide transition disabled:opacity-40 ${
                isActive
                  ? "border-neon bg-sapphire/45 text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
                  : "border-sapphire/40 bg-cockpit-panel text-slate-300 hover:border-neon/70 hover:bg-sapphire/25 hover:text-white"
              }`}
            >
              <SasModeIcon mode={btn.mode} color={isActive ? "#ffffff" : btn.color} />
              <span>{btn.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
