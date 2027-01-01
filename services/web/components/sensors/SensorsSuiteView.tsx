"use client";

import { PadVisionCameraView } from "@/components/cameras/PadVisionCameraView";
import { SensorMatrixPanel } from "@/components/sensors/SensorMatrixPanel";
import { TelemetryCharts } from "@/components/sensors/TelemetryCharts";
import { cameraFrameSrc, type CameraBundle, type TelemetryFrame } from "@/lib/contracts";

interface SensorsSuiteViewProps {
  cameras: CameraBundle | null;
  telemetry: TelemetryFrame | null;
  history: TelemetryFrame[];
  expectedMarkerIds: number[];
  isReplayOnly: boolean;
}

/** Full-viewport zero-scroll Booster Sensors & Dual Onboard Cameras screen. */
export function SensorsSuiteView({
  cameras,
  telemetry,
  history,
  expectedMarkerIds,
  isReplayOnly,
}: SensorsSuiteViewProps) {
  const fiducials = cameras?.fiducials ?? telemetry?.fiducials ?? [];
  const detectedSet = new Set(fiducials.map((m) => m.marker_id));
  const plasmaBlackout = telemetry?.aerothermal.plasma_blackout ?? false;
  const plasmaFreqGhz = telemetry?.aerothermal.plasma_frequency_ghz ?? 0;

  return (
    <div className="grid h-full min-h-0 grid-rows-12 gap-2.5 overflow-hidden">
      <div className="row-span-7 grid min-h-0 grid-cols-12 gap-2.5">
        {/* Interstage Downlink Camera */}
        <div
          className={`col-span-4 flex min-h-0 flex-col overflow-hidden rounded-xl border bg-black ${
            plasmaBlackout ? "border-red-500/80 shadow-[0_0_18px_rgba(244,63,94,0.35)]" : "border-sapphire/45"
          }`}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-3 py-1.5 text-[10.5px]">
            <span className="font-bold tracking-wider text-neon">INTERSTAGE DOWNLINK CAM</span>
            {plasmaBlackout ? (
              <span className="animate-pulse rounded bg-red-600 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white">
                PLASMA BLACKOUT · {plasmaFreqGhz.toFixed(2)} GHz
              </span>
            ) : (
              <span className="text-slate-400">
                {cameras ? `${cameras.interstage.width_px}x${cameras.interstage.height_px}` : "--"}
              </span>
            )}
          </div>
          <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
            {isReplayOnly ? (
              <div className="flex h-full w-full items-center justify-center text-xs text-slate-400">
                Disabled in Replay-Only mode
              </div>
            ) : cameras ? (
              <img
                src={cameraFrameSrc(cameras.interstage)}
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

        {/* Downward Belly LZ-1 Pad Vision Camera */}
        <div className="col-span-4 flex min-h-0 flex-col overflow-hidden rounded-xl border border-sapphire/45 bg-black">
          <div className="flex shrink-0 items-center justify-between border-b border-sapphire/35 bg-cockpit-panel px-3 py-1.5 text-[10.5px]">
            <span className="font-bold tracking-wider text-neon">BELLY LZ-1 VISION CAM</span>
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
              <PadVisionCameraView
                frame={cameras?.belly ?? null}
                fiducials={fiducials}
                expectedMarkerIds={expectedMarkerIds}
              />
            )}
          </div>
        </div>

        {/* Raw Booster Propulsion, Aerothermal, and Sensor Matrix */}
        <div className="col-span-4 min-h-0">
          <SensorMatrixPanel
            telemetry={telemetry}
            fiducials={fiducials}
            expectedMarkerIds={expectedMarkerIds}
          />
        </div>
      </div>

      {/* Bottom 5/12: Full-Width Live Booster Telemetry Plots */}
      <div className="row-span-5 min-h-0 overflow-hidden">
        <TelemetryCharts history={history} />
      </div>
    </div>
  );
}
