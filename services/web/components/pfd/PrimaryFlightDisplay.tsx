"use client";

import { AirspeedTape } from "@/components/pfd/AirspeedTape";
import { AltitudeTape } from "@/components/pfd/AltitudeTape";
import { AttitudeIndicator } from "@/components/pfd/AttitudeIndicator";
import { HeadingTape } from "@/components/pfd/HeadingTape";
import { VerticalSpeedTape } from "@/components/pfd/VerticalSpeedTape";
import { computeHomeNavigation, normalizeHeadingDeg } from "@/lib/avionics";
import { RAD_TO_DEG } from "@/lib/constants";
import type { TelemetryFrame } from "@/lib/contracts";

interface PrimaryFlightDisplayProps {
  telemetry: TelemetryFrame | null;
  padCenter?: [number, number, number];
  padToleranceM?: number;
}

const PFD_CENTER_X = 186;
const PFD_CENTER_Y = 126;

/**
 * Aerospace Primary Flight Display showing booster attitude, heading to LZ-1,
 * velocity tape, AGL altitude drum, and vertical speed indicator in Neon & Sapphire Blue.
 */
export function PrimaryFlightDisplay({
  telemetry,
  padCenter = [0, 0, 0],
  padToleranceM = 4.5,
}: PrimaryFlightDisplayProps) {
  const rollDeg = (telemetry?.pose.roll ?? 0) * RAD_TO_DEG;
  const pitchDeg = (telemetry?.pose.pitch ?? 0) * RAD_TO_DEG;
  const yawRad = telemetry?.pose.yaw ?? 0;
  const headingDeg = normalizeHeadingDeg(yawRad);
  const homeNav = computeHomeNavigation(
    telemetry?.pose.x ?? 0,
    telemetry?.pose.y ?? 0,
    yawRad,
    padCenter[0],
    padCenter[1],
    padToleranceM
  );
  const gs = Math.hypot(telemetry?.velocity.vx ?? 0, telemetry?.velocity.vy ?? 0);
  const agl = telemetry?.pose.agl_m ?? 0;
  const radarAlt = telemetry?.radar_altimeter.distance_m ?? 0;
  const vsi = telemetry?.velocity.vz ?? 0;

  const cmdVx = telemetry?.command_applied.vx_mps ?? 0;
  const cmdVy = telemetry?.command_applied.vy_mps ?? 0;
  const cmdVz = telemetry?.command_applied.vz_mps ?? 0;
  const fdX = Math.max(-44, Math.min(44, -cmdVy * 4));
  const fdY = Math.max(-42, Math.min(42, -(cmdVz - vsi) * 5 - cmdVx * 2));
  const slipPx = Math.max(-10, Math.min(10, (telemetry?.imu.ay ?? 0) * 1.5));

  return (
    <section className="flex flex-col rounded-xl border border-sapphire/45 bg-black p-2">
      <div className="mb-1 flex items-center justify-between px-1 text-[10px]">
        <span className="font-bold uppercase tracking-widest text-neon">
          Booster Primary Flight Display
        </span>
        <span className="text-slate-300/75">
          R {rollDeg.toFixed(1)}° • P {pitchDeg.toFixed(1)}° • H{" "}
          {String(Math.round(headingDeg) % 360).padStart(3, "0")}°
        </span>
      </div>

      <svg viewBox="0 0 400 282" className="w-full select-none bg-black">
        <AirspeedTape cy={PFD_CENTER_Y} groundSpeedMps={gs} />
        <AttitudeIndicator
          cx={PFD_CENTER_X}
          cy={PFD_CENTER_Y}
          rollDeg={rollDeg}
          pitchDeg={pitchDeg}
          fdX={fdX}
          fdY={fdY}
          slipPx={slipPx}
        />
        <HeadingTape
          cx={PFD_CENTER_X}
          headingDeg={headingDeg}
          padBearingDeg={homeNav.bearingDeg}
          padRelativeDeg={homeNav.relativeDeg}
          isOverPad={homeNav.isOverPad}
        />
        <AltitudeTape cy={PFD_CENTER_Y} altitudeM={agl} aglM={radarAlt} />
        <VerticalSpeedTape cy={PFD_CENTER_Y} vsiMps={vsi} />
      </svg>
    </section>
  );
}
