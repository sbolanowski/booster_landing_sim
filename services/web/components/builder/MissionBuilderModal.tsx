"use client";

import { useState } from "react";

import {
  launchMissionScenario,
  simulateMissionScenario,
  type MissionScenarioPayload,
} from "@/lib/apiClient";
import type { EpisodeSummary } from "@/lib/contracts";

interface MissionBuilderModalProps {
  open: boolean;
  isReplayOnly: boolean;
  onClose: () => void;
  onLaunchedLive: () => void;
  onSimulatedReplay: (summary: EpisodeSummary) => void;
}

interface MissionPreset {
  id: string;
  label: string;
  badge: string;
  spec: MissionScenarioPayload;
}

const MISSION_PRESETS: readonly MissionPreset[] = [
  {
    id: "wind_shear_lz1",
    label: "Wind Shear Approach — LZ-1",
    badge: "LZ-1 · WIND",
    spec: {
      name: "Wind Shear LZ-1 Approach",
      target_pad: "LZ-1",
      altitude_m: 1400,
      offset_east_m: 420,
      offset_north_m: -120,
      vx_mps: -32,
      vy_mps: 8,
      vz_mps: -55,
      pitch_deg: 10,
      propellant_pct: 70,
      engine_config: 1,
      engine_out_index: null,
      wind_east_mps: 16,
      wind_north_mps: -9,
      wind_shear_scale: 1.8,
      turbulence_intensity: 0.75,
      sea_state: 2.0,
      legs_deployed: false,
      grid_fins_deployed: true,
      seed: 42,
    },
  },
  {
    id: "rough_sea_asds",
    label: "Rough Atlantic Landing — ASDS-01",
    badge: "ASDS-01 · SEA 4",
    spec: {
      name: "Rough Sea ASDS-01 Touchdown",
      target_pad: "ASDS-01",
      altitude_m: 1800,
      offset_east_m: -380,
      offset_north_m: 80,
      vx_mps: 28,
      vy_mps: -6,
      vz_mps: -68,
      pitch_deg: -8,
      propellant_pct: 68,
      engine_config: 1,
      engine_out_index: null,
      wind_east_mps: 12,
      wind_north_mps: 6,
      wind_shear_scale: 1.3,
      turbulence_intensity: 0.65,
      sea_state: 4.2,
      legs_deployed: false,
      grid_fins_deployed: true,
      seed: 77,
    },
  },
  {
    id: "engine_out_recovery",
    label: "3-Merlin Engine-Out Recovery",
    badge: "FAULT · 2/3M",
    spec: {
      name: "Merlin Engine-Out Recovery",
      target_pad: "LZ-1",
      altitude_m: 2200,
      offset_east_m: 520,
      offset_north_m: 40,
      vx_mps: -45,
      vy_mps: -3,
      vz_mps: -85,
      pitch_deg: 12,
      propellant_pct: 82,
      engine_config: 3,
      engine_out_index: 1,
      wind_east_mps: 8,
      wind_north_mps: -4,
      wind_shear_scale: 1.0,
      turbulence_intensity: 0.45,
      sea_state: 2.0,
      legs_deployed: false,
      grid_fins_deployed: true,
      seed: 108,
    },
  },
  {
    id: "supersonic_reentry",
    label: "Supersonic Mach 2.5 Entry Burn",
    badge: "MACH 2.5 · SOOT",
    spec: {
      name: "Supersonic Entry Burn Test",
      target_pad: "ASDS-01",
      altitude_m: 28000,
      offset_east_m: -14000,
      offset_north_m: 0,
      vx_mps: 420,
      vy_mps: 0,
      vz_mps: -640,
      pitch_deg: -24,
      propellant_pct: 95,
      engine_config: 3,
      engine_out_index: null,
      wind_east_mps: 10,
      wind_north_mps: -3,
      wind_shear_scale: 1.5,
      turbulence_intensity: 0.5,
      sea_state: 3.0,
      legs_deployed: false,
      grid_fins_deployed: false,
      seed: 2026,
    },
  },
];

/**
 * Interactive aerospace Mission Builder allowing custom initial kinematics, Merlin cluster
 * & Engine-Out faults, 3D Dryden wind shear, Atlantic sea state, and target pad selection
 * (`LZ-1` or `ASDS-01`) with instant Live Launch or headless Replay generation.
 */
