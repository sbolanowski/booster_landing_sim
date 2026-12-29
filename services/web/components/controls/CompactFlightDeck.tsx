"use client";

import { useState } from "react";

import { MasterCautionButton } from "@/components/controls/MasterCautionButton";
import {
  resetEpisode,
  setPropulsionArmed,
  setPropulsionConfig,
  setRecordingState,
} from "@/lib/apiClient";
import type { BoosterCommandPayload, PublicConfig, TelemetryFrame } from "@/lib/contracts";
import type { BoosterControlState } from "@/lib/hooks/useBoosterControl";

interface CompactFlightDeckProps {
  config: PublicConfig | null;
  telemetry: TelemetryFrame | null;
  control: BoosterControlState;
  disabled: boolean;
  onEpisodeSaved: () => void;
}

const ZERO_VEC: BoosterCommandPayload = {
  vx_mps: 0,
  vy_mps: 0,
  vz_mps: 0,
  yaw_rate_radps: 0,
  throttle_cmd: 0,
};

const THROTTLE_PRESETS: readonly number[] = [0, 20, 40, 50, 70, 100];
const BAR_SEGMENTS = 20;

/**
 * Falcon 9 Booster Mission Control Flight Deck featuring Merlin Arm switch, KSP-style
 * segmented throttle gauge with discrete power detents (`0 / 20 / 40 / 50 / 70 / 100%`),
 * momentary Space burn, TVC/RCS divert pad, 4-leg deploy control, and FTS.
 */
