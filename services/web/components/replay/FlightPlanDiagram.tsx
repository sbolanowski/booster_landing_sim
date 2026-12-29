"use client";

import { useState } from "react";

import { THEME_COLORS } from "@/lib/constants";

export interface DiagramPhaseItem {
  index: number;
  title: string;
  summary: string;
  startTimeS: number;
  overrideActive: boolean;
}

interface FlightPlanDiagramProps {
  runId: string;
  phases: DiagramPhaseItem[];
  activePhaseIdx: number;
  currentSimTimeS: number;
  totalDurationS: number;
  onSelectPhaseTime: (simTimeS: number) => void;
}

interface PhaseVisualSpec {
  shortTop: string;
  shortBot: string;
  /** SVG cubic/quadratic path segment in [0..780, 0..235] upper trajectory schematic */
  arcPath: string;
  /** Milestone node (x, y) at start/mid of segment */
  nodeXY: [number, number];
  /** Label offset (dx, dy) relative to nodeXY */
  labelOffset: [number, number];
  /** True for powered Merlin burn segments, false for dashed ballistic/glide coast */
  isBurn: boolean;
  /** Booster silhouette rotation in degrees (0 = vertical upright, + = right/East, - = left/West) */
  boosterAngleDeg: number;
  hasPlume: boolean;
  hasBowShock?: boolean;
  hasFlipArrows?: boolean;
  legsDeployed?: boolean;
  onPadGround?: boolean;
}

const ASCENT_RTLS_SPECS: ReadonlyArray<PhaseVisualSpec> = [
  {
    shortTop: "LIFTOFF",
    shortBot: "TOWER CLEAR",
    arcPath: "M 156 128 C 170 118, 188 108, 212 98",
    nodeXY: [156, 128],
    labelOffset: [16, 18],
    isBurn: true,
    boosterAngleDeg: 0,
    hasPlume: true,
    legsDeployed: false,
    onPadGround: true,
  },
  {
    shortTop: "EASTWARD",
    shortBot: "GRAVITY TURN",
    arcPath: "M 212 98 C 262 76, 322 64, 386 60",
    nodeXY: [212, 98],
    labelOffset: [0, -14],
    isBurn: true,
    boosterAngleDeg: 20,
    hasPlume: true,
  },
  {
    shortTop: "MECO &",
    shortBot: "APOGEE COAST",
    arcPath: "M 386 60 C 460 56, 535 64, 598 84",
    nodeXY: [386, 60],
    labelOffset: [0, -13],
    isBurn: false,
    boosterAngleDeg: 32,
    hasPlume: false,
  },
  {
    shortTop: "OVR RTLS",
    shortBot: "BOOSTBACK",
    arcPath: "M 598 84 C 668 106, 672 152, 592 172",
    nodeXY: [648, 126],
    labelOffset: [18, 4],
    isBurn: true,
    boosterAngleDeg: -42,
    hasPlume: true,
    hasFlipArrows: true,
  },
  {
    shortTop: "GRID-FIN",
    shortBot: "AERO GLIDE",
    arcPath: "M 592 172 C 504 192, 405 194, 314 182",
    nodeXY: [592, 172],
    labelOffset: [8, 18],
    isBurn: false,
    boosterAngleDeg: 26,
    hasPlume: false,
    hasBowShock: true,
  },
  {
    shortTop: "HOVERSLAM",
    shortBot: "LANDING BURN",
    arcPath: "M 314 182 C 258 174, 216 162, 182 146",
    nodeXY: [314, 182],
    labelOffset: [0, 18],
    isBurn: true,
    boosterAngleDeg: 6,
    hasPlume: true,
    legsDeployed: true,
  },
  {
    shortTop: "LZ-1 PAD",
    shortBot: "LANDING",
    arcPath: "M 182 146 C 170 140, 162 136, 154 132",
    nodeXY: [182, 146],
    labelOffset: [-4, 20],
    isBurn: false,
    boosterAngleDeg: 0,
    hasPlume: false,
    legsDeployed: true,
    onPadGround: true,
  },
];

