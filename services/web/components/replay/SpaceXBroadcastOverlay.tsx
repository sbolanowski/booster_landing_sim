"use client";

import { useMemo } from "react";

import { THEME_COLORS } from "@/lib/constants";
import type { AuditEvent, EpisodeSummary, TelemetryFrame } from "@/lib/contracts";
import { formatAltitudeDial, formatMissionClock, formatSpeedDial } from "@/lib/units";

interface SpaceXBroadcastOverlayProps {
  telemetry: TelemetryFrame | null;
  episode: EpisodeSummary | undefined;
  events: AuditEvent[];
  currentSimTimeS: number;
  totalDurationS: number;
}

interface TimelineNode {
  index: number;
  shortLabel: string;
  startTimeS: number;
  tNorm: number; // Normalized [0, 1] along the curved mission arc
}

/** Convert verbose phase titles into crisp SpaceX webcast milestone labels. */
function toShortMilestoneLabel(rawTitle: string): string {
  const upper = rawTitle.toUpperCase();
  if (upper.includes("STAGE SEP")) return "STAGE SEP";
  if (upper.includes("LIFTOFF")) return "LIFTOFF";
  if (upper.includes("GRAVITY TURN") || upper.includes("ASCENT")) return "MAX-Q";
  if (upper.includes("BOOSTBACK")) return "BOOSTBACK";
  if (upper.includes("EXOATMOSPHERIC") || upper.includes("COAST")) return "APOGEE COAST";
  if (upper.includes("ENTRY BURN")) return "ENTRY BURN";
  if (upper.includes("GLIDE") || upper.includes("GRID-FIN")) return "AERO GLIDE";
  if (upper.includes("HOVERSLAM") || upper.includes("LANDING BURN")) return "LANDING BURN";
  if (upper.includes("TOUCHDOWN")) return "LANDING";
  // Fallback: take first 2 words cleanly
  return upper
    .replace(/^#?\d+\.?\s*/, "")
    .split(/\s+/)
    .slice(0, 2)
    .join(" ");
}

function getMissionSubtitle(runId: string | undefined): string {
  if (!runId) return "FALCON 9 • LZ-1 RTLS";
  if (runId.includes("75km")) return "FALCON 9 RTLS • 75 KM";
  if (runId.includes("10km")) return "SUPERSONIC RTLS • 10 KM";
  if (runId.includes("2_5km")) return "RTLS ASCENT • 2.5 KM";
  return runId.toUpperCase().replace(/_/g, " ");
}

/** Compute `(x, y)` on a quadratic Bezier curve for `t in [0, 1]`. */
function quadBezierPoint(
  t: number,
  p0: [number, number],
  p1: [number, number],
  p2: [number, number]
): [number, number] {
  const mt = 1 - t;
  const x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0];
  const y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1];
  return [x, y];
}

/** Build a partial SVG arc path for a SpaceX-style 260° open-bottom circular gauge. */
function circularArcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const sx = cx + r * Math.cos(toRad(startDeg));
  const sy = cy + r * Math.sin(toRad(startDeg));
  const ex = cx + r * Math.cos(toRad(endDeg));
  const ey = cy + r * Math.sin(toRad(endDeg));
  const sweep = endDeg - startDeg;
  const largeArc = Math.abs(sweep) > 180 ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

interface BroadcastDialProps {
  label: string;
  value: string;
  unit: string;
  fraction: number; // [0, 1]
  accentColor?: string;
}

