"use client";

import { useMemo } from "react";

import type { MissionStreamMode } from "@/components/arena/BoosterViewport3D";
import { THEME_COLORS } from "@/lib/constants";
import type { AuditEvent, EpisodeSummary, TelemetryFrame } from "@/lib/contracts";
import {
  formatAltitudeDial,
  formatMissionClock,
  formatSpeedDial,
  getActiveMerlinEngines,
} from "@/lib/units";

interface SpaceXBroadcastOverlayProps {
  telemetry: TelemetryFrame | null;
  episode: EpisodeSummary | undefined;
  events: AuditEvent[];
  currentSimTimeS: number;
  totalDurationS: number;
  activeStream?: MissionStreamMode;
  onSelectStream?: (stream: MissionStreamMode) => void;
}

interface TimelineNode {
  index: number;
  shortLabel: string;
  startTimeS: number;
  tNorm: number; // Normalized [0, 1] along the straight horizontal mission timeline
}

/** Convert verbose phase titles into crisp SpaceX webcast milestone labels. */
function toShortMilestoneLabel(rawTitle: string): string {
  const upper = rawTitle.toUpperCase();
  if (upper.includes("STAGE SEP")) return "STAGE SEP";
  if (upper.includes("LIFTOFF")) return "LIFTOFF";
  if (upper.includes("GRAVITY TURN") || upper.includes("ASCENT")) return "MAX-Q";
  if (upper.includes("MVAC") || upper.includes("SES-1")) return "MVAC IGN";
  if (upper.includes("FAIRING")) return "FAIRING SEP";
  if (upper.includes("SECO")) return "SECO-1 300K";
  if (upper.includes("SOLAR")) return "SOLAR WINGS";
  if (upper.includes("SATELLITE")) return "SAT DEPLOY";
  if (upper.includes("BOOSTBACK")) return "BOOSTBACK";
  if (upper.includes("EXOATMOSPHERIC") || upper.includes("COAST")) return "APOGEE COAST";
  if (upper.includes("ENTRY BURN")) return "ENTRY BURN";
  if (upper.includes("GLIDE") || upper.includes("GRID-FIN")) return "AERO GLIDE";
  if (upper.includes("HOVERSLAM") || upper.includes("LANDING BURN")) return "LANDING BURN";
  if ((upper.includes("OCISLY") || upper.includes("ASDS")) && upper.includes("TOUCHDOWN")) {
    return "ASDS-01 DECK";
  }
  if (upper.includes("TOUCHDOWN")) return "LANDING";
  return upper
    .replace(/^#?\d+\.?\s*/, "")
    .split(/\s+/)
    .slice(0, 2)
    .join(" ");
}

function getMissionSubtitle(
  runId: string | undefined,
  activeStream: MissionStreamMode
): string {
  if (!runId) return "FALCON 9 • LZ-1 RTLS";
  if (runId.includes("full_launch")) {
    if (activeStream === "dual") {
      return "DUAL STREAM • STAGE 1 LZ-1 RTLS + STAGE 2 300 KM LEO";
    }
    return activeStream === "stage2"
      ? "STAGE 2 ORBITAL INSERTION • 300 KM LEO SAT DEPLOY"
      : "LC-39A ORBITAL LAUNCH • STAGE 1 LZ-1 RTLS";
  }
  if (runId.includes("asds_ocean")) return "BOOSTER ASDS-01 • ATLANTIC OCEAN";
  if (runId.includes("75km")) return "FALCON 9 RTLS • 75 KM";
  if (runId.includes("10km")) return "SUPERSONIC RTLS • 10 KM";
  if (runId.includes("2_5km")) return "RTLS ASCENT • 2.5 KM";
  return runId.toUpperCase().replace(/_/g, " ");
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
  fraction: number;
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
  const startDeg = 140;
  const totalSweep = 260;
  const endDeg = startDeg + clamped * totalSweep;

  return (
    <div className="relative h-[86px] w-[86px] shrink-0 select-none">
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <circle cx="50" cy="50" r="44" fill="rgba(4, 9, 20, 0.55)" />
        <path
          d={circularArcPath(50, 50, 42, startDeg, startDeg + totalSweep)}
          fill="none"
          stroke="rgba(148, 163, 184, 0.28)"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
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
  engineConfig?: number;
  engineOutIndex?: number | null;
}

/** Iconic SpaceX Falcon 9 9-Engine Octaweb live burn indicator ring synchronized with 3D plumes. */
function OctawebEngineRing({
  thrustKn,
  throttle,
  armed,
  engineConfig,
  engineOutIndex,
}: OctawebEngineRingProps) {
  const burn = getActiveMerlinEngines(thrustKn, throttle, armed, engineConfig, engineOutIndex);
  const ringFrac = burn.activeCount > 0 ? Math.max(0.08, Math.min(1, burn.perEngineThrottle)) : 0;
  const outerAngles = Array.from({ length: 8 }, (_, i) => (i * 45 * Math.PI) / 180);

  return (
    <div className="relative h-[86px] w-[86px] shrink-0 select-none">
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <circle cx="50" cy="50" r="44" fill="rgba(4, 9, 20, 0.58)" />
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

        {outerAngles.map((ang, idx) => {
          const cx = 50 + Math.cos(ang) * 23.5;
          const cy = 50 + Math.sin(ang) * 23.5;
          const lit = burn.outerLit[idx];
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

        <circle
          cx="50"
          cy="50"
          r="7.8"
          fill={burn.centerLit ? "#ffffff" : "rgba(148, 163, 184, 0.16)"}
          stroke={burn.centerLit ? THEME_COLORS.neonBlue : "rgba(148, 163, 184, 0.45)"}
          strokeWidth={burn.centerLit ? "2.0" : "1.1"}
        />
      </svg>
    </div>
  );
}

/** SpaceX Falcon 9 Stage 2 Single-Engine Merlin Vacuum (MVac) & Payload status ring. */
function MvacEngineRing({
  mvacThrottle,
  satDeploy,
  solarDeploy,
}: {
  mvacThrottle: number;
  satDeploy: number;
  solarDeploy: number;
}) {
  const lit = mvacThrottle > 0.02;
  const ringFrac = lit ? Math.max(0.1, Math.min(1, mvacThrottle)) : solarDeploy > 0.05 ? solarDeploy : satDeploy;
  const ringColor = lit ? "#fb923c" : satDeploy > 0.05 ? "#22d3ee" : "#a855f7";

  return (
    <div className="relative h-[86px] w-[86px] shrink-0 select-none">
      <svg viewBox="0 0 100 100" className="h-full w-full">
        <circle cx="50" cy="50" r="44" fill="rgba(4, 9, 20, 0.58)" />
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
            stroke={ringColor}
            strokeWidth="3.6"
            strokeLinecap="round"
          />
        )}
        {satDeploy > 0.05 ? (
          /* Deployed Satellite + 3x5 Cyan Solar Wings icon */
          <g transform="translate(50, 50)">
            <rect x="-32" y="-7" width="19" height="14" rx="2" fill="#06b6d4" stroke="#ffffff" strokeWidth="1.4" />
            <rect x="13" y="-7" width="19" height="14" rx="2" fill="#06b6d4" stroke="#ffffff" strokeWidth="1.4" />
            <line x1="-13" y1="-3" x2="-7" y2="-3" stroke="#cbd5e1" strokeWidth="1.4" />
            <line x1="-13" y1="3" x2="-7" y2="3" stroke="#cbd5e1" strokeWidth="1.4" />
            <line x1="7" y1="-3" x2="13" y2="-3" stroke="#cbd5e1" strokeWidth="1.4" />
            <line x1="7" y1="3" x2="13" y2="3" stroke="#cbd5e1" strokeWidth="1.4" />
            <rect x="-7" y="-10" width="14" height="20" rx="3" fill="#f1f5f9" stroke="#334155" strokeWidth="1.2" />
            <path d="M -9,-12 Q 0,-21 9,-12" fill="none" stroke="#ffffff" strokeWidth="2" />
          </g>
        ) : (
          /* Glowing oversized single MVac niobium bell */
          <g>
            <circle
              cx="50"
              cy="50"
              r="21"
              fill={lit ? "rgba(251, 146, 60, 0.35)" : "rgba(148, 163, 184, 0.12)"}
              stroke={lit ? "#fb923c" : "rgba(148, 163, 184, 0.45)"}
              strokeWidth={lit ? "2.6" : "1.4"}
            />
            <circle
              cx="50"
              cy="50"
              r="11"
              fill={lit ? "#fef08a" : "rgba(148, 163, 184, 0.18)"}
              stroke={lit ? "#ffffff" : "rgba(148, 163, 184, 0.4)"}
              strokeWidth="1.4"
            />
          </g>
        )}
      </svg>
    </div>
  );
}

/**
 * SpaceX Falcon 9 Live Webcast Bottom Broadcast Overlay for the Replay & Flight Plans screen.
 * Displays circular SPEED (`M/S` -> `KM/S`), ALTITUDE (`M` -> `KM`), a straight horizontal
 * mission-phase timeline with all phase labels cleanly above the line, `T+ HH:MM:SS` clock,
 * G-FORCE dial, and synchronized 9-engine Merlin Octaweb / Stage 2 MVac indicator.
 */
export function SpaceXBroadcastOverlay({
  telemetry,
  episode,
  events,
  currentSimTimeS,
  totalDurationS,
  activeStream = "stage1",
  onSelectStream,
}: SpaceXBroadcastOverlayProps) {
  const uStage = telemetry?.upper_stage;
  const isStage2 = activeStream === "stage2" && Boolean(uStage?.present);
  const isDual = activeStream === "dual" && Boolean(uStage?.present);

  const s2SpeedMps = uStage ? Math.hypot(uStage.vx, uStage.vy, uStage.vz) : 0;
  const s2AltM = Math.max(0, uStage?.altitude_m ?? 0);
  const s2SpeedDial = formatSpeedDial(s2SpeedMps);
  const s2AltDial = formatAltitudeDial(s2AltM);

  const vx = isStage2 && uStage ? uStage.vx : (telemetry?.velocity.vx ?? 0);
  const vy = isStage2 && uStage ? uStage.vy : (telemetry?.velocity.vy ?? 0);
  const vz = isStage2 && uStage ? uStage.vz : (telemetry?.velocity.vz ?? 0);
  const totalSpeedMps = Math.hypot(vx, vy, vz);
  const aglM = Math.max(0, isStage2 && uStage ? uStage.altitude_m : (telemetry?.pose.agl_m ?? 0));
  const gLoad = Math.max(
    0,
    isStage2 && uStage ? uStage.g_load : (telemetry?.aerothermal.g_load_axial ?? 1.0)
  );
  const thrustKn = isStage2 && uStage ? 981 * uStage.mvac_throttle : (telemetry?.propulsion.thrust_kn ?? 0);
  const throttle = isStage2 && uStage ? uStage.mvac_throttle : (telemetry?.propulsion.throttle ?? 0);
  const armed =
    (telemetry?.safety.propulsion_armed ?? false) && !(telemetry?.safety.fts_active ?? false);
  const burn = getActiveMerlinEngines(
    thrustKn,
    throttle,
    armed,
    telemetry?.propulsion.engine_config,
    telemetry?.propulsion.engine_out_index
  );

  const speedDial = formatSpeedDial(totalSpeedMps);
  const altDial = formatAltitudeDial(aglM);

  const maxAltRef = isStage2 ? 310_000 : Math.max(2500, (episode?.max_altitude_m ?? 3000) * 1.08);
  const peakMach = episode?.peak_mach ?? 0.6;
  const maxSpdRef = isStage2 ? 7800 : peakMach > 3.0 ? 2500 : peakMach > 0.9 ? 450 : 220;

  const duration = Math.max(1, totalDurationS || episode?.duration_s || 1);
  const progress = Math.max(0, Math.min(1, currentSimTimeS / duration));

  const timelineNodes = useMemo<TimelineNode[]>(() => {
    const rawPhases = events
      .filter((ev) => {
        if (ev.event_type !== "PHASE_TRANSITION") return false;
        const stg = Number(ev.payload.stage ?? 1);
        if (isStage2) return stg === 0 || stg === 2;
        return stg === 0 || stg === 1;
      })
      .map((ev, idx) => ({
        index: Number(ev.payload.phase_index ?? idx + 1),
        shortLabel: toShortMilestoneLabel(String(ev.payload.phase_title ?? ev.message)),
        startTimeS: ev.sim_time_s,
      }));
    if (rawPhases.length === 0) return [];

    const denom = Math.max(1, rawPhases.length - 1);
    return rawPhases.map((p, i) => ({
      ...p,
      tNorm: 0.05 + (i / denom) * 0.90,
    }));
  }, [events, isStage2]);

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

  const lineProgressT = useMemo(() => {
    if (timelineNodes.length < 2) return 0.05 + progress * 0.90;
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

  // Straight horizontal mission timeline geometry (`viewBox="0 0 560 112"`)
  // Positioned cleanly below the top broadcast border so NO label ever protrudes outside.
  const lineStartX = 16;
  const lineEndX = 544;
  const lineSpanX = lineEndX - lineStartX;
  const lineY = 50;
  const headX = lineStartX + lineProgressT * lineSpanX;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 select-none">
      <div
        className="relative flex w-full items-end justify-between gap-2 px-3 pb-2 pt-4"
        style={{
          background:
            "linear-gradient(to top, rgba(2, 6, 16, 0.94) 0%, rgba(3, 8, 22, 0.80) 68%, rgba(2, 6, 16, 0.0) 100%)",
        }}
      >
        {/* Clean SpaceX Straight Broadcast Wing Silhouette (all phase labels sit inside border) */}
        <svg
          viewBox="0 0 1200 126"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          <path
            d="M 0,6 L 226,6 L 260,15 L 940,15 L 974,6 L 1200,6 L 1200,126 L 0,126 Z"
            fill="rgba(4, 10, 24, 0.62)"
          />
          <path
            d="M 0,6 L 226,6 L 260,15 L 940,15 L 974,6 L 1200,6"
            fill="none"
            stroke="rgba(59, 130, 246, 0.42)"
            strokeWidth="1.2"
          />
        </svg>

        {/* LEFT WING: SPEED & ALTITUDE Circular Gauges + STAGE 1 / STAGE 2 Toggle */}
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
              accentColor={isStage2 ? "#e879f9" : THEME_COLORS.neonBlueBright}
            />
          </div>
          <div className="-mt-1 flex items-center gap-2">
            <span
              className={`font-mono text-[8.5px] font-bold uppercase tracking-[0.24em] ${
                isStage2 ? "text-fuchsia-300" : "text-slate-300/85"
              }`}
            >
              {isStage2 ? "STAGE 2 · LEO" : "STAGE 1"}
            </span>
            {onSelectStream && uStage?.present && (
              <button
                type="button"
                onClick={() =>
                  onSelectStream(
                    activeStream === "stage1"
                      ? "stage2"
                      : activeStream === "stage2"
                        ? "dual"
                        : "stage1"
                  )
                }
                className="pointer-events-auto rounded border border-sapphire/65 bg-black/80 px-1.5 py-0.2 font-mono text-[7.5px] font-bold uppercase tracking-wider text-sky-300 transition hover:border-neon hover:bg-neon/30 hover:text-white"
              >
                {isDual ? "⇄ STAGE 1" : isStage2 ? "⇄ DUAL S1+S2" : "⇄ STAGE 2"}
              </button>
            )}
          </div>
        </div>

        {/* CENTER: Straight Horizontal Mission Timeline (All Phases Above) + T+ HH:MM:SS */}
        <div className="relative z-10 flex min-w-0 flex-1 flex-col items-center">
          <svg viewBox="0 0 560 112" className="h-[102px] w-full max-w-[640px] overflow-visible">
            {/* Full straight background timeline track */}
            <line
              x1={lineStartX}
              y1={lineY}
              x2={lineEndX}
              y2={lineY}
              stroke="rgba(226, 232, 240, 0.24)"
              strokeWidth="2.0"
              strokeLinecap="round"
            />

            {/* Illuminated straight progress bar (Neon Blue glow + crisp white core) */}
            <line
              x1={lineStartX}
              y1={lineY}
              x2={headX}
              y2={lineY}
              stroke={THEME_COLORS.neonBlue}
              strokeWidth="5.0"
              strokeOpacity="0.45"
              strokeLinecap="round"
            />
            <line
              x1={lineStartX}
              y1={lineY}
              x2={headX}
              y2={lineY}
              stroke="#ffffff"
              strokeWidth="2.4"
              strokeLinecap="round"
            />

            {/* Live progress cursor */}
            <circle cx={headX} cy={lineY} r="4.0" fill="#ffffff" stroke={THEME_COLORS.neonBlue} strokeWidth="2" />

            {/* Flight Plan Milestone Nodes — ALL labels cleanly positioned ABOVE the straight line */}
            {timelineNodes.map((node, idx) => {
              const nx = lineStartX + node.tNorm * lineSpanX;
              const isActive = idx === activePhaseIdx;
              const isPast = idx < activePhaseIdx;
              // Stagger into two clean upper tiers well inside the broadcast border
              const upperTier = idx % 2 === 1;
              const labelY = upperTier ? 22 : 37;
              return (
                <g key={node.index}>
                  {upperTier && (
                    <line
                      x1={nx}
                      y1={26}
                      x2={nx}
                      y2={lineY - 5}
                      stroke={isActive ? "rgba(147,197,253,0.75)" : "rgba(148,163,184,0.28)"}
                      strokeWidth="1"
                    />
                  )}
                  {isActive && (
                    <circle
                      cx={nx}
                      cy={lineY}
                      r="7.5"
                      fill="rgba(31, 81, 255, 0.34)"
                      stroke={THEME_COLORS.neonBlueBright}
                      strokeWidth="1.4"
                    />
                  )}
                  <circle
                    cx={nx}
                    cy={lineY}
                    r={isActive ? 4.0 : 3.0}
                    fill={isActive ? "#ffffff" : isPast ? "#93c5fd" : "#0b1326"}
                    stroke={isActive ? "#ffffff" : isPast ? "#ffffff" : "rgba(148,163,184,0.55)"}
                    strokeWidth="1.4"
                  />
                  <text
                    x={nx}
                    y={labelY}
                    textAnchor="middle"
                    fill={isActive ? "#ffffff" : isPast ? "rgba(226,232,240,0.78)" : "rgba(148,163,184,0.58)"}
                    fontSize={isActive ? "8.8" : "7.6"}
                    fontFamily="monospace"
                    fontWeight={isActive ? "800" : "600"}
                    letterSpacing="0.45"
                  >
                    {node.shortLabel}
                  </text>
                </g>
              );
            })}

            {/* Giant SpaceX Mission Elapsed Time Clock (T+ HH:MM:SS) */}
            <text
              x="280"
              y="88"
              textAnchor="middle"
              fontFamily="monospace"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              <tspan fill="rgba(226, 232, 240, 0.78)" fontSize="15" fontWeight="700">
                T+{" "}
              </tspan>
              <tspan fill="#ffffff" fontSize="25" fontWeight="800" letterSpacing="1.5">
                {formatMissionClock(currentSimTimeS)}
              </tspan>
            </text>
            <text
              x="280"
              y="105"
              textAnchor="middle"
              fill="rgba(147, 197, 253, 0.9)"
              fontSize="8.8"
              fontFamily="monospace"
              fontWeight="700"
              letterSpacing="2.2"
            >
              {getMissionSubtitle(episode?.run_id, activeStream)}
            </text>
          </svg>
        </div>

        {/* RIGHT WING: Stage 2 Speed+Alt+MVac in DUAL mode, OR G-FORCE + Octaweb/MVac */}
        <div className="relative z-10 flex shrink-0 flex-col items-center">
          <div className="flex items-center gap-2">
            {isDual && uStage ? (
              <>
                <BroadcastDial
                  label="S2 SPEED"
                  value={s2SpeedDial.value}
                  unit={s2SpeedDial.unit}
                  fraction={s2SpeedMps / 7800}
                  accentColor="#ffffff"
                />
                <BroadcastDial
                  label="S2 ALT"
                  value={s2AltDial.value}
                  unit={s2AltDial.unit}
                  fraction={s2AltM / 310_000}
                  accentColor="#e879f9"
                />
                <MvacEngineRing
                  mvacThrottle={uStage.mvac_throttle}
                  satDeploy={uStage.sat_deploy_progress}
                  solarDeploy={uStage.solar_deploy_progress}
                />
              </>
            ) : (
              <>
                <BroadcastDial
                  label="G-FORCE"
                  value={gLoad.toFixed(1)}
                  unit="G"
                  fraction={gLoad / 6.0}
                  accentColor="#ffffff"
                />
                {isStage2 && uStage ? (
                  <MvacEngineRing
                    mvacThrottle={uStage.mvac_throttle}
                    satDeploy={uStage.sat_deploy_progress}
                    solarDeploy={uStage.solar_deploy_progress}
                  />
                ) : (
                  <OctawebEngineRing
                    thrustKn={thrustKn}
                    throttle={throttle}
                    armed={armed}
                    engineConfig={telemetry?.propulsion.engine_config}
                    engineOutIndex={telemetry?.propulsion.engine_out_index}
                  />
                )}
              </>
            )}
          </div>
          <span className="-mt-1 font-mono text-[8.5px] font-bold uppercase tracking-[0.18em] text-slate-300/85 tabular-nums">
            {(isStage2 || isDual) && uStage
              ? uStage.solar_deploy_progress > 0.05
                ? `STAGE 2 • SOLAR ARRAYS ${(uStage.solar_deploy_progress * 100).toFixed(0)}%`
                : uStage.sat_deploy_progress > 0.05
                  ? `STAGE 2 • SAT DEPLOY ${(uStage.sat_deploy_progress * 100).toFixed(0)}%`
                  : uStage.mvac_throttle > 0.02
                    ? `STAGE 2 • 1/1 MVAC ${(981 * uStage.mvac_throttle).toFixed(0)} kN`
                    : uStage.altitude_m > 290_000
                      ? "STAGE 2 • SECO-1 300 KM LEO"
                      : "STAGE 2 • MVAC STANDBY"
              : `${burn.activeCount}/9 MERLIN • ${thrustKn.toFixed(0)} kN`}
          </span>
        </div>
      </div>
    </div>
  );
}
