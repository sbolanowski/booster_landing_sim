"use client";

import { ArUcoCameraView } from "@/components/cameras/ArUcoCameraView";
import { SensorMatrixPanel } from "@/components/sensors/SensorMatrixPanel";
import { TelemetryCharts } from "@/components/sensors/TelemetryCharts";
import type { CameraBundle, TelemetryFrame } from "@/lib/contracts";

interface SensorsSuiteViewProps {
  cameras: CameraBundle | null;
  telemetry: TelemetryFrame | null;
  history: TelemetryFrame[];
  expectedMarkerIds: number[];
  isReplayOnly: boolean;
}

/** Full-viewport zero-scroll Sensors & Dual Onboard Cameras screen in Neon & Sapphire Blue. */
export function SensorsSuiteView({
  cameras,
  telemetry,
  history,
  expectedMarkerIds,
  isReplayOnly,
}: SensorsSuiteViewProps) {
  const markers = cameras?.aruco_markers ?? telemetry?.aruco_markers ?? [];
  const detectedSet = new Set(markers.map((m) => m.marker_id));

  return (
    <div className="grid h-full min-h-0 grid-rows-12 gap-2.5 overflow-hidden">
      <div className="row-span-7 grid min-h-0 grid-cols-12 gap-2.5">
        {/* Interstage Camera */}
        <div className="col-span-4 flex min-h-0 flex-col overflow-hidden rounded-xl border border-sapphire/45 bg-black">
          <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-3 py-1.5 text-[10.5px]">
            <span className="font-bold tracking-wider text-neon">INTERSTAGE DOWNLINK CAM</span>
            <span className="text-slate-400">
              {cameras ? `${cameras.front.width_px}x${cameras.front.height_px}` : "--"}
            </span>
          </div>
          <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
            {isReplayOnly ? (
              <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                Disabled in Replay-Only mode
              </div>
            ) : cameras ? (
              <img
                src={`data:image/jpeg;base64,${cameras.front.jpeg_b64}`}
                alt="Interstage camera feed"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                Waiting for interstage_cam...
              </div>
            )}
          </div>
        </div>

        {/* Downward Belly Pad Camera */}
        <div className="col-span-4 flex min-h-0 flex-col overflow-hidden rounded-xl border border-sapphire/45 bg-black">
          <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-3 py-1.5 text-[10.5px]">
            <span className="font-bold tracking-wider text-neon">BELLY PAD VISION CAM</span>
            <span className="font-bold text-neon-bright">
              LOCK {detectedSet.size}/{expectedMarkerIds.length}
            </span>
          </div>
          <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
            {isReplayOnly ? (
              <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                Disabled in Replay-Only mode
              </div>
            ) : (
              <ArUcoCameraView
                frame={cameras?.downward ?? null}
                markers={markers}
                expectedMarkerIds={expectedMarkerIds}
              />
            )}
          </div>
        </div>

        {/* Raw Sensor & Avionics Matrix */}
        <div className="col-span-4 min-h-0">
          <SensorMatrixPanel
            telemetry={telemetry}
            markers={markers}
            expectedMarkerIds={expectedMarkerIds}
          />
        </div>
      </div>

      {/* Bottom 5/12: Full-Width Live Sensor Charts */}
      <div className="row-span-5 min-h-0 overflow-hidden">
        <TelemetryCharts history={history} />
      </div>
    </div>
  );
}
