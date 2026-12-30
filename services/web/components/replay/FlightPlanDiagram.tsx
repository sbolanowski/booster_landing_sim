"use client";

import { useState } from "react";
import { createPortal } from "react-dom";

import type { MissionStreamMode } from "@/components/arena/BoosterViewport3D";
import { THEME_COLORS } from "@/lib/constants";

export interface DiagramPhaseItem {
  index: number;
  title: string;
  summary: string;
  startTimeS: number;
  overrideActive: boolean;
  stage?: number;
}

interface FlightPlanDiagramProps {
  runId: string;
  phases: DiagramPhaseItem[];
  activePhaseIdx: number;
  currentSimTimeS: number;
  totalDurationS: number;
  activeStream?: MissionStreamMode;
  onSelectPhaseTime: (simTimeS: number) => void;
}

type PhaseIconKind =
  | "launch"
  | "ascent"
  | "stage_sep"
  | "flip"
  | "boostback"
  | "grid_fins"
  | "entry_burn"
  | "aero_glide"
  | "landing_burn"
  | "landing_zone"
  | "droneship"
  | "mvac_burn"
  | "fairing_sep"
  | "seco_orbit"
  | "sat_deploy"
  | "solar_deploy";

interface PhaseVisualSpec {
  /** Concise 1–2 word SpaceX phase label shown under carousel icon & callout */
  keyword: string;
  icon: PhaseIconKind;
  /** SVG path segment in 460×220 SpaceX RTLS trajectory canvas */
  arcPath: string;
  /** Miniature booster position (x, y) on the SpaceX RTLS trajectory */
  nodeXY: [number, number];
  /** Angle (deg) of miniature booster on the trajectory (0 = upright) */
  angleDeg: number;
  /** Callout text anchor side & target (x, y) in expanded poster view */
  calloutSide: "left" | "right";
  calloutXY: [number, number];
  isBurn: boolean;
}

const ASCENT_RTLS_SPECS: ReadonlyArray<PhaseVisualSpec> = [
  {
    keyword: "LAUNCH",
    icon: "launch",
    arcPath: "M 66 196 C 67 166, 76 138, 96 116",
    nodeXY: [66, 186],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [108, 184],
    isBurn: true,
  },
  {
    keyword: "ASCENT",
    icon: "ascent",
    arcPath: "M 96 116 C 122 92, 160 76, 204 66",
    nodeXY: [128, 98],
    angleDeg: 52,
    calloutSide: "left",
    calloutXY: [84, 98],
    isBurn: true,
  },
  {
    keyword: "APOGEE",
    icon: "flip",
    arcPath: "M 204 66 C 258 54, 314 50, 336 56",
    nodeXY: [272, 54],
    angleDeg: 74,
    calloutSide: "left",
    calloutXY: [194, 36],
    isBurn: false,
  },
  {
    keyword: "BOOSTBACK",
    icon: "boostback",
    arcPath: "M 336 56 C 354 34, 334 14, 294 22 C 266 28, 246 48, 232 76",
    nodeXY: [324, 26],
    angleDeg: -145,
    calloutSide: "right",
    calloutXY: [364, 24],
    isBurn: true,
  },
  {
    keyword: "GRID FINS",
    icon: "grid_fins",
    arcPath: "M 232 76 C 218 102, 212 126, 210 148",
    nodeXY: [222, 104],
    angleDeg: 14,
    calloutSide: "right",
    calloutXY: [268, 104],
    isBurn: false,
  },
  {
    keyword: "LANDING BURN",
    icon: "landing_burn",
    arcPath: "M 210 148 L 210 186",
    nodeXY: [210, 164],
    angleDeg: -10,
    calloutSide: "right",
    calloutXY: [268, 162],
    isBurn: true,
  },
  {
    keyword: "LZ-1 PAD",
    icon: "landing_zone",
    arcPath: "M 210 186 L 210 202",
    nodeXY: [210, 198],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [268, 198],
    isBurn: false,
  },
];

const FULL_LAUNCH_RTLS_SPECS: ReadonlyArray<PhaseVisualSpec> = [
  {
    keyword: "LC-39A LIFTOFF",
    icon: "launch",
    arcPath: "M 58 198 C 60 168, 70 138, 92 114",
    nodeXY: [58, 186],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [96, 186],
    isBurn: true,
  },
  {
    keyword: "GRAVITY TURN",
    icon: "ascent",
    arcPath: "M 92 114 C 122 88, 160 72, 202 62",
    nodeXY: [124, 95],
    angleDeg: 48,
    calloutSide: "left",
    calloutXY: [88, 95],
    isBurn: true,
  },
  {
    keyword: "STAGE SEP",
    icon: "stage_sep",
    arcPath: "M 202 62 C 254 52, 306 48, 336 52",
    nodeXY: [224, 57],
    angleDeg: 66,
    calloutSide: "left",
    calloutXY: [176, 36],
    isBurn: false,
  },
  {
    keyword: "BOOSTBACK",
    icon: "boostback",
    arcPath: "M 336 52 C 354 30, 334 12, 294 20 C 268 25, 250 38, 236 60",
    nodeXY: [322, 22],
    angleDeg: -145,
    calloutSide: "right",
    calloutXY: [364, 22],
    isBurn: true,
  },
  {
    keyword: "GRID FINS",
    icon: "grid_fins",
    arcPath: "M 236 60 C 222 78, 214 96, 210 112",
    nodeXY: [221, 84],
    angleDeg: 20,
    calloutSide: "right",
    calloutXY: [272, 84],
    isBurn: false,
  },
  {
    keyword: "ENTRY BURN",
    icon: "entry_burn",
    arcPath: "M 210 112 L 210 138",
    nodeXY: [210, 122],
    angleDeg: 6,
    calloutSide: "right",
    calloutXY: [272, 122],
    isBurn: true,
  },
  {
    keyword: "AERO GLIDE",
    icon: "aero_glide",
    arcPath: "M 210 138 L 210 168",
    nodeXY: [210, 156],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [272, 156],
    isBurn: false,
  },
  {
    keyword: "LZ-1 LANDING",
    icon: "landing_zone",
    arcPath: "M 210 168 L 210 202",
    nodeXY: [210, 194],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [272, 194],
    isBurn: true,
  },
];