function BroadcastDial({
  label,
  value,
  unit,
  fraction,
  accentColor = "#ffffff",
}: BroadcastDialProps) {
  const clamped = Math.max(0, Math.min(1, fraction));
  // Open-bottom SpaceX webcast dial: 140° (bottom-left) clockwise through top to 400° (bottom-right)
  const startDeg = 140;
  const totalSweep = 260;
  const endDeg = startDeg + clamped * totalSweep;

  return (
    <div className="relative h-[86px] w-[86px] shrink-0 select-none">
      <svg viewBox="0 0 100 100" className="h-full w-full">
        {/* Subtle dark circular face */}
        <circle cx="50" cy="50" r="44" fill="rgba(4, 9, 20, 0.55)" />
        {/* Outer guide track */}
        <path
          d={circularArcPath(50, 50, 42, startDeg, startDeg + totalSweep)}
          fill="none"
          stroke="rgba(148, 163, 184, 0.28)"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {/* Active glowing value arc */}
        {clamped > 0.004 && (
          <path
            d={circularArcPath(50, 50, 42, startDeg, endDeg)}
            fill="none"
            stroke={accentColor}
            strokeWidth="3.6"
            strokeLinecap="round"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pt-1 font-mono tabular-nums">
        <span className="text-[7.5px] font-semibold uppercase tracking-[0.14em] text-slate-300/85">
          {label}
        </span>
        <span className="mt-0.5 text-[18px] font-extrabold leading-none text-white">
          {value}
        </span>
        <span className="mt-1 text-[8px] font-bold uppercase tracking-[0.12em] text-slate-300/80">
          {unit}
        </span>
      </div>
    </div>
  );
}

interface OctawebEngineRingProps {
  thrustKn: number;
  throttle: number;
  armed: boolean;
}

/** Iconic SpaceX Falcon 9 9-Engine Octaweb live burn indicator ring. */
function OctawebEngineRing({ thrustKn, throttle, armed }: OctawebEngineRingProps) {
  const firing = armed && throttle > 0.015 && thrustKn > 10;
  // Determine active engine count: 0 (MECO), 1 (center Merlin), 3 (Boostback/Entry), 9 (Full liftoff)
  const activeCount = !firing ? 0 : thrustKn > 4200 ? 9 : thrustKn > 980 ? 3 : 1;
  const ringFrac = firing ? Math.max(0.08, Math.min(1, throttle / (activeCount >= 3 ? 3.2 : 1.0))) : 0;

  // 8 perimeter Merlin engines + 1 center engine
  const outerAngles = Array.from({ length: 8 }, (_, i) => (i * 45 * Math.PI) / 180);
  // For 3-engine burn: center + Left (180°) + Right (0°)
  const isOuterLit = (idx: number): boolean => {
    if (activeCount >= 9) return true;
    if (activeCount === 3) return idx === 0 || idx === 4;
    return false;
  };

  return (
    <div className="relative h-[86px] w-[86px] shrink-0 select-none">
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <circle cx="50" cy="50" r="44" fill="rgba(4, 9, 20, 0.58)" />
        {/* Outer throttle ring */}
        <circle
          cx="50"
          cy="50"
          r="42"
          fill="none"
          stroke="rgba(148, 163, 184, 0.26)"
          strokeWidth="3.2"
        />
        {ringFrac > 0.01 && (
          <path
            d={circularArcPath(50, 50, 42, -90, -90 + ringFrac * 359.5)}
            fill="none"
            stroke={THEME_COLORS.neonBlueBright}
            strokeWidth="3.6"
            strokeLinecap="round"
          />
        )}

        {/* 8 Outer Octaweb Merlin Nozzles */}
        {outerAngles.map((ang, idx) => {
          const cx = 50 + Math.cos(ang) * 23.5;
          const cy = 50 + Math.sin(ang) * 23.5;
          const lit = isOuterLit(idx);
          return (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r="7.4"
              fill={lit ? "#ffffff" : "rgba(148, 163, 184, 0.14)"}
              stroke={lit ? THEME_COLORS.neonBlue : "rgba(148, 163, 184, 0.42)"}
              strokeWidth={lit ? "1.8" : "1.1"}
            />
          );
        })}

        {/* Center Gimbaled Merlin 1D Nozzle */}
        <circle
          cx="50"
          cy="50"
          r="7.8"
          fill={activeCount >= 1 ? "#ffffff" : "rgba(148, 163, 184, 0.16)"}
          stroke={activeCount >= 1 ? THEME_COLORS.neonBlue : "rgba(148, 163, 184, 0.45)"}
          strokeWidth={activeCount >= 1 ? "2.0" : "1.1"}
        />
      </svg>
    </div>
  );
}

/**
 * SpaceX Falcon 9 Live Webcast Bottom Broadcast Overlay for the Replay & Flight Plans screen.
 * Displays circular SPEED (`m/s` -> `km/s`), ALTITUDE (`m` -> `km`), curved mission-phase
 * timeline arc with live `T+ HH:MM:SS` clock, G-FORCE dial, and 9-engine Octaweb indicator.
 */
export function SpaceXBroadcastOverlay({
  telemetry,
  episode,
  events,
  currentSimTimeS,
  totalDurationS,
}: SpaceXBroadcastOverlayProps) {
  const vx = telemetry?.velocity.vx ?? 0;
  const vy = telemetry?.velocity.vy ?? 0;
  const vz = telemetry?.velocity.vz ?? 0;
  const totalSpeedMps = Math.hypot(vx, vy, vz);
  const aglM = Math.max(0, telemetry?.pose.agl_m ?? 0);
  const gLoad = Math.max(0, telemetry?.aerothermal.g_load_axial ?? 1.0);
  const thrustKn = telemetry?.propulsion.thrust_kn ?? 0;
  const throttle = telemetry?.propulsion.throttle ?? 0;
  const armed =
    (telemetry?.safety.propulsion_armed ?? false) && !(telemetry?.safety.fts_active ?? false);

  const speedDial = formatSpeedDial(totalSpeedMps);
  const altDial = formatAltitudeDial(aglM);

  // Mission-scaled gauge ceilings so arcs fill smoothly across 2.5 km, 10 km, and 75 km profiles
  const maxAltRef = Math.max(2500, (episode?.max_altitude_m ?? 3000) * 1.08);
  const peakMach = episode?.peak_mach ?? 0.6;
  const maxSpdRef = peakMach > 3.0 ? 2500 : peakMach > 0.9 ? 450 : 220;

  const duration = Math.max(1, totalDurationS || episode?.duration_s || 1);
  const progress = Math.max(0, Math.min(1, currentSimTimeS / duration));

  const timelineNodes = useMemo<TimelineNode[]>(() => {
    const rawPhases = events
      .filter((ev) => ev.event_type === "PHASE_TRANSITION")
      .map((ev, idx) => ({
        index: Number(ev.payload.phase_index ?? idx + 1),
        shortLabel: toShortMilestoneLabel(String(ev.payload.phase_title ?? ev.message)),
        startTimeS: ev.sim_time_s,
      }));
    if (rawPhases.length === 0) return [];

    // Spread nodes evenly along [0.07, 0.93] so phase labels stay spacious and readable
    const denom = Math.max(1, rawPhases.length - 1);
    return rawPhases.map((p, i) => ({
      ...p,
      tNorm: 0.07 + (i / denom) * 0.86,
    }));
  }, [events]);

  const activePhaseIdx = useMemo(() => {
    if (timelineNodes.length === 0) return -1;
    let active = 0;
    for (let i = 0; i < timelineNodes.length; i++) {
      if (currentSimTimeS + 0.05 >= timelineNodes[i].startTimeS) {
        active = i;
      }
    }
    return active;
  }, [timelineNodes, currentSimTimeS]);

  // Map live currentSimTimeS smoothly onto the spaced node curve so the glowing progress arc
  // crosses each milestone dot at the exact moment that phase activates!
  const arcProgressT = useMemo(() => {
    if (timelineNodes.length < 2) return 0.07 + progress * 0.86;
    for (let i = 0; i < timelineNodes.length - 1; i++) {
      const a = timelineNodes[i];
      const b = timelineNodes[i + 1];
      if (currentSimTimeS <= b.startTimeS) {
        const span = Math.max(0.01, b.startTimeS - a.startTimeS);
        const local = Math.max(0, Math.min(1, (currentSimTimeS - a.startTimeS) / span));
        return a.tNorm + local * (b.tNorm - a.tNorm);
      }
    }
    return timelineNodes[timelineNodes.length - 1].tNorm;
  }, [timelineNodes, currentSimTimeS, progress]);

  // Curved trajectory Bezier geometry inside center SVG (`viewBox="0 0 560 118"`)
  const p0: [number, number] = [14, 96];
  const p1: [number, number] = [280, -8];
  const p2: [number, number] = [546, 96];

  // Sample dense polyline along Bezier up to `arcProgressT` for exact smooth progress illumination
  const activeArcPoints = useMemo(() => {
    const steps = 48;
    const pts: string[] = [];
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * arcProgressT;
      const [x, y] = quadBezierPoint(t, p0, p1, p2);
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return pts.join(" ");
  }, [arcProgressT]);

  const [headX, headY] = quadBezierPoint(arcProgressT, p0, p1, p2);

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 select-none">
      {/* Soft dark broadcast vignette blending smoothly into the 3D scene */}
      <div
        className="relative flex w-full items-end justify-between gap-2 px-3 pb-2.5 pt-7"
        style={{
          background:
            "linear-gradient(to top, rgba(2, 6, 16, 0.94) 0%, rgba(3, 8, 22, 0.78) 58%, rgba(2, 6, 16, 0.0) 100%)",
        }}
      >
        {/* Subtle SpaceX Wing Divider Silhouette */}
        <svg
          viewBox="0 0 1200 128"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          <path
            d="M 0,18 L 228,18 C 254,18 272,48 310,56 L 890,56 C 928,48 946,18 972,18 L 1200,18 L 1200,128 L 0,128 Z"
            fill="rgba(4, 10, 24, 0.52)"
          />
          <path
            d="M 0,18 L 228,18 C 254,18 272,48 310,56 L 890,56 C 928,48 946,18 972,18 L 1200,18"
            fill="none"
            stroke="rgba(59, 130, 246, 0.35)"
            strokeWidth="1.2"
          />
        </svg>

        {/* LEFT WING: SPEED & ALTITUDE Circular Gauges + STAGE 1 */}
        <div className="relative z-10 flex shrink-0 flex-col items-center">
          <div className="flex items-center gap-2">
            <BroadcastDial
              label="SPEED"
              value={speedDial.value}
              unit={speedDial.unit}
              fraction={totalSpeedMps / maxSpdRef}
              accentColor="#ffffff"
            />
            <BroadcastDial
              label="ALTITUDE"
              value={altDial.value}
              unit={altDial.unit}
              fraction={aglM / maxAltRef}
              accentColor={THEME_COLORS.neonBlueBright}
            />
          </div>
          <span className="-mt-1 font-mono text-[8.5px] font-bold uppercase tracking-[0.26em] text-slate-300/85">
            STAGE 1
          </span>
        </div>

        {/* CENTER: Curved Mission Phase Timeline Arc + Giant SpaceX T+ HH:MM:SS Clock */}
        <div className="relative z-10 flex min-w-0 flex-1 flex-col items-center">
          <svg viewBox="0 0 560 116" className="h-[104px] w-full max-w-[620px] overflow-visible">
            {/* Full background orbital arc */}
            <path
              d={`M ${p0[0]},${p0[1]} Q ${p1[0]},${p1[1]} ${p2[0]},${p2[1]}`}
              fill="none"
              stroke="rgba(226, 232, 240, 0.22)"
              strokeWidth="2.0"
            />

            {/* Illuminated progress arc (Neon Blue glow + crisp white core) */}
            <polyline
              points={activeArcPoints}
              fill="none"
              stroke={THEME_COLORS.neonBlue}
              strokeWidth="5.0"
              strokeOpacity="0.45"
              strokeLinecap="round"
            />
            <polyline
              points={activeArcPoints}
              fill="none"
              stroke="#ffffff"
              strokeWidth="2.4"
              strokeLinecap="round"
            />

            {/* Live progress cursor tick */}
            <circle cx={headX} cy={headY} r="4.2" fill="#ffffff" stroke={THEME_COLORS.neonBlue} strokeWidth="2" />

            {/* Flight Plan Milestone Nodes along the Curve */}
            {timelineNodes.map((node, idx) => {
              const [nx, ny] = quadBezierPoint(node.tNorm, p0, p1, p2);
              const isActive = idx === activePhaseIdx;
              const isPast = idx < activePhaseIdx;
              // Place labels cleanly above arc (odd/center raised slightly, avoiding clock area)
              const labelBelow = idx % 2 === 1 && idx > 0 && idx < timelineNodes.length - 1;
              const labelY = labelBelow ? ny + 15 : ny - 11;
              return (
                <g key={node.index}>
                  {isActive && (
                    <circle
                      cx={nx}
                      cy={ny}
                      r="7.5"
                      fill="rgba(31, 81, 255, 0.32)"
                      stroke={THEME_COLORS.neonBlueBright}
                      strokeWidth="1.4"
                    />
                  )}
                  <circle
                    cx={nx}
                    cy={ny}
                    r={isActive ? 4.0 : 3.0}
                    fill={isActive ? "#ffffff" : isPast ? "#93c5fd" : "#0b1326"}
                    stroke={isActive ? "#ffffff" : isPast ? "#ffffff" : "rgba(148,163,184,0.55)"}
                    strokeWidth="1.4"
                  />
                  <text
                    x={nx}
                    y={labelY}
                    textAnchor="middle"
                    fill={isActive ? "#ffffff" : isPast ? "rgba(226,232,240,0.78)" : "rgba(148,163,184,0.55)"}
                    fontSize={isActive ? "9.2" : "7.6"}
                    fontFamily="monospace"
                    fontWeight={isActive ? "800" : "600"}
                    letterSpacing="0.5"
                  >
                    {node.shortLabel}
                  </text>
                </g>
              );
            })}

            {/* Giant SpaceX Mission Elapsed Time Clock (T+ HH:MM:SS) */}
            <text
              x="280"
              y="91"
              textAnchor="middle"
              fontFamily="monospace"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              <tspan fill="rgba(226, 232, 240, 0.78)" fontSize="15" fontWeight="700">
                T+{" "}
              </tspan>
              <tspan fill="#ffffff" fontSize="26" fontWeight="800" letterSpacing="1.5">
                {formatMissionClock(currentSimTimeS)}
              </tspan>
            </text>
            <text
              x="280"
              y="109"
              textAnchor="middle"
              fill="rgba(147, 197, 253, 0.9)"
              fontSize="8.8"
              fontFamily="monospace"
              fontWeight="700"
              letterSpacing="2.2"
            >
              {getMissionSubtitle(episode?.run_id)}
            </text>
          </svg>
        </div>

        {/* RIGHT WING: G-FORCE Dial + Iconic 9-Engine Falcon 9 Octaweb Ring */}
        <div className="relative z-10 flex shrink-0 flex-col items-center">
          <div className="flex items-center gap-2">
            <BroadcastDial
              label="G-FORCE"
              value={gLoad.toFixed(1)}
              unit="G"
              fraction={gLoad / 6.0}
              accentColor="#ffffff"
            />
            <OctawebEngineRing thrustKn={thrustKn} throttle={throttle} armed={armed} />
          </div>
          <span className="-mt-1 font-mono text-[8.5px] font-bold uppercase tracking-[0.22em] text-slate-300/85">
            OCTAWEB • {thrustKn.toFixed(0)} kN
          </span>
        </div>
      </div>
    </div>
  );
}
