"use client";

import { useState } from "react";

import { PadVisionCameraView } from "@/components/cameras/PadVisionCameraView";
import type { CameraBundle } from "@/lib/contracts";

interface DigitalTwinCamPipProps {
  cameras: CameraBundle | null;
  expectedMarkerIds: number[];
}

/**
 * Bottom-right picture-in-picture camera selector for the Falcon Booster Digital Twin.
 * Toggles live `interstage_cam` downlink and `belly_cam` LZ-1 pad-vision feeds.
 */
export function DigitalTwinCamPip({ cameras, expectedMarkerIds }: DigitalTwinCamPipProps) {
  const [showInterstage, setShowInterstage] = useState(false);
  const [showBelly, setShowBelly] = useState(false);

  const detectedIds = new Set((cameras?.fiducials ?? []).map((m) => m.marker_id));

  return (
    <div className="pointer-events-auto absolute bottom-3 right-3 z-10 flex flex-col items-end gap-1.5 select-none">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setShowInterstage((v) => !v)}
          className={`rounded border px-2 py-0.5 text-[10px] font-bold tracking-wider transition ${
            showInterstage
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
              : "border-sapphire/65 bg-black/85 text-neon-bright hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          {showInterstage ? "Hide Interstage" : "Interstage Cam"}
        </button>

        <button
          type="button"
          onClick={() => setShowBelly((v) => !v)}
          className={`rounded border px-2 py-0.5 text-[10px] font-bold tracking-wider transition ${
            showBelly
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
              : "border-sapphire/65 bg-black/85 text-neon-bright hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          {showBelly ? "Hide Belly Cam" : "Belly Cam"} ({detectedIds.size}/
          {expectedMarkerIds.length})
        </button>
      </div>

      {(showInterstage || showBelly) && (
        <div className="flex items-end gap-2">
          {showInterstage && (
            <div className="flex h-40 w-56 flex-col overflow-hidden rounded-lg border border-sapphire/65 bg-black shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-2 py-0.5 text-[9px] font-bold text-neon-bright">
                <span>INTERSTAGE CAM</span>
                <span className="text-slate-400">
                  {cameras ? `${cameras.interstage.width_px}x${cameras.interstage.height_px}` : "--"}
                </span>
              </div>
              <div className="min-h-0 flex-1 bg-black">
                {cameras ? (
                  <img
                    src={`data:image/jpeg;base64,${cameras.interstage.jpeg_b64}`}
                    alt="Interstage downlink feed"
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

          {showBelly && (
            <div className="flex h-40 w-56 flex-col overflow-hidden rounded-lg border border-sapphire/65 bg-black shadow-2xl">
              <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-2 py-0.5 text-[9px] font-bold text-neon-bright">
                <span>BELLY LZ-1 CAM</span>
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
      )}
    </div>
  );
}
