"use client";

import {
  computeBoosterKinematics,
  computeRocketElevationDeg,
  computeRocketTiltDeg,
} from "@/lib/avionics";
import type { PadFiducialSummary, TelemetryFrame } from "@/lib/contracts";
import { formatDistanceParts, formatSpeedParts } from "@/lib/units";

interface SensorMatrixPanelProps {
  telemetry: TelemetryFrame | null;
  fiducials: PadFiducialSummary[];
  expectedMarkerIds: number[];
}

/**
 * High-density aerospace sensor matrix displaying KSP-style horizontal/vertical velocities,
 * TWR/TTI, Merlin propulsion/TVC/mass/CoM, 4-leg contacts, aerothermal/plasma sheath,
 * 6-axis IMU accel+gyro, radar altimeter, 4 grid fins, 28V bus, and multi-scale LZ-1 vision.
 */
export function SensorMatrixPanel({
  telemetry,
  fiducials,
  expectedMarkerIds,
}: SensorMatrixPanelProps) {
  const detectedSet = new Set(fiducials.map((m) => m.marker_id));
  const pose = telemetry?.pose;
  const vel = telemetry?.velocity;
  const prop = telemetry?.propulsion;
  const aero = telemetry?.aerothermal;
  const surf = telemetry?.surfaces;
  const imu = telemetry?.imu;
  const bus = telemetry?.avionics_bus;

  const aglM = pose?.agl_m ?? 0;
  const kin = computeBoosterKinematics(
    vel?.vx ?? 0,
    vel?.vy ?? 0,
    vel?.vz ?? 0,
    aglM,
    prop?.thrust_kn ?? 0,
    prop?.total_mass_kg ?? 34200
  );
  const elevDeg = computeRocketElevationDeg(
    pose?.qw ?? 1,
    pose?.qx ?? 0,
    pose?.qy ?? 0,
    pose?.qz ?? 0
  );
  const tiltDeg = computeRocketTiltDeg(
    pose?.qw ?? 1,
    pose?.qx ?? 0,
    pose?.qy ?? 0,
    pose?.qz ?? 0
  );
  const padDistM = Math.hypot(pose?.x ?? 0, pose?.y ?? 0);
  const padDistFmt = formatDistanceParts(padDistM);
  const hVelFmt = formatSpeedParts(kin.horizontalSpeedMps);
  const vVelFmt = formatSpeedParts(kin.verticalSpeedMps, true);
  const totVelFmt = formatSpeedParts(kin.totalSpeedMps);
  const xFmt = formatDistanceParts(pose?.x ?? 0);
  const yFmt = formatDistanceParts(pose?.y ?? 0);
  const aglFmt = formatDistanceParts(Math.max(0, aglM));
  const radFmt = formatDistanceParts(Math.max(0, telemetry?.radar_altimeter.distance_m ?? 0));
  const vxFmt = formatSpeedParts(vel?.vx ?? 0);
  const vyFmt = formatSpeedParts(vel?.vy ?? 0);
  const vzFmt = formatSpeedParts(vel?.vz ?? 0);
  const legContacts = surf?.leg_contacts ?? [false, false, false, false];
  const windVec = aero?.wind_enu_mps ?? [0, 0, 0];
  const windSpeedMps = Math.hypot(windVec[0] ?? 0, windVec[1] ?? 0);
  const gustMps = aero?.wind_gust_mps ?? 0;
  const sootPct = Math.round((aero?.soot_index ?? 0) * 100);
  const slosh = prop?.slosh_offset_m ?? [0, 0];
  const sloshMagCm = Math.hypot(slosh[0] ?? 0, slosh[1] ?? 0) * 100;
  const od = telemetry?.ocean_deck;
  const crushTripped = surf?.crush_core_tripped ?? false;
  const vsiColor =
    kin.verticalSpeedMps < -8.0
      ? "text-red-400"
      : kin.verticalSpeedMps < -2.2
        ? "text-amber-300"
        : "text-neon-bright";

  return (
    <div className="flex h-full min-h-0 flex-col justify-between gap-1.5 overflow-hidden rounded-xl border border-sapphire/45 bg-cockpit-panel p-2.5 text-[9.5px] tabular-nums">
      {/* 1. KSP-Style Velocity & Flight Dynamics Strip */}
      <div className="rounded-lg border border-sapphire/45 bg-black p-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="font-bold uppercase tracking-wider text-neon">
            Velocities &amp; Flight Dynamics
          </span>
          <span className="font-mono text-[8.5px] text-slate-300">
            ELV +{elevDeg.toFixed(1)}° • TILT {tiltDeg.toFixed(1)}° • PAD {padDistFmt.text}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1 text-center">
          <div className="rounded border border-sapphire/35 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">H-VEL ({hVelFmt.unit})</div>
            <div className="font-bold text-neon-bright">{hVelFmt.value}</div>
          </div>
          <div className="rounded border border-sapphire/35 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">V-VEL ({vVelFmt.unit})</div>
            <div className={`font-bold ${vsiColor}`}>{vVelFmt.value}</div>
          </div>
          <div className="rounded border border-sapphire/35 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">TOT ({totVelFmt.unit})</div>
            <div className="font-bold text-white">{totVelFmt.value}</div>
          </div>
          <div className="rounded border border-sapphire/35 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">TWR</div>
            <div className="font-bold text-neon-bright">{kin.twr.toFixed(2)}</div>
          </div>
          <div className="rounded border border-sapphire/35 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">TTI / G</div>
            <div className="font-bold text-amber-300">
              {kin.timeToImpactS !== null ? `${kin.timeToImpactS.toFixed(1)}s` : `${(aero?.g_load_axial ?? 1).toFixed(1)}g`}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Merlin Propulsion, Variable Mass, TVC & 4-Leg Contacts */}
      <div className="rounded-lg border border-sapphire/40 bg-black p-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="font-bold uppercase tracking-wider text-neon">
            Merlin Propulsion &amp; Legs
          </span>
          <div className="flex items-center gap-1">
            <span className="text-[8px] font-bold text-slate-400">{surf?.legs_state ?? "LOCKED"}</span>
            {legContacts.map((hit, idx) => (
              <span
                key={idx}
                className={`rounded px-1 py-0.2 text-[8px] font-bold ${
                  hit
                    ? "bg-neon text-white"
                    : "bg-cockpit-panel text-slate-500 ring-1 ring-sapphire/30"
                }`}
              >
                L{idx + 1}
              </span>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-5 gap-1 text-center text-[9px]">
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">THROT</div>
            <div className="font-bold text-neon-bright">
              {((prop?.throttle ?? 0) * 100).toFixed(0)}%
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">THRUST</div>
            <div className="font-bold text-white">{(prop?.thrust_kn ?? 0).toFixed(0)}kN</div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">ISP</div>
            <div className="font-bold text-white">{(prop?.isp_s ?? 282).toFixed(0)}s</div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">MASS/CoM</div>
            <div className="font-bold text-slate-100">
              {((prop?.total_mass_kg ?? 34200) / 1000).toFixed(1)}t
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">TVC P/Y</div>
            <div className="font-bold text-white">
              {(prop?.tvc_pitch_deg ?? 0).toFixed(1)}/{(prop?.tvc_yaw_deg ?? 0).toFixed(1)}°
            </div>
          </div>
        </div>
      </div>

      {/* 3. Aerothermodynamics, Atmosphere & Plasma Sheath */}
      <div className="rounded-lg border border-sapphire/40 bg-black p-2">
        <div className="mb-1 flex items-center justify-between">
          <span className="font-bold uppercase tracking-wider text-neon">
            Aerothermal &amp; Plasma Sheath
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[8px] font-bold ${
              aero?.plasma_blackout
                ? "animate-pulse bg-red-600 text-white"
                : "bg-sapphire/25 text-neon-bright"
            }`}
          >
            {aero?.plasma_blackout
              ? `GPS BLACKOUT · ${(aero?.plasma_frequency_ghz ?? 0).toFixed(2)} GHz`
              : `f_p ${(aero?.plasma_frequency_ghz ?? 0).toFixed(2)} GHz`}
          </span>
        </div>
        <div className="grid grid-cols-5 gap-1 text-center text-[9px]">
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">MACH</div>
            <div className="font-bold text-white">{(aero?.mach ?? 0).toFixed(2)}</div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">DYN-Q</div>
            <div className="font-bold text-white">
              {(aero?.dynamic_pressure_kpa ?? 0).toFixed(1)}kPa
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">WIND/GUST</div>
            <div className="font-bold text-sky-300">
              {windSpeedMps.toFixed(0)}/{gustMps.toFixed(0)}m/s
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">TPS / SOOT</div>
            <div className="font-bold text-amber-300">
              {(aero?.tps_temp_k ?? 293).toFixed(0)}K·{sootPct}%
            </div>
          </div>
          <div className="rounded border border-sapphire/30 bg-cockpit-panel py-1">
            <div className="text-[7.5px] text-slate-400">SLOSH/SEA</div>
            <div className={`font-bold ${crushTripped ? "text-amber-300" : "text-sky-300"}`}>
              {sloshMagCm.toFixed(0)}cm·{(od?.heave_m ?? 0).toFixed(1)}m
            </div>
          </div>
        </div>
      </div>

      {/* 4. Raw 6-Axis IMU, Radar Altimeter, Grid Fins, ENU Pose & 28V Bus */}
      <div className="grid grid-cols-2 gap-1.5 text-[9px]">
        <div className="rounded-lg border border-sapphire/40 bg-black p-1.5">
          <div className="mb-0.5 font-bold text-neon">ENU POSE &amp; VEL VECTOR</div>
          <div className="flex justify-between">
            <span className="text-red-400">X {xFmt.value}{xFmt.unit}</span>
            <span className="text-red-300">vx {vxFmt.value}{vxFmt.unit}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-green-400">Y {yFmt.value}{yFmt.unit}</span>
            <span className="text-green-300">vy {vyFmt.value}{vyFmt.unit}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-sky-400">AGL {aglFmt.value}{aglFmt.unit}</span>
            <span className="text-sky-300">vz {vzFmt.value}{vzFmt.unit}</span>
          </div>
          <div className="flex justify-between text-slate-300">
            <span>CoM {(prop?.com_z_from_base_m ?? 18.6).toFixed(2)}m</span>
            <span>
              {(bus?.bus_voltage_v ?? 28.0).toFixed(1)}V/{(bus?.bus_current_a ?? 6.5).toFixed(0)}A
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-sapphire/40 bg-black p-1.5">
          <div className="mb-0.5 font-bold text-neon">6-AXIS IMU, RADAR &amp; FINS</div>
          <div className="flex justify-between">
            <span className="text-red-400">ax {(imu?.ax ?? 0).toFixed(1)}</span>
            <span className="text-slate-300">gx {(imu?.gx ?? 0).toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-green-400">ay {(imu?.ay ?? 0).toFixed(1)}</span>
            <span className="text-slate-300">gy {(imu?.gy ?? 0).toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-sky-400">az {(imu?.az ?? 0).toFixed(1)}</span>
            <span className="text-slate-300">gz {(imu?.gz ?? 0).toFixed(2)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-sky-400">
              RAD {radFmt.value}{radFmt.unit}{" "}
              {telemetry?.radar_altimeter.valid ? "✓" : "✕"}
            </span>
            <span className="text-slate-200">
              F:{(surf?.grid_fins_deg ?? [0, 0, 0, 0]).map((v) => v.toFixed(0)).join("/")}°
            </span>
          </div>
        </div>
      </div>

      {/* 5. Multi-Scale LZ-1 Vision Lock + Touchdown Verdict + Sim Engine Health */}
      <div className="flex items-center justify-between gap-1.5 rounded-lg border border-sapphire/40 bg-black px-2 py-1 text-[8.5px]">
        <div className="flex items-center gap-0.5">
          <span className="mr-1 font-bold text-neon">LZ-1</span>
          {expectedMarkerIds.map((id) => (
            <span
              key={id}
              className={`rounded px-1 py-0.2 text-[8px] font-bold ${
                detectedSet.has(id)
                  ? "bg-neon text-white"
                  : "bg-cockpit-panel text-slate-600"
              }`}
            >
              {id < 4 ? `M${id}` : `μ${id}`}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {telemetry?.last_landing && (
            <span
              className={`rounded px-1 py-0.2 font-bold ${
                telemetry.last_landing.classification === "SOFT_LANDING"
                  ? "bg-neon text-white"
                  : "bg-red-500/25 text-red-300"
              }`}
            >
              {telemetry.last_landing.classification === "SOFT_LANDING" ? "SOFT" : "HARD"}{" "}
              {telemetry.last_landing.impact_vz_mps.toFixed(1)}m/s
            </span>
          )}
          <span className="font-bold text-neon-bright">
            RTF {(telemetry?.performance?.sim_rtf ?? 0).toFixed(2)}x
          </span>
          <span className="text-slate-300">
            {(telemetry?.performance?.physics_hz ?? 0).toFixed(0)}Hz
          </span>
        </div>
      </div>
    </div>
  );
}