const FULL_LAUNCH_STAGE2_SPECS: ReadonlyArray<PhaseVisualSpec> = [
  {
    keyword: "LC-39A LIFTOFF",
    icon: "launch",
    arcPath: "M 42 198 C 44 166, 52 136, 70 112",
    nodeXY: [42, 186],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [76, 188],
    isBurn: true,
  },
  {
    keyword: "MAX-Q ASCENT",
    icon: "ascent",
    arcPath: "M 70 112 C 94 86, 126 68, 160 58",
    nodeXY: [94, 92],
    angleDeg: 48,
    calloutSide: "left",
    calloutXY: [62, 90],
    isBurn: true,
  },
  {
    keyword: "STAGE SEP",
    icon: "stage_sep",
    arcPath: "M 160 58 C 186 50, 210 45, 232 42",
    nodeXY: [176, 54],
    angleDeg: 68,
    calloutSide: "left",
    calloutXY: [132, 34],
    isBurn: false,
  },
  {
    keyword: "MVAC IGNITION",
    icon: "mvac_burn",
    arcPath: "M 232 42 C 254 39, 274 37, 294 36",
    nodeXY: [252, 40],
    angleDeg: 78,
    calloutSide: "right",
    calloutXY: [288, 18],
    isBurn: true,
  },
  {
    keyword: "FAIRING SEP",
    icon: "fairing_sep",
    arcPath: "M 294 36 C 314 35, 334 35, 352 36",
    nodeXY: [314, 36],
    angleDeg: 84,
    calloutSide: "left",
    calloutXY: [282, 74],
    isBurn: true,
  },
  {
    keyword: "SECO-1 · 300 KM",
    icon: "seco_orbit",
    arcPath: "M 352 36 C 370 37, 386 40, 400 44",
    nodeXY: [370, 39],
    angleDeg: 92,
    calloutSide: "right",
    calloutXY: [404, 18],
    isBurn: false,
  },
  {
    keyword: "SAT DEPLOY",
    icon: "sat_deploy",
    arcPath: "M 400 44 C 414 48, 424 54, 434 62",
    nodeXY: [414, 52],
    angleDeg: 98,
    calloutSide: "left",
    calloutXY: [360, 92],
    isBurn: false,
  },
  {
    keyword: "SOLAR ARRAYS",
    icon: "solar_deploy",
    arcPath: "M 434 62 C 442 70, 446 80, 448 92",
    nodeXY: [442, 78],
    angleDeg: 102,
    calloutSide: "left",
    calloutXY: [370, 122],
    isBurn: false,
  },
];

const F9_REENTRY_75KM_SPECS: ReadonlyArray<PhaseVisualSpec> = [
  {
    keyword: "STAGE SEP",
    icon: "stage_sep",
    arcPath: "M 196 76 C 244 64, 304 54, 334 54",
    nodeXY: [212, 73],
    angleDeg: 68,
    calloutSide: "left",
    calloutXY: [148, 68],
    isBurn: false,
  },
  {
    keyword: "BOOSTBACK",
    icon: "boostback",
    arcPath: "M 334 54 C 354 32, 334 14, 294 22 C 272 26, 254 40, 240 58",
    nodeXY: [322, 24],
    angleDeg: -145,
    calloutSide: "right",
    calloutXY: [364, 24],
    isBurn: true,
  },
  {
    keyword: "GRID FINS",
    icon: "grid_fins",
    arcPath: "M 240 58 C 224 78, 214 92, 210 104",
    nodeXY: [248, 45],
    angleDeg: 24,
    calloutSide: "left",
    calloutXY: [176, 35],
    isBurn: false,
  },
  {
    keyword: "ENTRY BURN",
    icon: "entry_burn",
    arcPath: "M 210 104 L 210 130",
    nodeXY: [210, 112],
    angleDeg: 6,
    calloutSide: "right",
    calloutXY: [268, 112],
    isBurn: true,
  },
  {
    keyword: "AERO GLIDE",
    icon: "aero_glide",
    arcPath: "M 210 130 L 210 158",
    nodeXY: [210, 142],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [268, 142],
    isBurn: false,
  },
  {
    keyword: "LANDING BURN",
    icon: "landing_burn",
    arcPath: "M 210 158 L 210 186",
    nodeXY: [210, 171],
    angleDeg: -12,
    calloutSide: "right",
    calloutXY: [268, 171],
    isBurn: true,
  },
  {
    keyword: "LZ-1 PAD",
    icon: "landing_zone",
    arcPath: "M 210 186 L 210 202",
    nodeXY: [210, 198],
    angleDeg: 0,
    calloutSide: "right",
    calloutXY: [268, 198],
    isBurn: false,
  },
];

