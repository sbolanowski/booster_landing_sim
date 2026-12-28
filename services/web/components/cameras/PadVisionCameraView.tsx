"use client";

import { THEME_COLORS } from "@/lib/constants";
import type { CameraFramePayload, PadFiducialSummary } from "@/lib/contracts";

interface PadVisionCameraViewProps {
  frame: CameraFramePayload | null;
  fiducials: PadFiducialSummary[];
  expectedMarkerIds: number[];
  compact?: boolean;
  emptyLabel?: string;
}

/**
 * Full-bleed (`object-cover`) downward `belly_cam` landing-pad vision feed with crisp SVG
 * vector overlays distinguishing MACRO outer-ring fiducials (`IDs 0-3`) and MICRO bullseye
 * fiducials (`IDs 4-7`) in Neon Blue (#1F51FF) & Sapphire Blue (#0F52BA).
 */
export function PadVisionCameraView({
  frame,
  fiducials,
  expectedMarkerIds,
  compact = false,
  emptyLabel = "Waiting for belly_cam...",
}: PadVisionCameraViewProps) {
  if (!frame) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-black font-mono text-xs text-slate-400">
        {emptyLabel}
      </div>
    );
  }

  const w = frame.width_px;
  const h = frame.height_px;
  const idsList = fiducials.map((m) => m.marker_id).join(",");
  const macroCount = fiducials.filter((m) => m.tier === "MACRO").length;
  const microCount = fiducials.filter((m) => m.tier === "MICRO").length;

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <img
        src={`data:image/jpeg;base64,${frame.jpeg_b64}`}
        alt="Belly landing-pad vision feed"
        className="h-full w-full object-cover"
      />

      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {fiducials.map((marker) => {
          const corners = marker.corners_px ?? [];
          const pointsStr = corners.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
          const [cx, cy] = marker.center_px;
          const strokeColor =
            marker.tier === "MICRO" ? "#fde047" : THEME_COLORS.neonBlue;
          return (
            <g key={marker.marker_id}>
              {corners.length === 4 && (
                <polygon
                  points={pointsStr}
                  fill={THEME_COLORS.neonBlueFill}
                  stroke={strokeColor}
                  strokeWidth={compact ? 3.8 : 2.5}
                  strokeLinejoin="round"
                />
              )}
              {corners.map(([x, y], idx) => (
                <circle key={idx} cx={x} cy={y} r={compact ? 3.6 : 2.6} fill="#fde047" />
              ))}
              <circle cx={cx} cy={cy} r={compact ? 3.8 : 2.8} fill={strokeColor} />
              <rect
                x={cx - 26}
                y={Math.max(8, cy - 28)}
                width="52"
                height="18"
                rx="3"
                fill="rgba(4, 8, 20, 0.9)"
                stroke={strokeColor}
                strokeWidth="1.3"
              />
              <text
                x={cx}
                y={Math.max(20, cy - 15)}
                textAnchor="middle"
                fill="#ffffff"
                fontSize={compact ? "12" : "10.5"}
                fontFamily="monospace"
                fontWeight="700"
              >
                {marker.tier === "MICRO" ? "μ" : "M"}#{marker.marker_id}
              </text>
            </g>
          );
        })}
      </svg>

      {!compact && (
        <div className="pointer-events-none absolute left-2.5 top-2.5 rounded border border-neon/65 bg-black/85 px-2.5 py-1 font-mono text-[10.5px] font-bold tracking-wider text-white shadow-[0_0_10px_rgba(31,81,255,0.35)] backdrop-blur-sm">
          {fiducials.length > 0
            ? `LZ-1 LOCK ${fiducials.length}/${expectedMarkerIds.length} (M:${macroCount} μ:${microCount}) [${idsList}]`
            : `LZ-1 SEARCHING 0/${expectedMarkerIds.length}`}
        </div>
      )}
    </div>
  );
}