const F9_REENTRY_75KM_SPECS: ReadonlyArray<PhaseVisualSpec> = [
  {
    shortTop: "STAGE SEP",
    shortBot: "OVR 180° FLIP",
    arcPath: "M 274 74 C 326 60, 382 56, 438 58",
    nodeXY: [274, 74],
    labelOffset: [-8, -14],
    isBurn: false,
    boosterAngleDeg: 72,
    hasPlume: false,
    hasFlipArrows: true,
  },
  {
    shortTop: "3-ENGINE",
    shortBot: "BOOSTBACK",
    arcPath: "M 438 58 C 566 62, 676 96, 652 142 C 638 166, 606 174, 574 178",
    nodeXY: [656, 126],
    labelOffset: [18, 4],
    isBurn: true,
    boosterAngleDeg: -84,
    hasPlume: true,
  },
  {
    shortTop: "90KM COAST",
    shortBot: "TPS ALIGN",
    arcPath: "M 574 178 C 526 184, 482 186, 438 186",
    nodeXY: [574, 178],
    labelOffset: [6, 18],
    isBurn: false,
    boosterAngleDeg: 38,
    hasPlume: false,
  },
  {
    shortTop: "ENTRY BURN",
    shortBot: "& PLASMA",
    arcPath: "M 438 186 C 392 186, 352 182, 312 176",
    nodeXY: [438, 186],
    labelOffset: [0, 18],
    isBurn: true,
    boosterAngleDeg: 36,
    hasPlume: true,
    hasBowShock: true,
  },
  {
    shortTop: "MAX-Q GLIDE",
    shortBot: "GRID FINS",
    arcPath: "M 312 176 C 272 170, 238 162, 208 152",
    nodeXY: [312, 176],
    labelOffset: [-2, 18],
    isBurn: false,
    boosterAngleDeg: 22,
    hasPlume: false,
    hasBowShock: true,
  },
  {
    shortTop: "HOVERSLAM",
    shortBot: "& 4-LEGS",
    arcPath: "M 208 152 C 190 146, 176 140, 165 136",
    nodeXY: [208, 152],
    labelOffset: [-6, 19],
    isBurn: true,
    boosterAngleDeg: 4,
    hasPlume: true,
    legsDeployed: true,
  },
  {
    shortTop: "LZ-1 PAD",
    shortBot: "LANDING",
    arcPath: "M 165 136 L 154 132",
    nodeXY: [154, 132],
    labelOffset: [-20, 16],
    isBurn: false,
    boosterAngleDeg: 0,
    hasPlume: false,
    legsDeployed: true,
    onPadGround: true,
  },
];