const F9_ASDS_OCEAN_SPECS: ReadonlyArray<PhaseVisualSpec> = [
  {
    keyword: "STAGE SEP",
    icon: "stage_sep",
    arcPath: "M 122 86 C 154 52, 192 34, 224 28",
    nodeXY: [152, 60],
    angleDeg: 52,
    calloutSide: "left",
    calloutXY: [108, 56],
    isBurn: false,
  },
  {
    keyword: "GRID FINS",
    icon: "grid_fins",
    arcPath: "M 224 28 C 272 22, 314 48, 336 96",
    nodeXY: [262, 30],
    angleDeg: -26,
    calloutSide: "right",
    calloutXY: [306, 28],
    isBurn: false,
  },
  {
    keyword: "ENTRY BURN",
    icon: "entry_burn",
    arcPath: "M 336 96 C 344 110, 348 120, 350 130",
    nodeXY: [342, 108],
    angleDeg: -16,
    calloutSide: "left",
    calloutXY: [288, 108],
    isBurn: true,
  },
  {
    keyword: "AERO GLIDE",
    icon: "aero_glide",
    arcPath: "M 350 130 L 352 158",
    nodeXY: [351, 139],
    angleDeg: -6,
    calloutSide: "left",
    calloutXY: [288, 139],
    isBurn: false,
  },
  {
    keyword: "HOVERSLAM",
    icon: "landing_burn",
    arcPath: "M 352 158 L 352 184",
    nodeXY: [352, 168],
    angleDeg: -4,
    calloutSide: "left",
    calloutXY: [288, 168],
    isBurn: true,
  },
  {
    keyword: "ASDS-01 PAD",
    icon: "droneship",
    arcPath: "M 352 184 L 352 200",
    nodeXY: [352, 196],
    angleDeg: 0,
    calloutSide: "left",
    calloutXY: [288, 194],
    isBurn: false,
  },
];

