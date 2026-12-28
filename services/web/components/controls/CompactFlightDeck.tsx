"use client";

import { useState } from "react";

import { MasterCautionButton } from "@/components/controls/MasterCautionButton";
import { resetEpisode, setMotorsArmed, setRecordingState } from "@/lib/apiClient";
import type { PublicConfig, TelemetryFrame, TeleopCommandPayload } from "@/lib/contracts";
import type { TeleopControlState } from "@/lib/hooks/useTeleopControl";

interface CompactFlightDeckProps {
  config: PublicConfig | null;
  telemetry: TelemetryFrame | null;
  teleop: TeleopControlState;
  disabled: boolean;
  onEpisodeSaved: () => void;
}

const ZERO_VEC: TeleopCommandPayload = {
  vx_mps: 0,
  vy_mps: 0,
  vz_mps: 0,
  yaw_rate_radps: 0,
};

/** Compact tactical flight control deck styled in pure black, Neon Blue (#1F51FF) & Sapphire Blue (#0F52BA). */
export function CompactFlightDeck({
  config,
  telemetry,
  teleop,
  disabled,
  onEpisodeSaved,
}: CompactFlightDeckProps) {
  const [busy, setBusy] = useState<string | null>(null);

  const defaultSeed = config?.default_seed ?? 42;
  const motorsArmed = telemetry?.safety.motors_armed ?? false;
  const estopActive = telemetry?.safety.estop_active ?? false;
  const batterySoc = telemetry?.battery.soc_pct ?? 100;
  const batteryLowCaution = telemetry?.battery.low_warning ?? false;
  const batteryDepleted = (telemetry?.battery.remaining_s ?? 60) <= 0;
  const isRecording = telemetry?.recording ?? false;
  const activeTrick = telemetry?.active_trick ?? null;
  const altitudeM = telemetry?.pose.z ?? 0;
  const flightLocked = disabled || !motorsArmed || estopActive || batteryDepleted;
  const acroLocked = flightLocked || altitudeM < 1.0 || activeTrick !== null;

  const bindHold = (vec: TeleopCommandPayload) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      if (!flightLocked) teleop.setButtonVector(vec);
    },
    onPointerUp: () => teleop.setButtonVector(ZERO_VEC),
    onPointerCancel: () => teleop.setButtonVector(ZERO_VEC),
  });

  const handleToggleArm = async () => {
    if (disabled) return;
    setBusy("arm");
    try {
      if (motorsArmed) {
        teleop.sendZeroHover();
      }
      await setMotorsArmed(!motorsArmed);
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    if (disabled) return;
    setBusy("reset");
    try {
      teleop.sendZeroHover();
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

  const keys = teleop.activeKeys;

  return (
    <section className="flex flex-1 flex-col justify-between gap-2 rounded-xl border border-sapphire/45 bg-cockpit-panel p-2.5">
      {/* Illuminated Neon Blue ARM Switch + Red Master Caution Annunciator */}
      <div className="flex items-stretch gap-2">
        <button
          type="button"
          disabled={
            disabled || busy === "arm" || (!motorsArmed && (estopActive || batteryDepleted))
          }
          onClick={() => void handleToggleArm()}
          className={`flex flex-1 flex-col items-center justify-center rounded-lg border-2 px-2 py-1.5 text-center transition disabled:opacity-35 ${
            motorsArmed
              ? "border-neon bg-neon text-white shadow-[0_0_14px_rgba(31,81,255,0.55)] hover:bg-sapphire"
              : "border-sapphire/65 bg-sapphire-deep/40 text-neon hover:bg-sapphire/25 hover:text-white"
          }`}
        >
          <span className="text-[11px] font-extrabold uppercase tracking-widest">
            {motorsArmed ? "● PROPULSION ARMED" : "○ ARM PROPULSION"}
          </span>
          <span
            className={`text-[8px] font-bold tracking-wider ${
              motorsArmed ? "text-white/80" : "text-slate-300/60"
            }`}
          >
            {motorsArmed ? "CLICK TO DISARM" : "SAFE / DISARMED"}
          </span>
        </button>

        <MasterCautionButton active={batteryLowCaution} socPct={batterySoc} />
      </div>

      {/* Speed / Throttle Scale Strip */}
      <div className="flex items-center justify-between gap-2 rounded border border-sapphire/35 bg-black px-2 py-1">
        <span className="text-[9.5px] font-bold tracking-wider text-slate-200/80">
          THROTTLE SCALE
        </span>
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={config?.teleop.min_speed_scale ?? 0.15}
            max={config?.teleop.max_speed_scale ?? 1.0}
            step={0.05}
            value={teleop.speedScale}
            disabled={flightLocked}
            onChange={(e) => teleop.setSpeedScale(Number(e.target.value))}
            className="w-28 accent-neon"
          />
          <span className="w-9 text-right text-[10px] font-bold text-neon">
            {Math.round(teleop.speedScale * 100)}%
          </span>
        </div>
      </div>

      {/* Tactile D-Pad + Altitude Cluster */}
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
          ▲ CLIMB (Space)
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
          ▼ DESCEND (F)
        </button>
      </div>

      {/* Attitude / Testbench Maneuvers: Z (Roll CCW), X (Flip), C (Roll CW) */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          type="button"
          disabled={acroLocked}
          onClick={() => void teleop.triggerTrick("ROLL_CCW")}
          title="360° Counter-Clockwise Roll (Key Z — requires ≥ 1.0m AGL)"
          className={`rounded border py-1 text-[9.5px] font-bold tracking-wider transition disabled:opacity-30 ${
            activeTrick === "ROLL_CCW"
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.55)]"
              : "border-sapphire/55 bg-sapphire/15 text-neon-bright hover:bg-sapphire/30 hover:text-white"
          }`}
        >
          ↺ ROLL CCW (Z)
        </button>
        <button
          type="button"
          disabled={acroLocked}
          onClick={() => void teleop.triggerTrick("BACKFLIP")}
          title="360° Pitch Flip Maneuver (Key X — requires ≥ 1.0m AGL)"
          className={`rounded border py-1 text-[9.5px] font-bold tracking-wider transition disabled:opacity-30 ${
            activeTrick === "BACKFLIP"
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.55)]"
              : "border-sapphire/55 bg-sapphire/15 text-neon-bright hover:bg-sapphire/30 hover:text-white"
          }`}
        >
          ⟳ FLIP (X)
        </button>
        <button
          type="button"
          disabled={acroLocked}
          onClick={() => void teleop.triggerTrick("ROLL_CW")}
          title="360° Clockwise Roll (Key C — requires ≥ 1.0m AGL)"
          className={`rounded border py-1 text-[9.5px] font-bold tracking-wider transition disabled:opacity-30 ${
            activeTrick === "ROLL_CW"
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.55)]"
              : "border-sapphire/55 bg-sapphire/15 text-neon-bright hover:bg-sapphire/30 hover:text-white"
          }`}
        >
          ↻ ROLL CW (C)
        </button>
      </div>

      {/* Quick Actions: Lift Assist, Hold, Record, Full-Size RESET */}
      <div className="grid grid-cols-4 gap-1.5">
        <button
          type="button"
          disabled={flightLocked}
          onClick={() => teleop.triggerTakeoffAssist()}
          className={`rounded border py-1.5 text-[10px] font-bold transition disabled:opacity-30 ${
            teleop.takeoffActive
              ? "border-neon bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.5)]"
              : "border-neon/60 bg-sapphire/20 text-white hover:bg-sapphire/40"
          }`}
        >
          {teleop.takeoffActive ? "CLIMB..." : "TAKEOFF"}
        </button>
        <button
          type="button"
          disabled={flightLocked}
          onClick={() => teleop.sendZeroHover()}
          className="rounded border border-sapphire/45 bg-black py-1.5 text-[10px] font-bold text-neon-bright hover:bg-sapphire/25 hover:text-white disabled:opacity-30"
        >
          HOVER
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
          title="Reset Episode & Restore Propellant / Battery to 100%"
          className="rounded border border-sapphire/65 bg-black py-1.5 text-[10px] font-extrabold tracking-wider text-white hover:border-neon hover:bg-sapphire/25 disabled:opacity-35"
        >
          RESET
        </button>
      </div>

      {/* Prominent FTS / E-Stop */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => void teleop.triggerEstop()}
        className={`w-full rounded-lg border py-1.5 text-xs font-extrabold uppercase tracking-widest transition disabled:opacity-35 ${
          estopActive
            ? "border-red-400 bg-red-700 text-white"
            : "border-red-500/70 bg-red-600/90 text-white hover:bg-red-500"
        }`}
      >
        {estopActive ? "FTS ABORT LATCHED — CLICK RESET" : "FTS / EMERGENCY STOP (ESC)"}
      </button>
    </section>
  );
}
