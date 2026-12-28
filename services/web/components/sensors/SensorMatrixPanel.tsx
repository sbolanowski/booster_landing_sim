"use client";

import { RAD_TO_DEG } from "@/lib/constants";
import type { PadFiducialSummary, TelemetryFrame } from "@/lib/contracts";

interface SensorMatrixPanelProps {
  telemetry: TelemetryFrame | null;
  fiducials: PadFiducialSummary[];
  expectedMarkerIds: number[];
}

/** Displays multi-scale LZ-1 pad lock, Merlin propulsion/TVC, aerothermal/plasma, and IMU data. */
export function SensorMatrixPanel({
  telemetry,
  fiducials,
  expectedMarkerIds,
}: SensorMatrixPanelProps) {
  const detectedSet = new Set(fiducials.map((m) => m.marker_id));
  const prop = telemetry?.propulsion;
  const aero = telemetry?.aerothermal;
  const surf = telemetry?.surfaces;

  return (
    <div className="flex h-full min-h-0 flex-col justify-between gap-2 overflow-hidden rounded-xl border border-sapphire/45 bg-cockpit-panel p-3 text-[10px]">
      {/* Nested 8-Marker Multi-Scale LZ-1 Pad Vision */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="font-bold uppercase tracking-wider text-neon">
            LZ-1 Multi-Scale Fiducials
          </span>
          <div className="flex flex-wrap gap-1">
            {expectedMarkerIds.map((id) => (
              <span
                key={id}
                className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                  detectedSet.has(id)
                    ? "bg-neon text-white ring-1 ring-neon"
                    : "bg-black text-slate-500 ring-1 ring-sapphire/30"
                }`}
              >
                {id < 4 ? `M${id}` : `μ${id}`}
              </span>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-4 gap-1 text-center text-[9px]">
          <div className="rounded border border-sapphire/30 bg-black py-1">
            <div className="text-[8px] text-slate-400">THROTTLE</div>
            <div className="font-bold text-neon-bright">
              {((prop?.throttle ?? 0) * 100).toFixed(0)}%
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-black py-1">
            <div className="text-[8px] text-slate-400">THRUST</div>
            <div className="font-bold text-white">{(prop?.thrust_kn ?? 0).toFixed(0)} kN</div>
          </div>
          <div className="rounded border border-sapphire/30 bg-black py-1">
            <div className="text-[8px] text-slate-400">TVC P/Y</div>
            <div className="font-bold text-white">
              {(prop?.tvc_pitch_deg ?? 0).toFixed(1)}°/{(prop?.tvc_yaw_deg ?? 0).toFixed(1)}°
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-black py-1">
            <div className="text-[8px] text-slate-400">LEGS</div>
            <div className="font-bold text-neon-bright">{surf?.legs_state ?? "LOCKED"}</div>
          </div>
        </div>
      </div>

      {/* Aerothermodynamics & Plasma Sheath Card */}
      <div className="rounded-lg border border-sapphire/40 bg-black p-2 text-[9.5px]">
        <div className="mb-1 flex items-center justify-between">
          <span className="font-bold text-neon">AEROTHERMAL &amp; PLASMA SHEATH</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[8.5px] font-bold ${
              aero?.plasma_blackout
                ? "bg-orange-600 text-white"
                : "bg-sapphire/25 text-neon-bright"
            }`}
          >
            {aero?.plasma_blackout ? "GPS BLACKOUT" : "RF NOMINAL"}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1.5 text-center">
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[8px] text-slate-400">MACH</div>
            <div className="font-bold text-white">{(aero?.mach ?? 0).toFixed(2)}</div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[8px] text-slate-400">DYN Q</div>
            <div className="font-bold text-white">
              {(aero?.dynamic_pressure_kpa ?? 0).toFixed(1)}kPa
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[8px] text-slate-400">HEAT q̇</div>
            <div className="font-bold text-amber-300">
              {(aero?.heat_flux_kwpm2 ?? 0).toFixed(1)}
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[8px] text-slate-400">TPS K</div>
            <div className="font-bold text-white">{(aero?.tps_temp_k ?? 293).toFixed(0)}K</div>
          </div>
        </div>
      </div>

      {/* Live Kinematics, Mass & IMU (Standard RGB Axis Colors: X=Red, Y=Green, Z=Blue) */}
      <div className="grid grid-cols-2 gap-2 text-[9.5px]">
        <div className="rounded-lg border border-sapphire/40 bg-black p-2">
          <div className="mb-1 font-bold text-neon">POSE &amp; MASS</div>
          <div className="text-red-400">X: {(telemetry?.pose.x ?? 0).toFixed(2)} m</div>
          <div className="text-green-400">Y: {(telemetry?.pose.y ?? 0).toFixed(2)} m</div>
          <div className="text-sky-400">AGL: {(telemetry?.pose.agl_m ?? 0).toFixed(2)} m</div>
          <div className="text-slate-200">
            R/P: {((telemetry?.pose.roll ?? 0) * RAD_TO_DEG).toFixed(1)}° /{" "}
            {((telemetry?.pose.pitch ?? 0) * RAD_TO_DEG).toFixed(1)}°
          </div>
          <div className="text-neon-bright">
            MASS: {((prop?.total_mass_kg ?? 27000) / 1000).toFixed(2)} t
          </div>
        </div>
        <div className="rounded-lg border border-sapphire/40 bg-black p-2">
          <div className="mb-1 font-bold text-neon">IMU &amp; RADAR ALT</div>
          <div className="text-red-400">ax: {(telemetry?.imu.ax ?? 0).toFixed(2)} m/s²</div>
          <div className="text-green-400">ay: {(telemetry?.imu.ay ?? 0).toFixed(2)} m/s²</div>
          <div className="text-sky-400">az: {(telemetry?.imu.az ?? 0).toFixed(2)} m/s²</div>
          <div className="text-slate-200">
            FIN: {(surf?.grid_fins_deg ?? [0, 0, 0, 0]).map((v) => v.toFixed(0)).join("/")}°
          </div>
          <div className="text-sky-400">
            RAD: {(telemetry?.radar_altimeter.distance_m ?? 0).toFixed(1)}m{" "}
            {telemetry?.radar_altimeter.valid ? "✓" : "✕"}
          </div>
        </div>
      </div>

      {/* Touchdown Verdict */}
      {telemetry?.last_landing && (
        <div className="flex items-center justify-between rounded-lg border border-sapphire/40 bg-black px-2.5 py-1.5 text-[9px]">
          <span
            className={`rounded px-1.5 py-0.5 font-bold ${
              telemetry.last_landing.classification === "SOFT_LANDING"
                ? "bg-neon text-white"
                : "bg-red-500/25 text-red-300"
            }`}
          >
            {telemetry.last_landing.classification}
          </span>
          <span className="text-slate-200">
            vz {telemetry.last_landing.impact_vz_mps.toFixed(2)} m/s
          </span>
          <span className="text-neon-bright">
            err {telemetry.last_landing.landing_error_m.toFixed(2)} m
          </span>
          <span
            className={
              telemetry.last_landing.on_pad
                ? "font-bold text-neon-bright"
                : "font-bold text-amber-300"
            }
          >
            {telemetry.last_landing.on_pad ? "ON LZ-1" : "OFF PAD"}
          </span>
        </div>
      )}

      {/* Simulator Engine Health */}
      <div className="flex items-center justify-between rounded-lg border border-sapphire/40 bg-black px-2.5 py-1.5 text-[9px] tabular-nums">
        <span className="font-bold uppercase tracking-wider text-slate-400">SIM HEALTH</span>
        <span
          className={`font-bold ${
            (telemetry?.performance?.sim_rtf ?? 0) >= 0.9
              ? "text-neon-bright"
              : (telemetry?.performance?.sim_rtf ?? 0) >= 0.6
                ? "text-amber-300"
                : "text-red-400"
          }`}
        >
          RTF {(telemetry?.performance?.sim_rtf ?? 0).toFixed(2)}x
        </span>
        <span className="text-white">
          {(telemetry?.performance?.physics_hz ?? 0).toFixed(0)} Hz
        </span>
        <span className="text-slate-300">
          CAM {(telemetry?.performance?.camera_fps ?? 0).toFixed(1)} fps
        </span>
      </div>
    </div>
  );
}