export function CompactFlightDeck({
  config,
  telemetry,
  control,
  disabled,
  onEpisodeSaved,
}: CompactFlightDeckProps) {
  const [busy, setBusy] = useState<string | null>(null);

  const defaultSeed = config?.default_seed ?? 42;
  const propulsionArmed = telemetry?.safety.propulsion_armed ?? false;
  const ftsActive = telemetry?.safety.fts_active ?? false;
  const propPct = telemetry?.propulsion.propellant_pct ?? 100;
  const lowPropWarn = telemetry?.avionics_bus.low_propellant_warning ?? false;
  const propDepleted = telemetry?.safety.propellant_depleted ?? false;
  const isRecording = telemetry?.recording ?? false;
  const legsState = telemetry?.surfaces.legs_state ?? "LOCKED";
  const legsDeployed = legsState !== "STOWED";
  const finsState = telemetry?.surfaces.grid_fins_state ?? "DEPLOYED";
  const finsDeployed = finsState !== "STOWED";
  const overrideActive = telemetry?.safety.attitude_override ?? false;
  const flightLocked = disabled || !propulsionArmed || ftsActive || propDepleted;

  const actualThrottlePct = Math.round((telemetry?.propulsion.throttle ?? 0) * 100);
  const thrustKn = telemetry?.propulsion.thrust_kn ?? 0;
  const engineConfig = (telemetry?.propulsion.engine_config ?? 1) as 1 | 3 | 9;
  const activeEngines = telemetry?.propulsion.active_engines ?? engineConfig;
  const engineOutIndex = telemetry?.propulsion.engine_out_index ?? null;
  const crushTripped = telemetry?.surfaces.crush_core_tripped ?? false;
  const windVec = telemetry?.aerothermal.wind_enu_mps ?? [0, 0, 0];
  const windSpeedMps = Math.hypot(windVec[0] ?? 0, windVec[1] ?? 0);

  const handleEngineCluster = async (nextCfg: 1 | 3 | 9) => {
    if (disabled) return;
    setBusy("eng");
    try {
      await setPropulsionConfig(nextCfg, nextCfg === 1 ? null : engineOutIndex);
    } finally {
      setBusy(null);
    }
  };

  const handleToggleEngineOut = async () => {
    if (disabled) return;
    setBusy("eng");
    try {
      const targetCfg: 1 | 3 | 9 = engineConfig === 1 ? 3 : engineConfig;
      const nextOut = engineOutIndex === null ? 1 : null;
      await setPropulsionConfig(targetCfg, nextOut);
    } finally {
      setBusy(null);
    }
  };

  const bindHold = (vec: BoosterCommandPayload) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      if (!flightLocked) control.setButtonVector(vec);
    },
    onPointerUp: () => control.setButtonVector(ZERO_VEC),
    onPointerCancel: () => control.setButtonVector(ZERO_VEC),
  });

  const handleToggleArm = async () => {
    if (disabled) return;
    setBusy("arm");
    try {
      if (propulsionArmed) {
        control.cutThrottle();
      }
      await setPropulsionArmed(!propulsionArmed);
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    if (disabled) return;
    setBusy("reset");
    try {
      control.cutThrottle();
      await resetEpisode(defaultSeed, false);
      onEpisodeSaved();
    } finally {
      setBusy(null);
    }
  };

  const handleToggleRec = async () => {
    if (disabled) return;
    const next = !isRecording;
    setBusy("rec");
    try {
      await setRecordingState(next);
      if (!next) window.setTimeout(onEpisodeSaved, 350);
    } finally {
      setBusy(null);
    }
  };

  const keys = control.activeKeys;

  return (
    <section className="flex min-h-0 flex-1 flex-col justify-between gap-1.5 overflow-y-auto rounded-xl border border-sapphire/45 bg-cockpit-panel p-2">
      {/* Merlin Propulsion Arm Switch + Red Propellant Master Caution */}
      <div className="flex items-stretch gap-1.5">
        <button
          type="button"
          disabled={
            disabled || busy === "arm" || (!propulsionArmed && (ftsActive || propDepleted))
          }
          onClick={() => void handleToggleArm()}
          className={`flex flex-1 flex-col items-center justify-center rounded-lg border-2 px-2 py-1 text-center transition disabled:opacity-35 ${
            propulsionArmed
              ? "border-neon bg-neon text-white shadow-[0_0_14px_rgba(31,81,255,0.55)] hover:bg-sapphire"
              : "border-sapphire/65 bg-sapphire-deep/40 text-neon-bright hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          <span className="text-[10.5px] font-extrabold uppercase tracking-widest">
            {propulsionArmed ? "● MERLIN ARMED" : "○ ARM PROPULSION"}
          </span>
          <span
            className={`text-[7.5px] font-bold tracking-wider ${
              propulsionArmed ? "text-white/80" : "text-slate-300/65"
            }`}
          >
            {propulsionArmed ? "TVC + RCS + THROTTLE LIVE" : "SAFE / ENGINE CUTOFF"}
          </span>
        </button>

        <MasterCautionButton active={lowPropWarn} pct={propPct} />
      </div>

      {/* KSP-Style Segmented Merlin Propulsion Throttle Meter & Detents (Replaces Slider) */}
      <div className="flex flex-col gap-1 rounded-lg border border-sapphire/45 bg-black p-1.5">
        <div className="flex items-center justify-between text-[9px] font-bold">
          <span className="uppercase tracking-widest text-slate-300/85">
            MERLIN THROTTLE
          </span>
          <span className="font-mono text-neon-bright">
            {actualThrottlePct}% • {thrustKn.toFixed(0)} kN
          </span>
        </div>

        {/* 20-Segment Interactive Illuminated Power Bar */}
        <div className="grid gap-0.5" style={{ gridTemplateColumns: "repeat(20, minmax(0, 1fr))" }}>
          {Array.from({ length: BAR_SEGMENTS }).map((_, idx) => {
            const segPct = (idx + 1) * 5;
            const litLive = actualThrottlePct >= segPct - 2 && actualThrottlePct > 0;
            const litCmd = control.effectiveThrottlePct >= segPct - 2 && control.effectiveThrottlePct > 0;
            let barClass = "bg-slate-900 border-sapphire/25";
            if (litLive) {
              barClass =
                segPct > 85
                  ? "bg-sky-300 border-sky-200 shadow-[0_0_6px_rgba(56,189,248,0.85)]"
                  : segPct > 45
                    ? "bg-neon border-neon-bright shadow-[0_0_5px_rgba(31,81,255,0.75)]"
                    : "bg-sapphire border-neon/70";
            } else if (litCmd) {
              barClass = "bg-neon/30 border-neon/50";
            }

            return (
              <button
                key={segPct}
                type="button"
                disabled={flightLocked}
                title={`Set Merlin Throttle ${segPct}%`}
                onClick={() => control.setThrottlePct(segPct)}
                className={`h-2.5 rounded-[2px] border transition ${barClass} disabled:opacity-35`}
              />
            );
          })}
        </div>

        {/* KSP Discrete Propulsion Detent Presets: 0% / 20% / 40% / 50% / 70% / 100% */}
        <div className="grid grid-cols-6 gap-1">
          {THROTTLE_PRESETS.map((preset) => {
            const active = control.throttlePct === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={flightLocked}
                onClick={() => control.setThrottlePct(preset)}
                className={`rounded border py-0.5 font-mono text-[9px] font-extrabold transition disabled:opacity-30 ${
                  active
                    ? preset === 0
                      ? "border-slate-300 bg-slate-800 text-white"
                      : "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.55)]"
                    : "border-sapphire/45 bg-cockpit-panel text-slate-300 hover:border-neon hover:text-white"
                }`}
              >
                {preset === 0 ? "CUT" : `${preset}%`}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tactile TVC/RCS Attitude Divert + Momentary Burn / Engine Cut Cluster */}
      <div className="grid grid-cols-5 gap-1">
        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 0, vy_mps: 0, vz_mps: 0, yaw_rate_radps: 1 })}
          className={`rounded border py-1 text-[10.5px] font-bold ${
            keys.has("KeyQ") && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
              : "border-sapphire/45 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
          } disabled:opacity-30`}
        >
          Q ↺
        </button>
        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 1, vy_mps: 0, vz_mps: 0, yaw_rate_radps: 0 })}
          className={`rounded border py-1 text-[10.5px] font-bold ${
            (keys.has("KeyW") || keys.has("ArrowUp")) && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
              : "border-sapphire/45 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
          } disabled:opacity-30`}
        >
          W ↑
        </button>
        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 0, vy_mps: 0, vz_mps: 0, yaw_rate_radps: -1 })}
          className={`rounded border py-1 text-[10.5px] font-bold ${
            keys.has("KeyE") && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
              : "border-sapphire/45 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
          } disabled:opacity-30`}
        >
          E ↻
        </button>
        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 0, vy_mps: 0, vz_mps: 0, yaw_rate_radps: 0, throttle_cmd: 0.7 })}
          className={`col-span-2 rounded border py-1 text-[10px] font-extrabold ${
            keys.has("Space") && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_12px_rgba(31,81,255,0.6)]"
              : "border-neon/65 bg-sapphire/25 text-white hover:bg-sapphire/45"
          } disabled:opacity-30`}
        >
          ▲ BURN 70% (Space)
        </button>

        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 0, vy_mps: 1, vz_mps: 0, yaw_rate_radps: 0 })}
          className={`rounded border py-1 text-[10.5px] font-bold ${
            (keys.has("KeyA") || keys.has("ArrowLeft")) && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
              : "border-sapphire/45 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
          } disabled:opacity-30`}
        >
          A ←
        </button>
        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: -1, vy_mps: 0, vz_mps: 0, yaw_rate_radps: 0 })}
          className={`rounded border py-1 text-[10.5px] font-bold ${
            (keys.has("KeyS") || keys.has("ArrowDown")) && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
              : "border-sapphire/45 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
          } disabled:opacity-30`}
        >
          S ↓
        </button>
        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 0, vy_mps: -1, vz_mps: 0, yaw_rate_radps: 0 })}
          className={`rounded border py-1 text-[10.5px] font-bold ${
            (keys.has("KeyD") || keys.has("ArrowRight")) && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_8px_rgba(31,81,255,0.45)]"
              : "border-sapphire/45 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
          } disabled:opacity-30`}
        >
          D →
        </button>
        <button
          type="button"
          disabled={flightLocked}
          onClick={() => control.cutThrottle()}
          className="col-span-2 rounded border border-amber-400/50 bg-amber-400/10 py-1 text-[10px] font-extrabold text-amber-300 hover:bg-amber-400/25 disabled:opacity-30"
        >
          ■ MECO CUT (X)
        </button>
      </div>

      {/* Merlin 1 / 3 / 9 Cluster Selector + Engine-Out Fault Injection + Live Wind/Crush */}
      <div className="flex items-center justify-between gap-1 rounded-lg border border-sapphire/40 bg-black/90 px-1.5 py-1">
        <div className="flex items-center gap-1">
          <span className="text-[8px] font-bold uppercase tracking-wider text-slate-400">
            ENG
          </span>
          {([1, 3, 9] as const).map((cnt) => (
            <button
              key={cnt}
              type="button"
              disabled={disabled || busy === "eng"}
              onClick={() => void handleEngineCluster(cnt)}
              title={`Configure ${cnt} active Merlin 1D engine(s)`}
              className={`rounded border px-1.5 py-0.5 font-mono text-[8.5px] font-extrabold transition disabled:opacity-35 ${
                engineConfig === cnt
                  ? "border-neon bg-neon text-white shadow-[0_0_6px_rgba(31,81,255,0.5)]"
                  : "border-sapphire/40 bg-cockpit-panel text-slate-300 hover:border-neon hover:text-white"
              }`}
            >
              {cnt}M
            </button>
          ))}
          <button
            type="button"
            disabled={disabled || busy === "eng"}
            onClick={() => void handleToggleEngineOut()}
            title="Inject or clear an asymmetric outer Merlin Engine-Out failure"
            className={`rounded border px-1.5 py-0.5 font-mono text-[8px] font-extrabold uppercase transition disabled:opacity-35 ${
              engineOutIndex !== null
                ? "border-rose-500 bg-rose-500/25 text-rose-200 animate-pulse"
                : "border-sapphire/35 bg-cockpit-panel text-slate-400 hover:border-rose-400/60 hover:text-rose-200"
            }`}
          >
            {engineOutIndex !== null ? `OUT #${engineOutIndex}` : "ENG-OUT"}
          </button>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-[8.5px] tabular-nums">
          <span className="text-sky-300" title="Live 3D Dryden horizontal wind speed">
            W {windSpeedMps.toFixed(0)}m/s
          </span>
          <span className="text-slate-400">{activeEngines}/{engineConfig}</span>
          {crushTripped && (
            <span
              className="rounded border border-amber-400 bg-amber-500/25 px-1 text-[7.5px] font-extrabold text-amber-200"
              title="Aluminum honeycomb leg crush-core permanently compressed (>2.2 m/s impact)"
            >
              CRUSH
            </span>
          )}
        </div>
      </div>

      {/* 4 Landing Legs, 4 Titanium Grid Fins Deployment & Flight Control Attitude Override */}
      <div className="grid grid-cols-3 gap-1">
        <button
          type="button"
          disabled={disabled}
          onClick={() => void control.toggleLandingLegs(legsDeployed)}
          title="Deploy or stow the 4 shock-absorbing carbon landing legs [L]"
          className={`rounded border py-1 text-[8.5px] font-extrabold uppercase tracking-wider transition disabled:opacity-35 ${
            legsState === "LOCKED"
              ? "border-neon bg-sapphire/35 text-white hover:bg-sapphire/55"
              : legsState === "DEPLOYING"
                ? "border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse"
                : "border-sapphire/55 bg-black text-neon-bright hover:border-neon hover:bg-sapphire/25"
          }`}
        >
          {legsState === "LOCKED"
            ? "▼ LEGS [L]"
            : legsState === "DEPLOYING"
              ? "⟳ LEGS..."
              : "▲ LEGS [L]"}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => void control.toggleGridFins(finsDeployed)}
          title="Unfold (90°) or stow flat the 4 cast-titanium aerodynamic grid fins [G]"
          className={`rounded border py-1 text-[8.5px] font-extrabold uppercase tracking-wider transition disabled:opacity-35 ${
            finsState === "DEPLOYED"
              ? "border-neon bg-sapphire/35 text-white hover:bg-sapphire/55"
              : finsState === "DEPLOYING"
                ? "border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse"
                : "border-sapphire/55 bg-black text-neon-bright hover:border-neon hover:bg-sapphire/25"
          }`}
        >
          {finsState === "DEPLOYED"
            ? "✦ FINS OUT [G]"
            : finsState === "DEPLOYING"
              ? "⟳ FINS..."
              : "▾ FINS IN [G]"}
        </button>
        <button
          type="button"
          disabled={disabled || ftsActive}
          onClick={() => void control.toggleAttitudeOverride(overrideActive)}
          title={
            overrideActive
              ? "Override ACTIVE: 360° unlimited pitch/roll via WASD (Click or [O] to re-enable 20° SAS limit)"
              : "SAS 20° Tilt Limit ACTIVE (Click or [O] to engage 360° Flight Control Override)"
          }
          className={`rounded border py-1 text-[8.5px] font-extrabold uppercase tracking-wider transition disabled:opacity-35 ${
            overrideActive
              ? "border-amber-400 bg-amber-500/25 text-amber-200 shadow-[0_0_10px_rgba(245,158,11,0.35)] hover:bg-amber-500/40"
              : "border-sapphire/55 bg-black text-slate-300 hover:border-amber-400/70 hover:text-amber-200"
          }`}
        >
          {overrideActive ? "● OVR 360° [O]" : "○ SAS 20° [O]"}
        </button>
      </div>

      {/* Quick Actions: Liftoff Hop, Full Burn Z, Record, Reset */}
      <div className="grid grid-cols-4 gap-1">
        <button
          type="button"
          disabled={flightLocked}
          onClick={() => control.triggerAscentPulse()}
          className={`rounded border py-1 text-[9.5px] font-bold transition disabled:opacity-30 ${
            control.burnPulseActive
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.5)]"
              : "border-neon/60 bg-sapphire/20 text-white hover:bg-sapphire/40"
          }`}
        >
          {control.burnPulseActive ? "BURN..." : "HOP"}
        </button>
        <button
          type="button"
          disabled={flightLocked}
          onClick={() => control.setThrottlePct(100)}
          className="rounded border border-sapphire/55 bg-black py-1 text-[9.5px] font-bold text-neon-bright hover:bg-sapphire/25 hover:text-white disabled:opacity-30"
        >
          MAX (Z)
        </button>
        <button
          type="button"
          disabled={disabled || busy === "rec"}
          onClick={() => void handleToggleRec()}
          className={`rounded border py-1 text-[9.5px] font-bold disabled:opacity-35 ${
            isRecording
              ? "border-rose-500 bg-rose-500/20 text-rose-300"
              : "border-sapphire/45 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          {isRecording ? "■ SAVE" : "● REC"}
        </button>
        <button
          type="button"
          disabled={disabled || busy === "reset"}
          onClick={() => void handleReset()}
          title="Reset Booster on LZ-1 & Refuel Propellant to 100%"
          className="rounded border border-sapphire/65 bg-black py-1 text-[9.5px] font-extrabold tracking-wider text-white hover:border-neon hover:bg-sapphire/25 disabled:opacity-35"
        >
          RESET
        </button>
      </div>

      {/* Prominent Flight Termination System (FTS) */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => void control.triggerFts()}
        className={`w-full rounded-lg border py-1 text-[11px] font-extrabold uppercase tracking-widest transition disabled:opacity-35 ${
          ftsActive
            ? "border-red-400 bg-red-700 text-white"
            : "border-red-500/70 bg-red-600/90 text-white hover:bg-red-500"
        }`}
      >
        {ftsActive ? "FTS ABORT LATCHED — CLICK RESET" : "FLIGHT TERMINATION / FTS (ESC)"}
      </button>
    </section>
  );
}