function formatShortTime(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `T+${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

/** Crisp SpaceX monochrome + Neon Blue technical phase icon for the 3-card carousel. */
function PhaseCarouselIcon({
  kind,
  active,
}: {
  kind: PhaseIconKind;
  active: boolean;
}) {
  const bodyStroke = active ? "#ffffff" : "#cbd5e1";
  const bodyFill = active ? "#e2e8f0" : "#94a3b8";
  const interstageFill = active ? THEME_COLORS.neonBlue : "#334155";
  const accent = active ? "#60a5fa" : "#64748b";
  const flame = active ? "#38bdf8" : "#94a3b8";

  const showFinsOut =
    kind === "grid_fins" ||
    kind === "entry_burn" ||
    kind === "aero_glide" ||
    kind === "landing_burn" ||
    kind === "landing_zone" ||
    kind === "droneship";
  const showLegsOut = kind === "landing_burn" || kind === "landing_zone" || kind === "droneship";
  const showPlume =
    kind === "launch" ||
    kind === "ascent" ||
    kind === "boostback" ||
    kind === "entry_burn" ||
    kind === "landing_burn";

  const rotDeg =
    kind === "ascent"
      ? 36
      : kind === "stage_sep"
        ? 56
        : kind === "flip"
          ? -48
          : kind === "boostback"
            ? -138
            : kind === "grid_fins"
              ? 18
              : kind === "landing_burn"
                ? -11
                : 0;

  return (
    <svg viewBox="0 0 64 56" className={active ? "h-12 w-14" : "h-10 w-12"}>
      {/* Launch exhaust cloud + dotted pad ring */}
      {kind === "launch" && (
        <g>
          <ellipse
            cx="32"
            cy="49"
            rx="22"
            ry="3.6"
            fill="none"
            stroke={accent}
            strokeWidth="1"
            strokeDasharray="1.8 2"
          />
          <path
            d="M 18 48 C 18 42, 24 41, 28 42 C 30 38, 34 38, 36 42 C 40 41, 46 42, 46 48 Z"
            fill={active ? "rgba(96,165,250,0.28)" : "rgba(148,163,184,0.22)"}
          />
        </g>
      )}

      {/* Dotted circular LZ-1 landing zone ellipse */}
      {kind === "landing_zone" && (
        <ellipse
          cx="32"
          cy="47.5"
          rx="22"
          ry="4"
          fill="none"
          stroke={active ? "#60a5fa" : "#94a3b8"}
          strokeWidth={active ? "1.3" : "1"}
          strokeDasharray="2 2"
        />
      )}

      {/* Floating ASDS Droneship hull + ocean wave ripples */}
      {kind === "droneship" && (
        <g>
          <path
            d="M 10 47 L 14 51 L 50 51 L 54 47 Z"
            fill={active ? "rgba(31,81,255,0.35)" : "rgba(148,163,184,0.25)"}
            stroke={active ? "#38bdf8" : "#94a3b8"}
            strokeWidth={active ? "1.2" : "0.95"}
          />
          <path
            d="M 6 53 Q 18 50.5 32 53 T 58 53"
            fill="none"
            stroke={active ? "#38bdf8" : "#64748b"}
            strokeWidth="1"
            opacity="0.8"
          />
        </g>
      )}

      {/* Iconic SpaceX parabolic Entry Burn bow-shock U-curve */}
      {kind === "entry_burn" && (
        <g fill="none" stroke={accent} strokeLinecap="round">
          <path d="M 16 18 C 18 44, 24 50, 32 50 C 40 50, 46 44, 48 18" strokeWidth="1.3" />
          <path
            d="M 21 30 C 23 44, 27 47, 32 47 C 37 47, 41 44, 43 30"
            strokeWidth="0.9"
            opacity="0.65"
          />
        </g>
      )}

      {/* Circular flip / stage-sep rotation arrow */}
      {(kind === "flip" || kind === "stage_sep") && (
        <g fill="none" stroke={accent} strokeWidth="1.15">
          <path d="M 17 18 A 17 17 0 1 1 20 40" strokeDasharray={kind === "stage_sep" ? "2.5 2" : undefined} />
          <polygon points="15,19 20,16 19,22" fill={accent} stroke="none" />
        </g>
      )}

      {/* Grid-fin unfolding outward indicator ticks */}
      {kind === "grid_fins" && (
        <g stroke={accent} strokeWidth="1.1" fill="none">
          <path d="M 21 15 L 15 13" />
          <path d="M 43 19 L 49 17" />
        </g>
      )}

      {/* Aerodynamic vertical trajectory line */}
      {kind === "aero_glide" && (
        <line
          x1="32"
          y1="4"
          x2="32"
          y2="52"
          stroke={accent}
          strokeWidth="0.9"
          strokeDasharray="3 3"
          opacity="0.55"
        />
      )}

      {/* Stage 2 Orbital Milestones: MVac, Fairing Split, SECO-1 300 km, Satellite & Solar Arrays */}
      {(kind === "fairing_sep" || kind === "sat_deploy" || kind === "solar_deploy") ? (
        <g transform="translate(32, 28)">
          {kind === "fairing_sep" && (
            <g>
              {/* Two composite fairing clamshell halves peeling away */}
              <path
                d="M -18,-10 Q -22,-22 -10,-24 L -10,-4 Z"
                fill="none"
                stroke={active ? "#e879f9" : "#cbd5e1"}
                strokeWidth="1.4"
              />
              <path
                d="M 18,-10 Q 22,-22 10,-24 L 10,-4 Z"
                fill="none"
                stroke={active ? "#e879f9" : "#cbd5e1"}
                strokeWidth="1.4"
              />
              {/* Exposed satellite bus atop Stage 2 */}
              <rect x="-3.5" y="-12" width="7" height="10" rx="1.2" fill={bodyFill} stroke={bodyStroke} strokeWidth="0.8" />
              <rect x="-4" y="0" width="8" height="14" rx="0.8" fill={bodyFill} stroke={bodyStroke} strokeWidth="0.8" />
              <path d="M -3,15 Q 0,24 3,15 Z" fill={flame} opacity="0.85" />
            </g>
          )}
          {(kind === "sat_deploy" || kind === "solar_deploy") && (
            <g>
              {/* Twin cyan 3x5 solar array wings (folded vs unfolded!) */}
              {kind === "solar_deploy" ? (
                <>
                  <rect x="-26" y="-5" width="14" height="10" rx="1.2" fill="#06b6d4" stroke="#ffffff" strokeWidth="1.1" />
                  <rect x="12" y="-5" width="14" height="10" rx="1.2" fill="#06b6d4" stroke="#ffffff" strokeWidth="1.1" />
                  <line x1="-12" y1="-2" x2="-6" y2="-2" stroke="#cbd5e1" strokeWidth="1.1" />
                  <line x1="-12" y1="2" x2="-6" y2="2" stroke="#cbd5e1" strokeWidth="1.1" />
                  <line x1="6" y1="-2" x2="12" y2="-2" stroke="#cbd5e1" strokeWidth="1.1" />
                  <line x1="6" y1="2" x2="12" y2="2" stroke="#cbd5e1" strokeWidth="1.1" />
                </>
              ) : (
                <>
                  <rect x="-9" y="-6" width="3" height="12" rx="0.8" fill="#06b6d4" stroke="#ffffff" strokeWidth="0.8" />
                  <rect x="6" y="-6" width="3" height="12" rx="0.8" fill="#06b6d4" stroke="#ffffff" strokeWidth="0.8" />
                  {/* Forward separation motion arrow */}
                  <path d="M 0,14 L 0,22" stroke={accent} strokeWidth="1.2" strokeDasharray="2 2" />
                </>
              )}
              {/* White/Black octagonal bus + parabolic tripod dish */}
              <rect x="-5.5" y="-7" width="11" height="13" rx="2" fill={bodyFill} stroke={bodyStroke} strokeWidth="1" />
              <rect x="-5" y="4" width="10" height="4" rx="1" fill="#1e293b" />
              <path d="M -7,-9 Q 0,-18 7,-9" fill="none" stroke={active ? "#ffffff" : "#cbd5e1"} strokeWidth="1.6" />
              <circle cx="0" cy="-14" r="1.4" fill={active ? "#22d3ee" : "#94a3b8"} />
            </g>
          )}
        </g>
      ) : (
      /* Booster silhouette */
      <g transform={`translate(32, ${kind === "launch" ? 24 : 27}) rotate(${rotDeg})`}>
        {/* White main propellant tank */}
        <rect
          x="-2.4"
          y="-15"
          width="4.8"
          height="27"
          rx="0.8"
          fill={bodyFill}
          stroke={bodyStroke}
          strokeWidth="0.7"
        />
        {/* Black/Blue carbon interstage */}
        <rect x="-2.5" y="-15" width="5" height="5" fill={interstageFill} />
        {/* Octaweb base */}
        <rect x="-2.5" y="9" width="5" height="3.2" fill={interstageFill} />

        {/* Cast-titanium grid fins (deployed vs stowed) */}
        {showFinsOut ? (
          <g stroke={active ? "#93c5fd" : "#cbd5e1"} strokeWidth="1.45">
            <line x1="-2.5" y1="-10.5" x2="-6.4" y2="-10.5" />
            <line x1="2.5" y1="-10.5" x2="6.4" y2="-10.5" />
          </g>
        ) : (
          <g stroke={accent} strokeWidth="1">
            <line x1="-3.1" y1="-10.5" x2="-3.1" y2="-6.5" />
            <line x1="3.1" y1="-10.5" x2="3.1" y2="-6.5" />
          </g>
        )}

        {/* Landing legs (deployed A-frames vs stowed) */}
        {showLegsOut && (
          <g stroke={bodyStroke} strokeWidth="1.2">
            <line x1="-2.3" y1="8.5" x2="-8.2" y2="18.5" />
            <line x1="2.3" y1="8.5" x2="8.2" y2="18.5" />
          </g>
        )}

        {/* Merlin / MVac exhaust plume */}
        {(showPlume || kind === "mvac_burn") && (
          <path
            d={kind === "mvac_burn" ? "M -2.6,12.5 Q 0,27 2.6,12.5 Z" : "M -1.8,12.5 Q 0,24 1.8,12.5 Z"}
            fill={kind === "mvac_burn" ? "#fb923c" : flame}
            opacity={active ? "0.95" : "0.65"}
          />
        )}
      </g>
      )}
    </svg>
  );
}

/** Miniature Falcon 9 silhouette placed directly along the SpaceX trajectory curve. */
function TrajectoryMiniRocket({
  x,
  y,
  angleDeg,
  isBurn,
  isActive,
  isPast,
  icon,
}: {
  x: number;
  y: number;
  angleDeg: number;
  isBurn: boolean;
  isActive: boolean;
  isPast: boolean;
  icon: PhaseIconKind;
}) {
  const hullFill = isActive ? "#ffffff" : isPast ? "#cbd5e1" : "#64748b";
  const accentFill = isActive ? THEME_COLORS.neonBlue : isPast ? "#475569" : "#1e293b";
  const showFins =
    icon === "grid_fins" ||
    icon === "entry_burn" ||
    icon === "aero_glide" ||
    icon === "landing_burn" ||
    icon === "landing_zone" ||
    icon === "droneship";
  const showLegs = icon === "landing_burn" || icon === "landing_zone" || icon === "droneship";

  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Entry burn bow-shock parabolic U-curve */}
      {icon === "entry_burn" && (
        <g fill="none" stroke={isActive ? "#60a5fa" : "#64748b"} strokeLinecap="round">
          <path d="M -14 -12 C -12 12, -7 18, 0 18 C 7 18, 12 12, 14 -12" strokeWidth={isActive ? "1.4" : "0.95"} />
          <path d="M -10 -4 C -8 10, -4 14, 0 14 C 4 14, 8 10, 10 -4" strokeWidth="0.8" opacity="0.65" />
        </g>
      )}

      {/* Circular flip arrow around stage-sep / apogee flip */}
      {(icon === "flip" || icon === "stage_sep") && (
        <g fill="none" stroke={isActive ? "#60a5fa" : "#64748b"} strokeWidth="0.9">
          <path d="M -10 -9 A 12 12 0 1 1 8 10" strokeDasharray="2 1.5" />
        </g>
      )}

      {(icon === "sat_deploy" || icon === "solar_deploy") ? (
        <g>
          {icon === "solar_deploy" && (
            <>
              <rect x="-11" y="-2.2" width="6.5" height="4.4" rx="0.6" fill="#06b6d4" stroke={hullFill} strokeWidth="0.6" />
              <rect x="4.5" y="-2.2" width="6.5" height="4.4" rx="0.6" fill="#06b6d4" stroke={hullFill} strokeWidth="0.6" />
            </>
          )}
          <rect x="-3.2" y="-3.8" width="6.4" height="7.6" rx="1.2" fill={hullFill} />
          <path d="M -4,-5 Q 0,-9 4,-5" fill="none" stroke={isActive ? "#22d3ee" : hullFill} strokeWidth="1" />
        </g>
      ) : (
      <g transform={`rotate(${angleDeg})`}>
        <rect x="-1.7" y="-9.5" width="3.4" height="17" rx="0.6" fill={hullFill} />
        <rect x="-1.8" y="-9.5" width="3.6" height="3.2" fill={accentFill} />
        {icon === "fairing_sep" && (
          <g fill="none" stroke={isActive ? "#e879f9" : hullFill} strokeWidth="1">
            <path d="M -7,-13 Q -10,-6 -6,-2" />
            <path d="M 7,-13 Q 10,-6 6,-2" />
          </g>
        )}
        {showFins && (
          <g stroke={isActive ? "#60a5fa" : hullFill} strokeWidth="1.1">
            <line x1="-1.8" y1="-6.6" x2="-4.6" y2="-6.6" />
            <line x1="1.8" y1="-6.6" x2="4.6" y2="-6.6" />
          </g>
        )}
        {showLegs && (
          <g stroke={hullFill} strokeWidth="0.95">
            <line x1="-1.6" y1="5" x2="-5.4" y2="11" />
            <line x1="1.6" y1="5" x2="5.4" y2="11" />
          </g>
        )}
        {isBurn && (
          <path
            d="M -1.3,7.8 Q 0,15.5 1.3,7.8 Z"
            fill={icon === "mvac_burn" ? "#fb923c" : isActive ? "#38bdf8" : "#94a3b8"}
          />
        )}
      </g>
      )}
    </g>
  );
}

/**
 * Clean SpaceX Falcon 9 RTLS Flight-Plan Diagram paired with a 3-card Phase Carousel
 * (Previous | Active in Neon Blue | Next) with 1–2 keyword captions and timestamps.
 */
export function FlightPlanDiagram({
  runId,
  phases,
  activePhaseIdx,
  currentSimTimeS,
  totalDurationS,
  activeStream = "stage1",
  onSelectPhaseTime,
}: FlightPlanDiagramProps) {
  const [expandedModal, setExpandedModal] = useState(false);

  const isAsds = runId === "demo_f9_asds_ocean_70km";
  const is75km = runId === "demo_f9_reentry_75km";
  const isFullLaunch = runId === "demo_f9_full_launch_rtls";
  const isStage2OrbitalView = isFullLaunch && activeStream === "stage2";
  const baseSpecs = isStage2OrbitalView
    ? FULL_LAUNCH_STAGE2_SPECS
    : isFullLaunch
      ? FULL_LAUNCH_RTLS_SPECS
      : isAsds
        ? F9_ASDS_OCEAN_SPECS
        : is75km
          ? F9_REENTRY_75KM_SPECS
          : ASCENT_RTLS_SPECS;

  const count = Math.min(baseSpecs.length, Math.max(phases.length, baseSpecs.length));
  const items = Array.from({ length: count }).map((_, idx) => {
    const ph = phases[idx];
    const spec = baseSpecs[idx % baseSpecs.length];
    const fallbackStart = (idx / count) * Math.max(1, totalDurationS);
    return {
      idx,
      numLabel: String(ph?.index ?? idx + 1).padStart(2, "0"),
      startTimeS: ph?.startTimeS ?? fallbackStart,
      title: ph?.title ?? spec.keyword,
      spec,
    };
  });

  const safeActiveIdx = Math.max(0, Math.min(items.length - 1, activePhaseIdx));
  const prevItem = safeActiveIdx > 0 ? items[safeActiveIdx - 1] : null;
  const currItem = items[safeActiveIdx] ?? items[0];
  const nextItem = safeActiveIdx < items.length - 1 ? items[safeActiveIdx + 1] : null;

  const renderTrajectorySvg = (isLarge: boolean) => (
    <svg
      viewBox="0 0 460 220"
      className={`w-full select-none rounded-lg border border-sapphire/35 bg-[#02040a] ${
        isLarge ? "max-h-[76vh]" : "h-[146px]"
      }`}
    >
      <defs>
        <filter id={`f9Glow-${isLarge ? "lg" : "sm"}`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="2.8" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="460" height="220" fill="#02040a" />

      {/* Launch Pad dotted ellipse & exhaust cloud (centered under launch column) */}
      <g
        transform={`translate(${isStage2OrbitalView ? -24 : isFullLaunch ? -8 : 0}, 0)`}
        opacity={is75km || isAsds ? 0.35 : 0.9}
      >
        <ellipse
          cx="66"
          cy="202"
          rx="26"
          ry="4.2"
          fill="none"
          stroke="#94a3b8"
          strokeWidth="0.95"
          strokeDasharray="1.8 2"
        />
        <path
          d="M 48 201 C 48 194, 55 193, 60 194 C 63 190, 69 190, 72 194 C 77 193, 84 194, 84 201 Z"
          fill="rgba(148,163,184,0.28)"
        />
      </g>

      {/* For Full Orbital Launch: subtle dashed secondary branch (Stage 2 orbit OR Stage 1 RTLS return) */}
      {isFullLaunch && !isStage2OrbitalView && (
        <g fill="none" stroke="rgba(232, 121, 249, 0.38)" strokeWidth="1.0" strokeDasharray="2.5 3">
          <path d="M 224 57 C 288 46, 360 44, 440 58" />
        </g>
      )}
      {isStage2OrbitalView && (
        <g>
          {/* Faint curved Earth horizon below the 300 km LEO orbital arc */}
          <path
            d="M 10 218 Q 230 164 452 218"
            fill="none"
            stroke="rgba(56, 189, 248, 0.38)"
            strokeWidth="1.4"
          />
          {/* Faint ghosted Stage 1 RTLS return path dropping back to LZ-1 */}
          <path
            d="M 176 54 C 218 46, 206 24, 178 36 C 154 50, 142 118, 140 200"
            fill="none"
            stroke="rgba(148, 163, 184, 0.28)"
            strokeWidth="0.95"
            strokeDasharray="2.5 3"
          />
        </g>
      )}

      {/* For 75 km RTLS Reentry: faint dashed pre-separation ascent curve + upper stage branch */}
      {is75km && (
        <g fill="none" stroke="rgba(148,163,184,0.26)" strokeWidth="1" strokeDasharray="3 3">
          <path d="M 66 196 C 68 152, 92 114, 134 96 C 158 86, 178 80, 196 76" />
          <path d="M 244 64 L 408 32" strokeDasharray="2 3" opacity="0.65" />
        </g>
      )}

      {/* For ASDS Ocean Droneship Landing: faint dashed KSC ascent arc + Atlantic sea horizon + floating barge */}
      {isAsds ? (
        <g>
          <path
            d="M 66 196 C 72 152, 92 116, 122 86"
            fill="none"
            stroke="rgba(148,163,184,0.26)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <path
            d="M 152 60 L 310 14"
            fill="none"
            stroke="rgba(148,163,184,0.22)"
            strokeWidth="0.9"
            strokeDasharray="2 3"
          />
          {/* Subtle Atlantic Ocean wave horizon cleanly below ASDS-01 PAD timestamp */}
          <path
            d="M 150 212 Q 225 208 300 212 T 448 212"
            fill="none"
            stroke="rgba(56, 189, 248, 0.32)"
            strokeWidth="1"
          />
          {/* ASDS OCISLY Floating Droneship Hull */}
          <path
            d="M 326 203 L 332 208 L 372 208 L 378 203 Z"
            fill={safeActiveIdx === items.length - 1 ? "rgba(31,81,255,0.42)" : "rgba(56,189,248,0.16)"}
            stroke={safeActiveIdx === items.length - 1 ? "#38bdf8" : "#94a3b8"}
            strokeWidth={safeActiveIdx === items.length - 1 ? "1.4" : "1"}
          />
        </g>
      ) : isStage2OrbitalView ? (
        /* Subtle ghosted LZ-1 marker beneath Stage 1 RTLS return + 300 km LEO orbit annotation */
        <g>
          <ellipse
            cx="140"
            cy="201"
            rx="15"
            ry="2.6"
            fill="none"
            stroke="rgba(148, 163, 184, 0.35)"
            strokeWidth="0.85"
            strokeDasharray="2 2"
          />
          <text
            x="446"
            y="194"
            textAnchor="end"
            fill="rgba(56, 189, 248, 0.55)"
            fontSize="7"
            fontFamily="monospace"
            fontWeight="700"
          >
            300 KM LEO
          </text>
        </g>
      ) : (
        /* Subtle dotted LZ-1 Landing Zone ellipse (center-bottom) */
        <ellipse
          cx="210"
          cy="205"
          rx="30"
          ry="4.6"
          fill="none"
          stroke={safeActiveIdx === items.length - 1 ? THEME_COLORS.neonBlue : "#94a3b8"}
          strokeWidth={safeActiveIdx === items.length - 1 ? "1.35" : "0.95"}
          strokeDasharray="2 2"
        />
      )}

      {/* Base continuous trajectory segments + active Neon Blue illuminated arc */}
      {items.map((item) => {
        const isActive = item.idx === safeActiveIdx;
        const isPast = item.idx < safeActiveIdx;
        return (
          <g
            key={`seg-${item.idx}`}
            onClick={() => onSelectPhaseTime(item.startTimeS)}
            className="cursor-pointer"
          >
            {isActive && (
              <path
                d={item.spec.arcPath}
                fill="none"
                stroke={THEME_COLORS.neonBlue}
                strokeWidth="5.2"
                strokeOpacity="0.42"
                strokeLinecap="round"
                filter={`url(#f9Glow-${isLarge ? "lg" : "sm"})`}
              />
            )}
            <path
              d={item.spec.arcPath}
              fill="none"
              stroke={
                isActive
                  ? "#60a5fa"
                  : isPast
                    ? "rgba(226, 232, 240, 0.72)"
                    : "rgba(148, 163, 184, 0.34)"
              }
              strokeWidth={isActive ? "2.1" : "1.1"}
              strokeLinecap="round"
              strokeDasharray={item.spec.isBurn || isActive ? undefined : "3.5 2.5"}
            />
          </g>
        );
      })}

      {/* Miniature SpaceX Rockets + Dashed Callouts (all labels in Large modal, active label in compact view) */}
      {items.map((item) => {
        const isActive = item.idx === safeActiveIdx;
        const isPast = item.idx < safeActiveIdx;
        const [nx, ny] = item.spec.nodeXY;
        const [cx, cy] = item.spec.calloutXY;
        const showLabel = isLarge || isActive;

        return (
          <g
            key={`node-${item.idx}`}
            onClick={() => onSelectPhaseTime(item.startTimeS)}
            className="cursor-pointer"
          >
            {isActive && (
              <circle
                cx={nx}
                cy={ny}
                r="13"
                fill="rgba(31, 81, 255, 0.20)"
                stroke={THEME_COLORS.neonBlue}
                strokeWidth="1"
                strokeOpacity="0.7"
              />
            )}
            <TrajectoryMiniRocket
              x={nx}
              y={ny}
              angleDeg={item.spec.angleDeg}
              isBurn={item.spec.isBurn}
              isActive={isActive}
              isPast={isPast}
              icon={item.spec.icon}
            />

            {showLabel && (
              <g>
                <line
                  x1={item.spec.calloutSide === "right" ? nx + 14 : nx - 14}
                  y1={ny}
                  x2={item.spec.calloutSide === "right" ? cx - 4 : cx + 4}
                  y2={cy}
                  stroke={isActive ? "#60a5fa" : "rgba(148, 163, 184, 0.45)"}
                  strokeWidth={isActive ? "1" : "0.75"}
                  strokeDasharray="2 2"
                />
                <text
                  x={cx}
                  y={cy - 1}
                  textAnchor={item.spec.calloutSide === "right" ? "start" : "end"}
                  fill={isActive ? "#ffffff" : isPast ? "#cbd5e1" : "#94a3b8"}
                  fontSize={isLarge ? "8.5" : "8.8"}
                  fontFamily="ui-sans-serif, system-ui, sans-serif"
                  fontWeight={isActive ? "800" : "600"}
                  letterSpacing="0.8"
                >
                  {item.spec.keyword}
                </text>
                {isLarge && (
                  <text
                    x={cx}
                    y={cy + 9}
                    textAnchor={item.spec.calloutSide === "right" ? "start" : "end"}
                    fill={isActive ? "#93c5fd" : "#64748b"}
                    fontSize="7.4"
                    fontFamily="monospace"
                    fontWeight="700"
                  >
                    {formatShortTime(item.startTimeS)}
                  </text>
                )}
              </g>
            )}
          </g>
        );
      })}

      {/* Minimal top-left live MET badge (keeps right Boostback callout 100% clear) */}
      <text
        x="14"
        y="18"
        textAnchor="start"
        fill="#60a5fa"
        fontSize="8.5"
        fontFamily="monospace"
        fontWeight="700"
      >
        MET {formatShortTime(currentSimTimeS)}
      </text>
    </svg>
  );

  return (
    <div className="flex flex-col gap-1.5">
      {/* 1. Iconic SpaceX Falcon 9 RTLS Trajectory Schematic */}
      <div className="relative">
        {renderTrajectorySvg(false)}
        <button
          type="button"
          onClick={() => setExpandedModal(true)}
          title="Expand full SpaceX trajectory diagram"
          className="absolute bottom-1.5 right-1.5 rounded border border-sapphire/55 bg-black/85 px-1.5 py-0.5 font-mono text-[8.5px] font-bold text-neon-bright hover:border-neon hover:bg-sapphire/30 hover:text-white"
        >
          ⤢ Expand
        </button>
      </div>

      {/* 2. 3-Card Phase Carousel: Previous | ACTIVE (Neon Blue) | Next */}
      <div className="grid grid-cols-3 gap-1.5">
        {/* PREVIOUS Phase Card */}
        {prevItem ? (
          <button
            type="button"
            onClick={() => onSelectPhaseTime(prevItem.startTimeS)}
            title={`Jump back to ${prevItem.title}`}
            className="flex flex-col items-center justify-between rounded-lg border border-sapphire/30 bg-[#050a14] px-1.5 py-1.5 text-center opacity-70 transition hover:border-sapphire/70 hover:opacity-100"
          >
            <span className="font-mono text-[7.5px] font-bold uppercase tracking-widest text-slate-500">
              Prev
            </span>
            <PhaseCarouselIcon kind={prevItem.spec.icon} active={false} />
            <span className="mt-0.5 line-clamp-1 text-[9px] font-bold uppercase tracking-wider text-slate-300">
              {prevItem.spec.keyword}
            </span>
            <span className="font-mono text-[8.5px] tabular-nums text-slate-400">
              {formatShortTime(prevItem.startTimeS)}
            </span>
          </button>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-sapphire/20 bg-[#04070f]/60 px-1.5 py-1.5 text-center opacity-45">
            <span className="font-mono text-[7.5px] font-bold uppercase tracking-widest text-slate-500">
              Start
            </span>
            <span className="mt-1 font-mono text-[8.5px] text-slate-500">T+00:00</span>
          </div>
        )}

        {/* ACTIVE Phase Card (Highlighted in Neon Blue) */}
        {currItem && (
          <button
            type="button"
            onClick={() => onSelectPhaseTime(currItem.startTimeS)}
            title={currItem.title}
            className="flex flex-col items-center justify-between rounded-lg border border-neon bg-sapphire/25 px-1.5 py-1.5 text-center shadow-[0_0_16px_rgba(31,81,255,0.4)] transition"
          >
            <span className="font-mono text-[7.5px] font-extrabold uppercase tracking-widest text-neon-bright">
              Now • {currItem.numLabel}
            </span>
            <PhaseCarouselIcon kind={currItem.spec.icon} active />
            <span className="mt-0.5 line-clamp-1 text-[9.5px] font-extrabold uppercase tracking-wider text-white">
              {currItem.spec.keyword}
            </span>
            <span className="font-mono text-[9px] font-bold tabular-nums text-sky-300">
              {formatShortTime(currItem.startTimeS)}
            </span>
          </button>
        )}

        {/* NEXT Phase Card */}
        {nextItem ? (
          <button
            type="button"
            onClick={() => onSelectPhaseTime(nextItem.startTimeS)}
            title={`Jump forward to ${nextItem.title}`}
            className="flex flex-col items-center justify-between rounded-lg border border-sapphire/30 bg-[#050a14] px-1.5 py-1.5 text-center opacity-70 transition hover:border-sapphire/70 hover:opacity-100"
          >
            <span className="font-mono text-[7.5px] font-bold uppercase tracking-widest text-slate-500">
              Next
            </span>
            <PhaseCarouselIcon kind={nextItem.spec.icon} active={false} />
            <span className="mt-0.5 line-clamp-1 text-[9px] font-bold uppercase tracking-wider text-slate-300">
              {nextItem.spec.keyword}
            </span>
            <span className="font-mono text-[8.5px] tabular-nums text-slate-400">
              {formatShortTime(nextItem.startTimeS)}
            </span>
          </button>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-emerald-500/30 bg-emerald-950/15 px-1.5 py-1.5 text-center opacity-70">
            <span className="font-mono text-[7.5px] font-bold uppercase tracking-widest text-emerald-400">
              Complete
            </span>
            <span className="mt-1 font-mono text-[8.5px] text-emerald-300/80">
              {formatShortTime(totalDurationS)}
            </span>
          </div>
        )}
      </div>

      {/* 3. Compact Phase Index Dot Scrubber */}
      <div className="flex items-center justify-center gap-1 pt-0.5">
        {items.map((item) => {
          const isActive = item.idx === safeActiveIdx;
          const isPast = item.idx < safeActiveIdx;
          return (
            <button
              key={`dot-${item.idx}`}
              type="button"
              onClick={() => onSelectPhaseTime(item.startTimeS)}
              title={`${item.numLabel} ${item.spec.keyword} (${formatShortTime(item.startTimeS)})`}
              className={`h-1.5 rounded-full transition-all ${
                isActive
                  ? "w-5 bg-neon shadow-[0_0_8px_rgba(31,81,255,0.8)]"
                  : isPast
                    ? "w-2 bg-sapphire/80 hover:bg-neon-bright"
                    : "w-1.5 bg-slate-700 hover:bg-slate-400"
              }`}
            />
          );
        })}
      </div>

      {/* Fullscreen Mission Control Diagram Modal rendered via portal above all transformed panels */}
      {expandedModal &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
            onClick={() => setExpandedModal(false)}
          >
            <div
              className="relative w-full max-w-4xl rounded-xl border border-neon/60 bg-[#02040a] p-4 shadow-[0_0_40px_rgba(31,81,255,0.35)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="font-mono text-xs font-bold uppercase tracking-widest text-neon-bright">
                  {isStage2OrbitalView
                    ? "Falcon 9 Stage 2 · 300 km LEO Orbital Insertion & Satellite Deployment (Click any phase to seek)"
                    : isFullLaunch
                      ? "Falcon 9 Full Orbital Launch & RTLS — LC-39A to LZ-1 (Click any phase to seek)"
                      : isAsds
                        ? "Autonomous Ocean Recovery Profile — ASDS-01 (Click any phase to seek)"
                        : "Falcon 9 RTLS Flight Profile (Click any phase to seek)"}
                </span>
                <button
                  type="button"
                  onClick={() => setExpandedModal(false)}
                  className="rounded border border-sapphire/60 bg-cockpit-panel px-2.5 py-1 font-mono text-xs font-bold text-white hover:border-neon hover:bg-sapphire/40"
                >
                  ✕ Close
                </button>
              </div>
              {renderTrajectorySvg(true)}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