export function MissionBuilderModal({
  open,
  isReplayOnly,
  onClose,
  onLaunchedLive,
  onSimulatedReplay,
}: MissionBuilderModalProps) {
  const [form, setForm] = useState<MissionScenarioPayload>(MISSION_PRESETS[0].spec);
  const [busyMode, setBusyMode] = useState<"live" | "sim" | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const updateField = <K extends keyof MissionScenarioPayload>(
    key: K,
    value: MissionScenarioPayload[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleLaunchLive = async () => {
    if (isReplayOnly || busyMode) return;
    setBusyMode("live");
    setErrorMsg(null);
    try {
      await launchMissionScenario(form);
      onLaunchedLive();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to launch live scenario.");
    } finally {
      setBusyMode(null);
    }
  };

  const handleSimulateReplay = async () => {
    if (isReplayOnly || busyMode) return;
    setBusyMode("sim");
    setErrorMsg(null);
    try {
      const res = await simulateMissionScenario(form);
      onSimulatedReplay(res.summary);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to simulate replay scenario.");
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-neon/55 bg-[#050a14] shadow-[0_0_40px_rgba(31,81,255,0.28)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-sapphire/40 bg-cockpit-panel px-4 py-3">
          <div>
            <h2 className="font-display text-xs font-bold uppercase tracking-widest text-neon">
              Mission Builder · Custom Flight Scenario
            </h2>
            <p className="text-[10.5px] text-slate-300/75">
              Configure initial kinematics, 3D Dryden wind shear, Atlantic sea state, Merlin
              cluster &amp; faults, then launch live or simulate a replayable flight plan.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-sapphire/50 bg-black px-2.5 py-1 text-[10px] font-bold uppercase text-slate-300 hover:border-neon hover:text-white"
          >
            Close
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-[11px]">
          {/* Quick Presets */}
          <div>
            <span className="mb-1.5 block text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
              Quick Aerospace Presets
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {MISSION_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setForm(preset.spec)}
                  className="flex flex-col items-start rounded-lg border border-sapphire/45 bg-black/80 px-2.5 py-2 text-left transition hover:border-neon hover:bg-sapphire/20"
                >
                  <span className="rounded bg-sapphire/25 px-1.5 py-0.5 font-mono text-[8.5px] font-bold text-neon-bright">
                    {preset.badge}
                  </span>
                  <span className="mt-1 text-[10px] font-semibold text-white">
                    {preset.label}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Identity & Target Pad */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-sapphire/35 bg-black/60 p-3 sm:grid-cols-3">
            <label className="sm:col-span-2">
              <span className="mb-1 block text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                Mission Name
              </span>
              <input
                type="text"
                value={form.name}
                onChange={(e) => updateField("name", e.target.value)}
                className="w-full rounded-lg border border-sapphire/45 bg-[#040812] px-2.5 py-1.5 font-mono text-[11px] text-white outline-none focus:border-neon"
              />
            </label>

            <div>
              <span className="mb-1 block text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                Target Landing Zone
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {(["LZ-1", "ASDS-01"] as const).map((pad) => (
                  <button
                    key={pad}
                    type="button"
                    onClick={() => updateField("target_pad", pad)}
                    className={`rounded-lg border py-1.5 font-mono text-[10.5px] font-bold transition ${
                      form.target_pad === pad
                        ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
                        : "border-sapphire/45 bg-[#040812] text-slate-300 hover:border-neon"
                    }`}
                  >
                    {pad}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Initial Kinematics */}
          <div className="rounded-xl border border-sapphire/35 bg-black/60 p-3">
            <span className="mb-2 block text-[9.5px] font-bold uppercase tracking-wider text-neon-bright">
              Initial State &amp; Trajectory Kinematics
            </span>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <label>
                <span className="text-[9px] text-slate-400">Altitude AGL (m)</span>
                <input
                  type="number"
                  min={0}
                  max={80000}
                  step={50}
                  value={form.altitude_m}
                  onChange={(e) => updateField("altitude_m", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
              <label>
                <span className="text-[9px] text-slate-400">East Offset ΔX (m)</span>
                <input
                  type="number"
                  min={-120000}
                  max={120000}
                  step={25}
                  value={form.offset_east_m}
                  onChange={(e) => updateField("offset_east_m", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
              <label>
                <span className="text-[9px] text-slate-400">North Offset ΔY (m)</span>
                <input
                  type="number"
                  min={-40000}
                  max={40000}
                  step={25}
                  value={form.offset_north_m}
                  onChange={(e) => updateField("offset_north_m", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
              <label>
                <span className="text-[9px] text-slate-400">Pitch Angle (deg)</span>
                <input
                  type="number"
                  min={-85}
                  max={85}
                  step={1}
                  value={form.pitch_deg}
                  onChange={(e) => updateField("pitch_deg", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
              <label>
                <span className="text-[9px] text-slate-400">Velocity Vx East (m/s)</span>
                <input
                  type="number"
                  min={-2200}
                  max={2200}
                  step={5}
                  value={form.vx_mps}
                  onChange={(e) => updateField("vx_mps", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
              <label>
                <span className="text-[9px] text-slate-400">Velocity Vy North (m/s)</span>
                <input
                  type="number"
                  min={-800}
                  max={800}
                  step={5}
                  value={form.vy_mps}
                  onChange={(e) => updateField("vy_mps", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
              <label>
                <span className="text-[9px] text-slate-400">Vertical Vz (m/s)</span>
                <input
                  type="number"
                  min={-1400}
                  max={1000}
                  step={5}
                  value={form.vz_mps}
                  onChange={(e) => updateField("vz_mps", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
              <label>
                <span className="text-[9px] text-slate-400">Propellant (%)</span>
                <input
                  type="number"
                  min={5}
                  max={100}
                  step={5}
                  value={form.propellant_pct}
                  onChange={(e) => updateField("propellant_pct", Number(e.target.value))}
                  className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                />
              </label>
            </div>
          </div>

          {/* Propulsion, Wind Shear & Atlantic Ocean Sea State */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-sapphire/35 bg-black/60 p-3">
              <span className="mb-2 block text-[9.5px] font-bold uppercase tracking-wider text-neon-bright">
                Merlin Propulsion &amp; Faults
              </span>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-300">Active Merlin Cluster</span>
                  <div className="flex gap-1">
                    {([1, 3, 9] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => updateField("engine_config", cnt)}
                        className={`rounded border px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                          form.engine_config === cnt
                            ? "border-neon bg-neon text-white"
                            : "border-sapphire/45 bg-[#040812] text-slate-300"
                        }`}
                      >
                        {cnt}M
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-300">Engine-Out Failure</span>
                  <button
                    type="button"
                    onClick={() =>
                      updateField("engine_out_index", form.engine_out_index === null ? 1 : null)
                    }
                    className={`rounded border px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                      form.engine_out_index !== null
                        ? "border-rose-500 bg-rose-500/25 text-rose-200"
                        : "border-sapphire/45 bg-[#040812] text-slate-300"
                    }`}
                  >
                    {form.engine_out_index !== null ? "OUTER #1 FAILED" : "NOMINAL"}
                  </button>
                </div>

                <div className="flex items-center gap-4 pt-1">
                  <label className="flex items-center gap-1.5 text-[10px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={form.grid_fins_deployed}
                      onChange={(e) => updateField("grid_fins_deployed", e.target.checked)}
                    />
                    Grid Fins Unfolded
                  </label>
                  <label className="flex items-center gap-1.5 text-[10px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={form.legs_deployed}
                      onChange={(e) => updateField("legs_deployed", e.target.checked)}
                    />
                    Legs Deployed
                  </label>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-sapphire/35 bg-black/60 p-3">
              <span className="mb-2 block text-[9.5px] font-bold uppercase tracking-wider text-neon-bright">
                3D Dryden Wind &amp; Atlantic Sea State
              </span>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="text-[9px] text-slate-400">Wind East (m/s)</span>
                  <input
                    type="number"
                    min={-40}
                    max={40}
                    step={1}
                    value={form.wind_east_mps}
                    onChange={(e) => updateField("wind_east_mps", Number(e.target.value))}
                    className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                  />
                </label>
                <label>
                  <span className="text-[9px] text-slate-400">Wind North (m/s)</span>
                  <input
                    type="number"
                    min={-40}
                    max={40}
                    step={1}
                    value={form.wind_north_mps}
                    onChange={(e) => updateField("wind_north_mps", Number(e.target.value))}
                    className="mt-0.5 w-full rounded border border-sapphire/45 bg-[#040812] px-2 py-1 font-mono text-white"
                  />
                </label>
                <label>
                  <span className="text-[9px] text-slate-400">
                    Turbulence ({Math.round(form.turbulence_intensity * 100)}%)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={form.turbulence_intensity}
                    onChange={(e) => updateField("turbulence_intensity", Number(e.target.value))}
                    className="mt-1.5 w-full accent-neon"
                  />
                </label>
                <label>
                  <span className="text-[9px] text-slate-400">
                    ASDS Sea State ({form.sea_state.toFixed(1)})
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.2}
                    value={form.sea_state}
                    onChange={(e) => updateField("sea_state", Number(e.target.value))}
                    className="mt-1.5 w-full accent-neon"
                  />
                </label>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-500/60 bg-rose-500/15 px-3 py-2 text-[10.5px] text-rose-200">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sapphire/40 bg-cockpit-panel px-4 py-3">
          <span className="font-mono text-[9.5px] text-slate-400">
            6-DoF MuJoCo · Wind Shear 0-15 km · Dryden Gusts · Crush-Core Legs
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isReplayOnly || busyMode !== null}
              onClick={() => void handleLaunchLive()}
              className="rounded-lg border border-sapphire/70 bg-sapphire/25 px-3.5 py-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-white transition hover:border-neon hover:bg-sapphire/45 disabled:opacity-35"
            >
              {busyMode === "live" ? "Launching..." : "Launch Live"}
            </button>
            <button
              type="button"
              disabled={isReplayOnly || busyMode !== null}
              onClick={() => void handleSimulateReplay()}
              className="rounded-lg border border-neon bg-neon px-4 py-1.5 text-[10.5px] font-extrabold uppercase tracking-wider text-white shadow-[0_0_16px_rgba(31,81,255,0.45)] transition hover:bg-sapphire disabled:opacity-35"
            >
              {busyMode === "sim" ? "Simulating 6-DoF..." : "Simulate & Save Replay"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