function formatMissionClock(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `00:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

function getDiagramHeader(runId: string): { title: string; apexLabel: string } {
  if (runId === "demo_f9_reentry_75km") {
    return {
      title: "FALCON 9 RTLS TRAJECTORY • 75 KM / 8,000 KM/H",
      apexLabel: "90 KM APOGEE • 124 KM EAST",
    };
  }
  if (runId === "demo_rtls_10km_high_alt") {
    return {
      title: "FALCON 9 RTLS TRAJECTORY • 10 KM SUPERSONIC",
      apexLabel: "10.0 KM APOGEE • 4.5 KM EAST",
    };
  }
  if (runId === "demo_rtls_2_5km_east") {
    return {
      title: "FALCON 9 RTLS TRAJECTORY • 2.5 KM EAST",
      apexLabel: "2.5 KM APOGEE • 1.4 KM EAST",
    };
  }
  return {
    title: "FALCON 9 BOOSTER FLIGHT TRAJECTORY",
    apexLabel: "DOWNRANGE APOGEE",
  };
}

/** Technical SpaceX line-art Falcon 9 Block 5 first-stage booster silhouette. */
function BoosterSilhouette({
  x,
  y,
  spec,
  isActive,
  isPast,
}: {
  x: number;
  y: number;
  spec: PhaseVisualSpec;
  isActive: boolean;
  isPast: boolean;
}) {
  const stroke = isActive ? "#60a5fa" : isPast ? "#94a3b8" : "#64748b";
  const bodyFill = isActive ? "rgba(31, 81, 255, 0.22)" : "#070d19";
  const interstageFill = isActive ? THEME_COLORS.neonBlue : "#1e293b";
  const plumeStroke = isActive ? "#93c5fd" : "#64748b";

  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Pad ground line when on LZ-1 */}
      {spec.onPadGround && (
        <line
          x1="-22"
          y1="26"
          x2="22"
          y2="26"
          stroke={isActive ? THEME_COLORS.neonBlue : "#475569"}
          strokeWidth={isActive ? 2 : 1.2}
        />
      )}

      {/* Reentry bow-shock / plasma wave arcs (BFR style) */}
      {spec.hasBowShock && (
        <g stroke={isActive ? "#60a5fa" : "#475569"} fill="none" strokeWidth={isActive ? 1.5 : 1}>
          <path d="M -18,16 Q -4,29 16,18" />
          <path d="M -22,21 Q -4,35 21,22" opacity="0.65" />
        </g>
      )}

      {/* Curved RCS 180° flip arrows */}
      {spec.hasFlipArrows && (
        <g stroke={isActive ? "#60a5fa" : "#475569"} fill="none" strokeWidth="1.2" strokeDasharray="2 2">
          <path d="M -20,-16 A 20 20 0 0 1 18,-16" />
        </g>
      )}

      <g transform={`rotate(${spec.boosterAngleDeg})`}>
        {/* Main fuselage cylinder */}
        <rect
          x="-3.6"
          y="-22"
          width="7.2"
          height="38"
          rx="1"
          fill={bodyFill}
          stroke={stroke}
          strokeWidth={isActive ? 1.65 : 1.2}
        />
        {/* Carbon interstage band */}
        <rect
          x="-3.6"
          y="-22"
          width="7.2"
          height="6.5"
          fill={interstageFill}
          stroke={stroke}
          strokeWidth="1"
        />
        {/* Titanium Grid Fins */}
        <line x1="-3.6" y1="-15" x2="-7.2" y2="-13.5" stroke={stroke} strokeWidth="1.4" />
        <line x1="3.6" y1="-15" x2="7.2" y2="-13.5" stroke={stroke} strokeWidth="1.4" />
        {/* Octaweb & Merlin nozzle */}
        <path d="M -2.4,16 L -3.5,20 L 3.5,20 L 2.4,16 Z" fill={interstageFill} stroke={stroke} strokeWidth="0.9" />

        {/* Landing legs (deployed vs stowed) */}
        {spec.legsDeployed ? (
          <g stroke={stroke} strokeWidth={isActive ? 1.6 : 1.2}>
            <line x1="-3.4" y1="12" x2="-11.5" y2="24.5" />
            <line x1="3.4" y1="12" x2="11.5" y2="24.5" />
            <line x1="-3.6" y1="15" x2="-9.2" y2="21.5" opacity="0.7" />
            <line x1="3.6" y1="15" x2="9.2" y2="21.5" opacity="0.7" />
          </g>
        ) : (
          <g stroke={stroke} strokeWidth="1">
            <line x1="-3.8" y1="6" x2="-4.4" y2="15.5" />
            <line x1="3.8" y1="6" x2="4.4" y2="15.5" />
          </g>
        )}

        {/* Merlin exhaust plume */}
        {spec.hasPlume && (
          <g>
            <path
              d="M -2.2,20.5 Q 0,36 2.2,20.5"
              fill={isActive ? "rgba(96, 165, 250, 0.38)" : "none"}
              stroke={plumeStroke}
              strokeWidth={isActive ? 1.5 : 1}
            />
            <line
              x1="0"
              y1="20.5"
              x2="0"
              y2="33"
              stroke={isActive ? "#e0f2fe" : "#64748b"}
              strokeWidth="1"
            />
          </g>
        )}
      </g>
    </g>
  );
}

/**
 * SpaceX BFR-inspired Mission Flight-Plan Trajectory & Phase Silhouette Diagram.
 * Illuminates the currently active flight phase in glowing Neon Blue (`#1F51FF`)
 * across both the orbital/atmospheric trajectory loop and the technical booster timeline.
 */
export function FlightPlanDiagram({
  runId,
  phases,
  activePhaseIdx,
  currentSimTimeS,
  totalDurationS,
  onSelectPhaseTime,
}: FlightPlanDiagramProps) {
  const [expandedModal, setExpandedModal] = useState(false);

  const is75km = runId === "demo_f9_reentry_75km";
  const baseSpecs = is75km ? F9_REENTRY_75KM_SPECS : ASCENT_RTLS_SPECS;
  const header = getDiagramHeader(runId);

  const count = Math.min(baseSpecs.length, Math.max(phases.length, baseSpecs.length));
  const items = Array.from({ length: count }).map((_, idx) => {
    const ph = phases[idx];
    const spec = baseSpecs[idx % baseSpecs.length];
    const fallbackStart = (idx / count) * Math.max(1, totalDurationS);
    return {
      idx,
      numLabel: String(ph?.index ?? idx + 1).padStart(2, "0"),
      startTimeS: ph?.startTimeS ?? fallbackStart,
      overrideActive: ph?.overrideActive ?? false,
      title: ph?.title ?? `${spec.shortTop} ${spec.shortBot}`,
      spec,
    };
  });

  const renderSvg = (isLarge: boolean) => (
    <svg
      viewBox="0 0 780 426"
      className={`w-full select-none rounded-lg border border-sapphire/40 bg-[#03060e] ${
        isLarge ? "max-h-[80vh]" : ""
      }`}
    >
      <defs>
        {/* Subtle SpaceX star/grid dot matrix */}
        <pattern id={`grid-${isLarge ? "lg" : "sm"}`} width="22" height="22" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="0.7" fill="rgba(148, 163, 184, 0.14)" />
        </pattern>

        {/* Glowing Neon Blue filter for active flight phase */}
        <filter id={`neonGlow-${isLarge ? "lg" : "sm"}`} x="-35%" y="-35%" width="170%" height="170%">
          <feGaussianBlur stdDeviation="3.8" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Deep Space Backdrop + Dot Grid + BFR-style Outer Reference Arc */}
      <rect width="780" height="426" fill="#03060e" />
      <rect width="780" height="426" fill={`url(#grid-${isLarge ? "lg" : "sm"})`} />
      <circle
        cx="990"
        cy="210"
        r="360"
        fill="none"
        stroke="rgba(148, 163, 184, 0.14)"
        strokeWidth="1.1"
      />

      {/* Diagram Title & Live MET Clock */}
      <text
        x="26"
        y="28"
        fill="#f8fafc"
        fontSize="13.5"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        fontWeight="800"
        letterSpacing="1.6"
      >
        {header.title}
      </text>
      <text
        x="754"
        y="28"
        textAnchor="end"
        fill="#93c5fd"
        fontSize="10.5"
        fontFamily="monospace"
        fontWeight="700"
      >
        MET {formatMissionClock(currentSimTimeS)}
      </text>

      {/* =================================================================== */}
      {/* UPPER SCHEMATIC: EARTH / KSC GLOBE + PHASE-SEGMENTED TRAJECTORY     */}
      {/* =================================================================== */}

      {/* Concentric Atmospheric Shells + Stylized Monochrome Americas Earth Globe */}
      <g transform="translate(122, 128)">
        <circle cx="0" cy="0" r="76" fill="rgba(255, 255, 255, 0.025)" />
        <circle cx="0" cy="0" r="59" fill="rgba(255, 255, 255, 0.045)" />
        <circle cx="0" cy="0" r="44" fill="#182132" stroke="#64748b" strokeWidth="1.2" />

        {/* Stylized Monochrome North/Central/South America + Florida Peninsula */}
        <path
          d="M -26,-30 C -14,-36 4,-32 12,-22 C 18,-14 10,-6 14,2 C 18,6 28,6 32,12 L 26,15 C 18,10 10,8 4,12 C 0,16 6,24 14,34 C 8,40 -2,40 -8,30 C -14,20 -10,12 -18,6 C -28,-2 -32,-18 -26,-30 Z"
          fill="#aeb8c6"
          opacity="0.88"
        />
        {/* Greenland / Arctic ice accent */}
        <path d="M 4,-40 C 12,-41 20,-37 18,-31 C 12,-30 5,-34 4,-40 Z" fill="#cbd5e1" opacity="0.85" />

        {/* Cape Canaveral LZ-1 Pad Target Beacon on Florida East Coast */}
        <circle cx="32" cy="4" r="5.5" fill="rgba(31, 81, 255, 0.28)" />
        <circle cx="32" cy="4" r="2.6" fill="#ffffff" stroke={THEME_COLORS.neonBlue} strokeWidth="1.5" />
        <text
          x="0"
          y="55"
          textAnchor="middle"
          fill="#94a3b8"
          fontSize="7.8"
          fontFamily="monospace"
          fontWeight="700"
          letterSpacing="0.8"
        >
          CAPE CANAVERAL • LZ-1
        </text>
      </g>

      {/* Right Turnaround / Apogee Reference Disc (Mirrors BFR Right Anchor) */}
      <g transform="translate(652, 126)">
        <circle
          cx="0"
          cy="0"
          r="26"
          fill="rgba(15, 82, 186, 0.10)"
          stroke="rgba(148, 163, 184, 0.28)"
          strokeDasharray="3 3"
        />
        <circle cx="0" cy="0" r="9" fill="rgba(148, 163, 184, 0.22)" />
        <text
          x="0"
          y="-34"
          textAnchor="middle"
          fill="#94a3b8"
          fontSize="8"
          fontFamily="monospace"
          fontWeight="700"
          letterSpacing="0.8"
        >
          {header.apexLabel}
        </text>
      </g>

      {/* Stage-1 pre-separation dotted ascent reference arc for 75 km Reentry profile */}
      {is75km && (
        <g>
          <path
            d="M 154 132 C 182 104, 224 86, 274 74"
            fill="none"
            stroke="rgba(148, 163, 184, 0.32)"
            strokeWidth="1.3"
            strokeDasharray="3 4"
          />
          <text
            x="208"
            y="84"
            fill="#64748b"
            fontSize="7.5"
            fontFamily="monospace"
            transform="rotate(-22 208 84)"
          >
            STAGE 1 ASCENT
          </text>
        </g>
      )}

      {/* Trajectory Phase Segments (Inactive / Completed / Glowing Neon Blue Active!) */}
      {items.map((item) => {
        const isActive = item.idx === activePhaseIdx;
        const isPast = activePhaseIdx > item.idx;
        const strokeColor = isActive
          ? "#60a5fa"
          : isPast
            ? THEME_COLORS.sapphireBlue
            : "rgba(148, 163, 184, 0.48)";
        const strokeW = isActive ? 3.8 : item.spec.isBurn ? 2.4 : 1.5;

        return (
          <g
            key={`arc-${item.idx}`}
            className="cursor-pointer"
            onClick={() => onSelectPhaseTime(item.startTimeS)}
          >
            {/* Outer Neon Blue Halo when Active */}
            {isActive && (
              <path
                d={item.spec.arcPath}
                fill="none"
                stroke={THEME_COLORS.neonBlue}
                strokeWidth="7.5"
                strokeLinecap="round"
                opacity="0.55"
                filter={`url(#neonGlow-${isLarge ? "lg" : "sm"})`}
              />
            )}
            <path
              d={item.spec.arcPath}
              fill="none"
              stroke={strokeColor}
              strokeWidth={strokeW}
              strokeLinecap="round"
              strokeDasharray={item.spec.isBurn ? undefined : "4 4"}
            />
          </g>
        );
      })}

      {/* Numbered Milestone Nodes (01..07) along Trajectory Loop */}
      {items.map((item) => {
        const isActive = item.idx === activePhaseIdx;
        const isPast = activePhaseIdx > item.idx;
        const [nx, ny] = item.spec.nodeXY;
        const [dx, dy] = item.spec.labelOffset;

        return (
          <g
            key={`node-${item.idx}`}
            transform={`translate(${nx}, ${ny})`}
            className="cursor-pointer"
            onClick={() => onSelectPhaseTime(item.startTimeS)}
          >
            {isActive && (
              <circle
                cx="0"
                cy="0"
                r="9"
                fill="rgba(31, 81, 255, 0.32)"
                stroke="#60a5fa"
                strokeWidth="1.4"
              />
            )}
            <circle
              cx="0"
              cy="0"
              r={isActive ? 4.2 : 3.0}
              fill={isActive ? "#ffffff" : isPast ? "#93c5fd" : "#e2e8f0"}
              stroke={isActive ? THEME_COLORS.neonBlue : "#0f172a"}
              strokeWidth="1.5"
            />
            <text
              x={dx}
              y={dy}
              textAnchor="middle"
              fill={isActive ? "#60a5fa" : isPast ? "#cbd5e1" : "#94a3b8"}
              fontSize={isActive ? "10.5" : "9"}
              fontFamily="monospace"
              fontWeight="800"
            >
              {item.numLabel}
            </text>
          </g>
        );
      })}

      {/* Mid-Diagram Callout Annotations (BFR Style) */}
      <text
        x="475"
        y="125"
        textAnchor="middle"
        fill="rgba(148, 163, 184, 0.55)"
        fontSize="8"
        fontFamily="monospace"
        letterSpacing="1.4"
      >
        {is75km ? "EXOATMOSPHERIC RTLS CORRIDOR" : "EASTWARD ASCENT & RTLS RETURN ENVELOPE"}
      </text>

      {/* =================================================================== */}
      {/* LOWER TIMELINE: TECHNICAL BOOSTER SILHOUETTES & PHASE AXIS (01..07) */}
      {/* =================================================================== */}

      {/* Base Timeline Horizontal Axis */}
      <line x1="36" y1="368" x2="744" y2="368" stroke="#334155" strokeWidth="1.4" />
      <text x="52" y="344" fill="#475569" fontSize="7" fontFamily="monospace">
        HH:MM:SS
      </text>

      {items.map((item) => {
        const colW = 708 / items.length;
        const cx = 36 + colW * (item.idx + 0.5);
        const x0 = 36 + colW * item.idx;
        const x1 = x0 + colW;
        const isActive = item.idx === activePhaseIdx;
        const isPast = activePhaseIdx > item.idx;

        return (
          <g
            key={`col-${item.idx}`}
            className="cursor-pointer"
            onClick={() => onSelectPhaseTime(item.startTimeS)}
          >
            {/* Active Phase Illuminated Neon/Sapphire Column Backlight */}
            {isActive && (
              <rect
                x={x0 + 2}
                y="242"
                width={colW - 4}
                height="174"
                rx="6"
                fill="rgba(31, 81, 255, 0.14)"
                stroke="rgba(59, 130, 246, 0.55)"
                strokeWidth="1.2"
              />
            )}

            {/* Illuminated Active Segment Bar on Timeline Axis */}
            {(isActive || isPast) && (
              <line
                x1={x0 + 3}
                y1="368"
                x2={x1 - 3}
                y2="368"
                stroke={isActive ? "#60a5fa" : THEME_COLORS.sapphireBlue}
                strokeWidth={isActive ? 3.4 : 2.0}
                filter={isActive ? `url(#neonGlow-${isLarge ? "lg" : "sm"})` : undefined}
              />
            )}

            {/* Technical Falcon 9 Booster Attitude Silhouette */}
            <BoosterSilhouette
              x={cx}
              y={292}
              spec={item.spec}
              isActive={isActive}
              isPast={isPast}
            />

            {/* OVR Badge on Unlimited-Attitude Maneuver Phases */}
            {item.overrideActive && (
              <g transform={`translate(${cx + 26}, 256)`}>
                <rect
                  x="-12"
                  y="-6"
                  width="24"
                  height="11"
                  rx="2.5"
                  fill={isActive ? "rgba(31, 81, 255, 0.35)" : "rgba(30, 41, 59, 0.85)"}
                  stroke={isActive ? "#60a5fa" : "#475569"}
                  strokeWidth="0.9"
                />
                <text
                  x="0"
                  y="2.2"
                  textAnchor="middle"
                  fill={isActive ? "#e0f2fe" : "#94a3b8"}
                  fontSize="6.8"
                  fontFamily="monospace"
                  fontWeight="800"
                >
                  OVR
                </text>
              </g>
            )}

            {/* Vertical Leader Tick to Timeline */}
            <line
              x1={cx}
              y1="328"
              x2={cx}
              y2="346"
              stroke={isActive ? "#60a5fa" : "#334155"}
              strokeWidth={isActive ? 1.4 : 0.9}
            />

            {/* Timestamp HH:MM:SS */}
            <text
              x={cx}
              y="359"
              textAnchor="middle"
              fill={isActive ? "#93c5fd" : "#64748b"}
              fontSize="8.2"
              fontFamily="monospace"
              fontWeight={isActive ? "800" : "600"}
            >
              {formatMissionClock(item.startTimeS)}
            </text>

            {/* Timeline Node Dot + Separator Dots */}
            <circle
              cx={cx}
              cy="368"
              r={isActive ? 4.2 : 2.4}
              fill={isActive ? "#ffffff" : isPast ? "#60a5fa" : "#64748b"}
              stroke={isActive ? THEME_COLORS.neonBlue : "none"}
              strokeWidth="1.8"
            />
            {item.idx < items.length - 1 && (
              <circle cx={x1} cy="368" r="1.3" fill="#475569" />
            )}

            {/* Phase Number 01..07 */}
            <text
              x={cx}
              y="383"
              textAnchor="middle"
              fill={isActive ? "#60a5fa" : isPast ? "#cbd5e1" : "#64748b"}
              fontSize="10"
              fontFamily="monospace"
              fontWeight="800"
            >
              {item.numLabel}
            </text>

            {/* Two-Line Uppercase SpaceX Phase Caption */}
            <text
              x={cx}
              y="398"
              textAnchor="middle"
              fill={isActive ? "#ffffff" : isPast ? "#cbd5e1" : "#94a3b8"}
              fontSize="8.2"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight={isActive ? "800" : "700"}
              letterSpacing="0.7"
            >
              {item.spec.shortTop}
            </text>
            <text
              x={cx}
              y="409"
              textAnchor="middle"
              fill={isActive ? "#93c5fd" : isPast ? "#94a3b8" : "#64748b"}
              fontSize="8.0"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight={isActive ? "800" : "600"}
              letterSpacing="0.7"
            >
              {item.spec.shortBot}
            </text>
          </g>
        );
      })}
    </svg>
  );

  return (
    <div className="relative flex flex-col gap-1">
      <div className="relative">
        {renderSvg(false)}
        <button
          type="button"
          onClick={() => setExpandedModal(true)}
          title="Ampliar diagrama del plan de vuelo"
          className="absolute right-2 bottom-2 rounded border border-sapphire/60 bg-black/85 px-2 py-0.5 font-mono text-[9px] font-bold text-neon-bright hover:border-neon hover:bg-sapphire/30 hover:text-white"
        >
          ⤢ Ampliar
        </button>
      </div>

      {/* Fullscreen Mission Control Diagram Modal when expanded */}
      {expandedModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
          onClick={() => setExpandedModal(false)}
        >
          <div
            className="relative w-full max-w-5xl rounded-xl border border-neon/60 bg-[#03060e] p-4 shadow-[0_0_40px_rgba(31,81,255,0.35)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-xs font-bold uppercase tracking-widest text-neon-bright">
                Diagrama Interactivo del Plan de Vuelo (Haz clic en cualquier fase para saltar)
              </span>
              <button
                type="button"
                onClick={() => setExpandedModal(false)}
                className="rounded border border-sapphire/60 bg-cockpit-panel px-2.5 py-1 font-mono text-xs font-bold text-white hover:border-neon hover:bg-sapphire/40"
              >
                ✕ Cerrar
              </button>
            </div>
            {renderSvg(true)}
          </div>
        </div>
      )}
    </div>
  );
}
