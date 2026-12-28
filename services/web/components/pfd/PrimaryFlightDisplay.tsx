"use client";

import { NavBall3D } from "@/components/pfd/NavBall3D";
import {
  computeBoosterKinematics,
  computeHomeNavigation,
  computeRocketElevationDeg,
  computeRocketTiltDeg,
  normalizeHeadingDeg,
} from "@/lib/avionics";
import { THEME_COLORS } from "@/lib/constants";
import type { TelemetryFrame } from "@/lib/contracts";

interface PrimaryFlightDisplayProps {
  telemetry: TelemetryFrame | null;
  padCenter?: [number, number, number];
  padToleranceM?: number;
  /** Optional commanded throttle percentage `[0, 100]` shown as setpoint notch on the left arc. */
  throttleSetpointPct?: number;
  /** Optional click handler to set throttle directly from the KSP curved segmented arc. */
  onSelectThrottlePct?: (pct: number) => void;
}

const THROTTLE_SEGMENTS = 20;
const VB_W = 468;
const VB_H = 336;
const ARC_CX = 234;
const ARC_CY = 166;
const NAVBALL_SIZE_PX = 232; // +50% diameter vs legacy 156px for crisp readability
const BEZEL_R = 123;
const THROTTLE_R_INNER = 132;
const THROTTLE_R_OUTER = 152;
const VSI_R_INNER = 132;
const VSI_R_OUTER = 150;

/** Convert polar angle (degrees, 0° = 3 o'clock, counter-clockwise) into SVG (x, y). */
function polarToSvg(cx: number, cy: number, radius: number, angleDeg: number): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  return [cx + radius * Math.cos(rad), cy - radius * Math.sin(rad)];
}

/** Build a curved annular sector SVG path between `a0Deg` and `a1Deg`. */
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
  return (
    `M ${x0o.toFixed(1)} ${y0o.toFixed(1)} ` +
    `A ${rOuter} ${rOuter} 0 0 0 ${x1o.toFixed(1)} ${y1o.toFixed(1)} ` +
    `L ${x1i.toFixed(1)} ${y1i.toFixed(1)} ` +
    `A ${rInner} ${rInner} 0 0 1 ${x0i.toFixed(1)} ${y0i.toFixed(1)} Z`
  );
}

/**
 * High-legibility Kerbal Space Program 2 inspired Rocket Primary Flight Display centered
 * on a large 232px 3D graduated NavBall (`+90°` zenith when vertical on LZ-1), flanked by
 * a clickable curved segmented Merlin Throttle Arc (`0-100%`), curved VSI / Propellant arcs,
 * split H/V velocity & AGL readouts, and `RCS`/`LZ-1`/`SAS` indicators.
 */
