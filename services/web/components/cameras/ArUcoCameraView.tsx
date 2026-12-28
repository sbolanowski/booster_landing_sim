"use client";

import { THEME_COLORS } from "@/lib/constants";
import type { ArUcoMarkerSummary, CameraFramePayload } from "@/lib/contracts";

interface ArUcoCameraViewProps {
  frame: CameraFramePayload | null;
  markers: ArUcoMarkerSummary[];
  expectedMarkerIds: number[];
  compact?: boolean;
  emptyLabel?: string;
}

/**
 * Full-bleed (`object-cover`) downward landing-pad camera view with crisp SVG vector
 * Neon Blue (#1F51FF) & Sapphire Blue (#0F52BA) bounding boxes, crosshairs, and ID labels.
 */
export function ArUcoCameraView({
  frame,
  markers,
  expectedMarkerIds,
  compact = false,
  emptyLabel = "Waiting for belly_cam...",
}: ArUcoCameraViewProps) {
  if (!frame) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-black font-mono text-xs text-slate-400">
        {emptyLabel}
      </div>
    );
  }

  const w = frame.width_px;
  const h = frame.height_px;
  const idsList = markers.map((m) => m.marker_id).join(",");

  return (
    <div className="relative h-full w-full overflow-hidden bg-black">
      <img
        src={`data:image/jpeg;base64,${frame.jpeg_b64}`}
        alt="Downward pad vision optical feed"
        className="h-full w-full object-cover"
      />

      {/* Synchronized vector overlay matching object-cover (`xMidYMid slice`) */}
      <svg
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        {markers.map((marker) => {
          const corners = marker.corners_px ?? [];
          const pointsStr = corners.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
          const [cx, cy] = marker.center_px;
          return (
            <g key={marker.marker_id}>
              {corners.length === 4 && (
                <polygon
                  points={pointsStr}
                  fill={THEME_COLORS.neonBlueFill}
                  stroke={THEME_COLORS.neonBlue}
                  strokeWidth={compact ? 4 : 2.5}
                  strokeLinejoin="round"
                />
              )}
              {corners.map(([x, y], idx) => (
                <circle key={idx} cx={x} cy={y} r={compact ? 4 : 2.8} fill="#fde047" />
              ))}
              <circle cx={cx} cy={cy} r={compact ? 4 : 3} fill={THEME_COLORS.neonBlue} />
              <rect
                x={cx - 24}
                y={Math.max(8, cy - 28)}
                width="48"
                height="18"
                rx="3"
                fill="rgba(4, 8, 20, 0.88)"
                stroke={THEME_COLORS.neonBlue}
                strokeWidth="1.3"
              />
              <text
                x={cx}
                y={Math.max(20, cy - 15)}
                textAnchor="middle"
                fill="#ffffff"
                fontSize={compact ? "13" : "11"}
                fontFamily="monospace"
                fontWeight="700"
              >
                ID {marker.marker_id}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Crisp DOM Vector Status Pill */}
      {!compact && (
        <div className="pointer-events-none absolute left-2.5 top-2.5 rounded border border-neon/60 bg-black/85 px-2.5 py-1 font-mono text-[11px] font-bold tracking-wider text-white shadow-[0_0_10px_rgba(31,81,255,0.3)] backdrop-blur-sm">
          {markers.length > 0
            ? `PAD VISION LOCK ${markers.length}/${expectedMarkerIds.length} [${idsList}]`
            : `PAD SEARCHING 0/${expectedMarkerIds.length}`}
        </div>
      )}
    </div>
  );
}
