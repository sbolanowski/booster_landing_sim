"use client";

import { useState } from "react";

import { ArUcoCameraView } from "@/components/cameras/ArUcoCameraView";
import type { CameraBundle } from "@/lib/contracts";

interface DigitalTwinCamPipProps {
  cameras: CameraBundle | null;
  expectedMarkerIds: number[];
}

/**
 * Bottom-right picture-in-picture camera selector for the Digital Twin viewport,
 * styled in Neon Blue (#1F51FF) & Sapphire Blue (#0F52BA).
 */
export function DigitalTwinCamPip({ cameras, expectedMarkerIds }: DigitalTwinCamPipProps) {
  const [showFront, setShowFront] = useState(false);
  const [showDownward, setShowDownward] = useState(false);

  const detectedIds = new Set((cameras?.aruco_markers ?? []).map((m) => m.marker_id));

  return (
    <div className="pointer-events-auto absolute bottom-3 right-3 z-10 flex flex-col items-end gap-1.5 select-none">
      {/* Independent Interstage & Belly Camera Toggle Buttons */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setShowFront((v) => !v)}
          className={`rounded border px-2 py-0.5 text-[10px] font-bold tracking-wider transition ${
            showFront
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
              : "border-sapphire/65 bg-black/85 text-neon-bright hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          {showFront ? "Hide Interstage Cam" : "Interstage Cam"}
        </button>

        <button
          type="button"
          onClick={() => setShowDownward((v) => !v)}
          className={`rounded border px-2 py-0.5 text-[10px] font-bold tracking-wider transition ${
            showDownward
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
              : "border-sapphire/65 bg-black/85 text-neon-bright hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          {showDownward ? "Hide Belly Cam" : "Belly Cam"} ({detectedIds.size}/
          {expectedMarkerIds.length})
        </button>
      </div>

      {/* Active PiP Video Insets */}
      {(showFront || showDownward) && (
        <div className="flex items-end gap-2">
          {showFront && (
            <div className="flex h-40 w-56 flex-col overflow-hidden rounded-lg border border-sapphire/65 bg-black shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-2 py-0.5 text-[9px] font-bold text-neon-bright">
                <span>INTERSTAGE CAM</span>
                <span className="text-slate-400">
                  {cameras ? `${cameras.front.width_px}x${cameras.front.height_px}` : "--"}
                </span>
              </div>
              <div className="min-h-0 flex-1 bg-black">
                {cameras ? (
                  <img
                    src={`data:image/jpeg;base64,${cameras.front.jpeg_b64}`}
                    alt="Interstage optical feed"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[10px] text-slate-400">
                    Waiting for interstage_cam...
                  </div>
                )}
              </div>
            </div>
          )}

          {showDownward && (
            <div className="flex h-40 w-52 flex-col overflow-hidden rounded-lg border border-sapphire/65 bg-black shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-2 py-0.5 text-[9px] font-bold text-neon-bright">
                <span>BELLY PAD CAM</span>
                <div className="flex gap-1">
                  {expectedMarkerIds.map((id) => (
                    <span
                      key={id}
                      className={`rounded px-1 ${
                        detectedIds.has(id)
                          ? "bg-neon text-white"
                          : "bg-black text-slate-500"
                      }`}
                    >
                      {id}
                    </span>
                  ))}
                </div>
              </div>
              <div className="min-h-0 flex-1">
                <ArUcoCameraView
                  frame={cameras?.downward ?? null}
                  markers={cameras?.aruco_markers ?? []}
                  expectedMarkerIds={expectedMarkerIds}
                  compact
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