export function PrimaryFlightDisplay({
  telemetry,
  padCenter = [0, 0, 0],
  padToleranceM = 4.5,
  throttleSetpointPct,
  onSelectThrottlePct,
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
  const setpointPct =
    throttleSetpointPct ?? Math.round((telemetry?.command_applied.throttle_cmd ?? 0) * 100);
  const propPct = telemetry?.propulsion.propellant_pct ?? 100;
  const armed = telemetry?.safety.propulsion_armed ?? false;
  const fts = telemetry?.safety.fts_active ?? false;
  const tvcActive = armed && !fts && actualThrottlePct > 1;
  const rcsActive = armed && !fts;

  // Left curved throttle arc: bottom-left (236°) up to top-left (124°) = 112° sweep
  const throttleStartDeg = 236;
  const throttleEndDeg = 124;
  const throttleSweep = throttleStartDeg - throttleEndDeg;
  const segStep = throttleSweep / THROTTLE_SEGMENTS;
  const segGap = 1.3;

  // Right upper VSI arc: -6° to +54° (center at +24°)
  const vsiNorm = Math.max(-1, Math.min(1, vz / 25));
  const vsiCenterDeg = 24;
  const vsiAngleDeg = vsiCenterDeg + vsiNorm * 28;
  const [vsiX1, vsiY1] = polarToSvg(ARC_CX, ARC_CY, VSI_R_INNER - 4, vsiAngleDeg);
  const [vsiX2, vsiY2] = polarToSvg(ARC_CX, ARC_CY, VSI_R_OUTER + 4, vsiAngleDeg);

  // Right lower propellant arc: -56° (0%) to -16° (100%)
  const propSegments = 8;
  const propStartDeg = -56;
  const propEndDeg = -16;
  const propStep = (propEndDeg - propStartDeg) / propSegments;

  // Setpoint tick marker needle on left throttle arc
  const spAngleDeg =
    throttleStartDeg - (Math.max(0, Math.min(100, setpointPct)) / 100) * throttleSweep;
  const [spX1, spY1] = polarToSvg(ARC_CX, ARC_CY, THROTTLE_R_INNER - 5, spAngleDeg);
  const [spX2, spY2] = polarToSvg(ARC_CX, ARC_CY, THROTTLE_R_OUTER + 6, spAngleDeg);

  const throttleTickMarks = [0, 20, 50, 70, 100];

  // Percentage placement so the 3D NavBall scales smoothly with the responsive SVG container
  const navWidthPct = (NAVBALL_SIZE_PX / VB_W) * 100;
  const navHeightPct = (NAVBALL_SIZE_PX / VB_H) * 100;
  const navTopPct = (ARC_CY / VB_H) * 100;

  return (
    <section className="flex shrink-0 flex-col rounded-xl border border-sapphire/50 bg-black p-1.5">
      {/* Compact Header Strip */}
      <div className="mb-0.5 flex items-center justify-between px-1 text-[9.5px]">
        <span className="font-bold uppercase tracking-widest text-neon-bright">
          3D Rocket NavBall PFD
        </span>
        <span className="font-mono text-slate-300/90">
          ELV {elevationDeg >= 0 ? "+" : ""}
          {elevationDeg.toFixed(1)}° • TILT {tiltDeg.toFixed(1)}° • H{" "}
          {String(Math.round(headingDeg) % 360).padStart(3, "0")}°
        </span>
      </div>

      {/* Responsive KSP-Style Instrument Frame holding 232px 3D NavBall */}
      <div
        className="relative mx-auto w-full max-w-[468px] select-none"
        style={{ aspectRatio: `${VB_W} / ${VB_H}` }}
      >
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="absolute inset-0 h-full w-full">
          <defs>
            <linearGradient id="navBezelGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0f172a" />
              <stop offset="100%" stopColor="#020617" />
            </linearGradient>
          </defs>

          {/* Outer Dark Circular Bezel Ring around 3D NavBall */}
          <circle
            cx={ARC_CX}
            cy={ARC_CY}
            r={BEZEL_R}
            fill="url(#navBezelGrad)"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.8"
          />

          {/* Top Heading Compass Digital Crown */}
          <rect
            x={ARC_CX - 34}
            y="4"
            width="68"
            height="24"
            rx="4"
            fill="#020617"
            stroke={THEME_COLORS.neonBlue}
            strokeWidth="1.6"
          />
          <text
            x={ARC_CX}
            y="20.5"
            textAnchor="middle"
            fill="#ffffff"
            fontSize="14"
            fontFamily="monospace"
            fontWeight="800"
          >
            {String(Math.round(headingDeg) % 360).padStart(3, "0")}°
          </text>
          <polygon
            points={`${ARC_CX},31 ${ARC_CX - 6},40 ${ARC_CX + 6},40`}
            fill={THEME_COLORS.neonBlue}
          />

          {/* Flanking Compass Reference Headings */}
          <text
            x={ARC_CX - 74}
            y="46"
            textAnchor="middle"
            fill="#64748b"
            fontSize="10"
            fontFamily="monospace"
            fontWeight="700"
          >
            {String(Math.round((headingDeg + 315) % 360)).padStart(3, "0")}
          </text>
          <text
            x={ARC_CX + 74}
            y="46"
            textAnchor="middle"
            fill="#64748b"
            fontSize="10"
            fontFamily="monospace"
            fontWeight="700"
          >
            {String(Math.round((headingDeg + 45) % 360)).padStart(3, "0")}
          </text>

          {/* LEFT CURVED KSP SEGMENTED THROTTLE ARC GAUGE (0% -> 100%) */}
          <path
            d={annularSectorPath(
              ARC_CX,
              ARC_CY,
              THROTTLE_R_INNER - 3,
              THROTTLE_R_OUTER + 3,
              throttleEndDeg - 3,
              throttleStartDeg + 3
            )}
            fill="#050b18"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.3"
          />

          {Array.from({ length: THROTTLE_SEGMENTS }).map((_, idx) => {
            const pctHigh = ((idx + 1) / THROTTLE_SEGMENTS) * 100;
            const pctMid = ((idx + 0.5) / THROTTLE_SEGMENTS) * 100;
            const aBottom = throttleStartDeg - idx * segStep;
            const aTop = throttleStartDeg - (idx + 1) * segStep;
            const lit = actualThrottlePct >= pctMid && actualThrottlePct > 0;
            const inSetpoint = setpointPct >= pctMid && setpointPct > 0;

            let fill = "#0c162c";
            if (lit) {
              if (pctHigh > 85) fill = "#38bdf8";
              else if (pctHigh > 45) fill = THEME_COLORS.neonBlue;
              else fill = THEME_COLORS.sapphireBlue;
            } else if (inSetpoint) {
              fill = "rgba(31, 81, 255, 0.30)";
            }

            return (
              <path
                key={idx}
                d={annularSectorPath(
                  ARC_CX,
                  ARC_CY,
                  THROTTLE_R_INNER,
                  THROTTLE_R_OUTER,
                  aTop + segGap * 0.5,
                  aBottom - segGap * 0.5
                )}
                fill={fill}
                stroke={lit ? "rgba(191,219,254,0.7)" : "rgba(15,82,186,0.35)"}
                strokeWidth="0.7"
                className={onSelectThrottlePct ? "cursor-pointer hover:opacity-90" : undefined}
                onClick={() => onSelectThrottlePct?.(Math.round(pctHigh))}
              />
            );
          })}

          {/* Throttle Tick Labels (0 / 20 / 50 / 70 / 100) */}
          {throttleTickMarks.map((mark) => {
            const ang = throttleStartDeg - (mark / 100) * throttleSweep;
            const [lx, ly] = polarToSvg(ARC_CX, ARC_CY, THROTTLE_R_OUTER + 16, ang);
            return (
              <text
                key={mark}
                x={lx}
                y={ly + 3.5}
                textAnchor="middle"
                fill={actualThrottlePct >= mark && mark > 0 ? "#93c5fd" : "#64748b"}
                fontSize="9.5"
                fontFamily="monospace"
                fontWeight="800"
              >
                {mark}
              </text>
            );
          })}

          {/* Setpoint Notch Needle on Throttle Arc */}
          <line
            x1={spX1}
            y1={spY1}
            x2={spX2}
            y2={spY2}
            stroke="#facc15"
            strokeWidth="2.6"
            strokeLinecap="round"
          />

          {/* Top-Left Throttle % Digital Badge */}
          <rect
            x="16"
            y="14"
            width="74"
            height="36"
            rx="5"
            fill="#020617"
            stroke={actualThrottlePct > 0 ? THEME_COLORS.neonBlue : THEME_COLORS.sapphireBorder}
            strokeWidth="1.5"
          />
          <text
            x="53"
            y="26"
            textAnchor="middle"
            fill="#94a3b8"
            fontSize="8.5"
            fontFamily="monospace"
            fontWeight="700"
          >
            THRUST
          </text>
          <text
            x="53"
            y="43"
            textAnchor="middle"
            fill={actualThrottlePct > 0 ? "#60a5fa" : "#e2e8f0"}
            fontSize="15"
            fontFamily="monospace"
            fontWeight="800"
          >
            {actualThrottlePct}%
          </text>

          {/* Left VELOCITY Box (Total + Horizontal H + Vertical V + TWR) */}
          <rect
            x="4"
            y="128"
            width="92"
            height="68"
            rx="5"
            fill="rgba(2, 6, 23, 0.96)"
            stroke="#facc15"
            strokeWidth="1.4"
          />
          <text x="11" y="141" fill="#facc15" fontSize="8.5" fontFamily="monospace" fontWeight="700">
            VEL m/s
          </text>
          <text
            x="90"
            y="158"
            textAnchor="end"
            fill="#ffffff"
            fontSize="15.5"
            fontFamily="monospace"
            fontWeight="800"
          >
            {kin.totalSpeedMps.toFixed(1)}
          </text>
          <text x="11" y="174" fill="#94a3b8" fontSize="8.5" fontFamily="monospace" fontWeight="700">
            H {kin.horizontalSpeedMps.toFixed(1)}
          </text>
          <text
            x="90"
            y="174"
            textAnchor="end"
            fill="#60a5fa"
            fontSize="8.5"
            fontFamily="monospace"
            fontWeight="700"
          >
            V {vz >= 0 ? "+" : ""}
            {vz.toFixed(1)}
          </text>
          <text x="11" y="189" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
            TWR {kin.twr.toFixed(2)}
          </text>
          <text
            x="90"
            y="189"
            textAnchor="end"
            fill="#93c5fd"
            fontSize="8"
            fontFamily="monospace"
            fontWeight="700"
          >
            {thrustKn.toFixed(0)}kN
          </text>

          {/* RIGHT UPPER CURVED VSI ARC */}
          <path
            d={annularSectorPath(ARC_CX, ARC_CY, VSI_R_INNER - 2, VSI_R_OUTER + 2, -6, 54)}
            fill="#050b18"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.3"
          />
          <path
            d={annularSectorPath(ARC_CX, ARC_CY, VSI_R_INNER, VSI_R_OUTER, 24, 52)}
            fill="rgba(31, 81, 255, 0.28)"
          />
          <path
            d={annularSectorPath(ARC_CX, ARC_CY, VSI_R_INNER, VSI_R_OUTER, -4, 24)}
            fill="rgba(239, 68, 68, 0.28)"
          />
          <line
            x1={vsiX1}
            y1={vsiY1}
            x2={vsiX2}
            y2={vsiY2}
            stroke="#facc15"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
          <text x="394" y="54" fill="#93c5fd" fontSize="9" fontFamily="monospace" fontWeight="700">
            +VSI
          </text>
          <text x="396" y="114" fill="#facc15" fontSize="10.5" fontFamily="monospace" fontWeight="800">
            {vz >= 0 ? "+" : ""}
            {vz.toFixed(1)}
          </text>

          {/* RIGHT LOWER CURVED PROPELLANT ARC */}
          <path
            d={annularSectorPath(
              ARC_CX,
              ARC_CY,
              VSI_R_INNER - 2,
              VSI_R_OUTER + 2,
              propStartDeg - 2,
              propEndDeg + 2
            )}
            fill="#050b18"
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth="1.3"
          />
          {Array.from({ length: propSegments }).map((_, idx) => {
            const pctMid = ((idx + 0.5) / propSegments) * 100;
            const a0 = propStartDeg + idx * propStep + 0.8;
            const a1 = propStartDeg + (idx + 1) * propStep - 0.8;
            const lit = propPct >= pctMid && propPct > 0;
            const fill = lit
              ? propPct <= 20
                ? "#ef4444"
                : THEME_COLORS.neonBlue
              : "#0c162c";
            return (
              <path
                key={idx}
                d={annularSectorPath(ARC_CX, ARC_CY, VSI_R_INNER, VSI_R_OUTER, a0, a1)}
                fill={fill}
              />
            );
          })}
          <text x="404" y="264" fill="#94a3b8" fontSize="9" fontFamily="monospace" fontWeight="700">
            PROP
          </text>
          <text
            x="404"
            y="279"
            fill={propPct <= 20 ? "#f87171" : "#60a5fa"}
            fontSize="11.5"
            fontFamily="monospace"
            fontWeight="800"
          >
            {propPct.toFixed(0)}%
          </text>

          {/* Right ALTITUDE AGL Box */}
          <rect
            x="372"
            y="134"
            width="92"
            height="54"
            rx="5"
            fill="rgba(2, 6, 23, 0.96)"
            stroke={THEME_COLORS.neonBlue}
            strokeWidth="1.4"
          />
          <text x="379" y="148" fill="#60a5fa" fontSize="8.5" fontFamily="monospace" fontWeight="700">
            AGL m
          </text>
          <text
            x="458"
            y="168"
            textAnchor="end"
            fill="#ffffff"
            fontSize="16"
            fontFamily="monospace"
            fontWeight="800"
          >
            {agl.toFixed(1)}
          </text>
          <text x="379" y="182" fill="#94a3b8" fontSize="8" fontFamily="monospace" fontWeight="700">
            TTI
          </text>
          <text
            x="458"
            y="182"
            textAnchor="end"
            fill={kin.timeToImpactS !== null && kin.timeToImpactS < 4 ? "#f87171" : "#facc15"}
            fontSize="8.5"
            fontFamily="monospace"
            fontWeight="800"
          >
            {kin.timeToImpactS !== null ? `${kin.timeToImpactS.toFixed(1)}s` : "--"}
          </text>

          {/* Bottom KSP-Style Circular Avionics Mode Pills (RCS / LZ-1 / SAS) */}
          <g transform={`translate(${ARC_CX - 74}, 306)`}>
            <circle
              cx="0"
              cy="0"
              r="19"
              fill={rcsActive ? "rgba(15,82,186,0.45)" : "#050b18"}
              stroke={rcsActive ? THEME_COLORS.neonBlue : "#334155"}
              strokeWidth="1.6"
            />
            <text
              x="0"
              y="4"
              textAnchor="middle"
              fill={rcsActive ? "#ffffff" : "#64748b"}
              fontSize="10"
              fontFamily="monospace"
              fontWeight="800"
            >
              RCS
            </text>
          </g>

          <g transform={`translate(${ARC_CX}, 308)`}>
            <rect
              x="-42"
              y="-15"
              width="84"
              height="30"
              rx="5"
              fill={tvcActive ? "rgba(31,81,255,0.28)" : "#050b18"}
              stroke={tvcActive ? THEME_COLORS.neonBlue : THEME_COLORS.sapphireBorder}
              strokeWidth="1.4"
            />
            <text
              x="0"
              y="-2"
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="7.5"
              fontFamily="monospace"
              fontWeight="700"
            >
              {homeNav.isOverPad ? "OVER LZ-1" : "TO LZ-1"}
            </text>
            <text
              x="0"
              y="10.5"
              textAnchor="middle"
              fill="#ffffff"
              fontSize="10.5"
              fontFamily="monospace"
              fontWeight="800"
            >
              {homeNav.isOverPad ? "ON PAD" : `${homeNav.distanceM.toFixed(1)}m`}
            </text>
          </g>

          <g transform={`translate(${ARC_CX + 74}, 306)`}>
            <circle
              cx="0"
              cy="0"
              r="19"
              fill={armed && !fts ? "rgba(15,82,186,0.45)" : "#050b18"}
              stroke={armed && !fts ? THEME_COLORS.neonBlue : "#334155"}
              strokeWidth="1.6"
            />
            <text
              x="0"
              y="4"
              textAnchor="middle"
              fill={armed && !fts ? "#ffffff" : "#64748b"}
              fontSize="10"
              fontFamily="monospace"
              fontWeight="800"
            >
              SAS
            </text>
          </g>
        </svg>

        {/* Centered Large 232px (+50%) 3D WebGL Graduated NavBall Sphere */}
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center"
          style={{
            top: `${navTopPct.toFixed(2)}%`,
            width: `${navWidthPct.toFixed(2)}%`,
            height: `${navHeightPct.toFixed(2)}%`,
          }}
        >
          <NavBall3D telemetry={telemetry} padCenter={padCenter} sizePx={NAVBALL_SIZE_PX} />
        </div>
      </div>
    </section>
  );
}
