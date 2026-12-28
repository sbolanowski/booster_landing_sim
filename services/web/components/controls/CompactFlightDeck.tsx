"use client";

import { useState } from "react";

import { MasterCautionButton } from "@/components/controls/MasterCautionButton";
import { resetEpisode, setPropulsionArmed, setRecordingState } from "@/lib/apiClient";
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
};

/** Falcon 9 Booster Mission Control Flight Deck with Merlin Arm, TVC divert, Leg Deploy, and FTS. */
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
  const flightLocked = disabled || !propulsionArmed || ftsActive || propDepleted;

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
        control.sendZeroHold();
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
      control.sendZeroHold();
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
    <section className="flex flex-1 flex-col justify-between gap-2 rounded-xl border border-sapphire/45 bg-cockpit-panel p-2.5">
      {/* Merlin Propulsion Arm Switch + Red Propellant Master Caution */}
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          disabled={
            disabled || busy === "arm" || (!propulsionArmed && (ftsActive || propDepleted))
          }
          onClick={() => void handleToggleArm()}
          className={`flex flex-1 flex-col items-center justify-center rounded-lg border-2 px-2 py-1.5 text-center transition disabled:opacity-35 ${
            propulsionArmed
              ? "border-neon bg-neon text-white shadow-[0_0_14px_rgba(31,81,255,0.55)] hover:bg-sapphire"
              : "border-sapphire/65 bg-sapphire-deep/40 text-neon-bright hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          <span className="text-[11px] font-extrabold uppercase tracking-widest">
            {propulsionArmed ? "● MERLIN ARMED" : "○ ARM PROPULSION"}
          </span>
          <span
            className={`text-[8px] font-bold tracking-wider ${
              propulsionArmed ? "text-white/80" : "text-slate-300/65"
            }`}
          >
            {propulsionArmed ? "TVC + GRID FINS LIVE" : "SAFE / ENGINE CUTOFF"}
          </span>
        </button>

        <MasterCautionButton active={lowPropWarn} pct={propPct} />
      </div>

      {/* TVC Authority / Rate Scale Strip */}
      <div className="flex items-center justify-between gap-2 rounded border border-sapphire/35 bg-black px-2 py-1">
        <span className="text-[9.5px] font-bold tracking-wider text-slate-200/80">
          BURN AUTHORITY
        </span>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={config?.testbench_control.min_speed_scale ?? 0.15}
            max={config?.testbench_control.max_speed_scale ?? 1.0}
            step={0.05}
            value={control.speedScale}
            disabled={flightLocked}
            onChange={(e) => control.setSpeedScale(Number(e.target.value))}
            className="w-28 accent-neon"
          />
          <span className="w-9 text-right text-[10px] font-bold text-neon-bright">
            {Math.round(control.speedScale * 100)}%
          </span>
        </div>
      </div>

      {/* Tactile TVC Divert + Burn Climb / Descent Cluster */}
      <div className="grid grid-cols-5 gap-1.5">
        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 0, vy_mps: 0, vz_mps: 0, yaw_rate_radps: 1 })}
          className={`rounded border py-1.5 text-[11px] font-bold ${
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
          className={`rounded border py-1.5 text-[11px] font-bold ${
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
          className={`rounded border py-1.5 text-[11px] font-bold ${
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
          {...bindHold({ vx_mps: 0, vy_mps: 0, vz_mps: 1, yaw_rate_radps: 0 })}
          className={`col-span-2 rounded border py-1.5 text-[11px] font-bold ${
            (keys.has("Space") || keys.has("KeyR")) && !flightLocked
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.5)]"
              : "border-neon/60 bg-sapphire/25 text-white hover:bg-sapphire/45"
          } disabled:opacity-30`}
        >
          ▲ BURN UP (Space)
        </button>

        <button
          type="button"
          disabled={flightLocked}
          {...bindHold({ vx_mps: 0, vy_mps: 1, vz_mps: 0, yaw_rate_radps: 0 })}
          className={`rounded border py-1.5 text-[11px] font-bold ${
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
          className={`rounded border py-1.5 text-[11px] font-bold ${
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
          className={`rounded border py-1.5 text-[11px] font-bold ${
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
          {...bindHold({ vx_mps: 0, vy_mps: 0, vz_mps: -1, yaw_rate_radps: 0 })}
          className={`col-span-2 rounded border py-1.5 text-[11px] font-bold ${
            (keys.has("ShiftLeft") || keys.has("KeyF")) && !flightLocked
              ? "border-amber-300 bg-amber-300 text-black"
              : "border-amber-400/40 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20"
          } disabled:opacity-30`}
        >
          ▼ DESCENT (F)
        </button>
      </div>

      {/* 4 Shock-Absorbing Landing Legs Deployment Control */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => void control.toggleLandingLegs(legsDeployed)}
        className={`w-full rounded border py-1.5 text-[10px] font-extrabold uppercase tracking-widest transition disabled:opacity-35 ${
          legsState === "LOCKED"
            ? "border-neon bg-sapphire/35 text-white hover:bg-sapphire/55"
            : legsState === "DEPLOYING"
              ? "border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse"
              : "border-sapphire/55 bg-black text-neon-bright hover:border-neon hover:bg-sapphire/25"
        }`}
      >
        {legsState === "LOCKED"
          ? "▼ LEGS LOCKED (4/4) — CLICK OR [L] TO STOW"
          : legsState === "DEPLOYING"
            ? "⟳ LANDING LEGS IN TRANSIT..."
            : "▲ LEGS STOWED — CLICK OR [L] TO DEPLOY"}
      </button>

      {/* Quick Actions: Liftoff Pulse, Hold, Record, Full-Size RESET */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          disabled={flightLocked}
          onClick={() => control.triggerAscentPulse()}
          className={`rounded border py-1.5 text-[10px] font-bold transition disabled:opacity-30 ${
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
          onClick={() => control.sendZeroHold()}
          className="rounded border border-sapphire/45 bg-black py-1.5 text-[10px] font-bold text-neon-bright hover:bg-sapphire/25 hover:text-white disabled:opacity-30"
        >
          HOLD
        </button>
        <button
          type="button"
          disabled={disabled || busy === "rec"}
          onClick={() => void handleToggleRec()}
          className={`rounded border py-1.5 text-[10px] font-bold disabled:opacity-35 ${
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
          className="rounded border border-sapphire/65 bg-black py-1.5 text-[10px] font-extrabold tracking-wider text-white hover:border-neon hover:bg-sapphire/25 disabled:opacity-35"
        >
          RESET
        </button>
      </div>

      {/* Prominent Flight Termination System (FTS) */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => void control.triggerFts()}
        className={`w-full rounded-lg border py-1.5 text-xs font-extrabold uppercase tracking-widest transition disabled:opacity-35 ${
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
