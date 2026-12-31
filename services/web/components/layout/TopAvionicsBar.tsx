"use client";

import Link from "next/link";

import { MasterCautionButton } from "@/components/controls/MasterCautionButton";
import { setPropulsionArmed } from "@/lib/apiClient";
import type { PublicConfig, TelemetryFrame } from "@/lib/contracts";

export type CockpitScreen = "flight" | "arena" | "sensors" | "replay";

interface TopAvionicsBarProps {
  config: PublicConfig | null;
  screen: CockpitScreen;
  onSelectScreen: (screen: CockpitScreen) => void;
  isReplayOnly: boolean;
  activeTelemetry: TelemetryFrame | null;
  liveTelemetry: TelemetryFrame | null;
  cmdWsConnected: boolean;
  cmdLatencyMs: number | null;
  telemWsConnected: boolean;
  telemetryEncoding?: "msgpack" | "json";
  camWsConnected: boolean;
  onOpenMissionBuilder?: () => void;
  targetFps?: 30 | 60;
  onToggleTargetFps?: () => void;
  audioEnabled?: boolean;
  onToggleAudio?: () => void;
}

/** Top SpaceX Mission Control bar with LOX/RP-1 propellant gauge, ARM PROPULSION, and FTS caution. */
export function TopAvionicsBar({
  config,
  screen,
  onSelectScreen,
  isReplayOnly,
  activeTelemetry,
  liveTelemetry,
  cmdWsConnected,
  cmdLatencyMs,
  telemWsConnected,
  telemetryEncoding = "msgpack",
  camWsConnected,
  onOpenMissionBuilder,
  targetFps = 60,
  onToggleTargetFps,
  audioEnabled = false,
  onToggleAudio,
}: TopAvionicsBarProps) {
  const isReplayScreen = screen === "replay";
  const propulsionArmed = liveTelemetry?.safety.propulsion_armed ?? false;
  const prop = activeTelemetry?.propulsion;
  const bus = activeTelemetry?.avionics_bus;
  const propPct = prop?.propellant_pct ?? 100.0;
  const propKg = prop?.propellant_mass_kg ?? (config?.booster.initial_propellant_kg ?? 4800.0);
  const thrustKn = prop?.thrust_kn ?? 0.0;
  const lowPropWarn = bus?.low_propellant_warning ?? false;

  const navTabs: ReadonlyArray<{
    id: CockpitScreen;
    label: string;
    keyHint: string;
    disabled?: boolean;
  }> = [
    { id: "flight", label: "Reentry HUD", keyHint: "1", disabled: isReplayOnly },
    { id: "arena", label: "3D Booster Twin", keyHint: "2", disabled: isReplayOnly },
    { id: "sensors", label: "Sensors & Cams", keyHint: "3", disabled: isReplayOnly },
    { id: "replay", label: "Replay & Audit", keyHint: "4" },
  ];

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 rounded-xl border border-sapphire/45 bg-cockpit-panel px-3">
      <div className="flex items-center gap-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-neon/65 bg-sapphire-deep text-[10px] font-extrabold text-white shadow-[0_0_10px_rgba(31,81,255,0.3)]">
          BL
        </div>
        <div className="leading-tight">
          <h1 className="text-[11px] font-bold tracking-wider text-neon">booster_landing_sim</h1>
          <p className="text-[9px] text-slate-300/65">
            {config ? `${config.mission_name} • ${config.landing_pad.name}` : "Connecting..."}
          </p>
        </div>

        <nav className="ml-2 flex items-center gap-1 rounded-lg border border-sapphire/35 bg-black p-0.5">
          {navTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              disabled={tab.disabled}
              onClick={() => onSelectScreen(tab.id)}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[10px] font-semibold tracking-wide transition ${
                screen === tab.id
                  ? "bg-neon text-white shadow-[0_0_10px_rgba(31,81,255,0.45)]"
                  : "text-slate-300/80 hover:bg-sapphire/25 hover:text-white disabled:opacity-30"
              }`}
            >
              <span
                className={`rounded px-1 text-[9px] ${
                  screen === tab.id
                    ? "bg-black/30 text-white"
                    : "border border-sapphire/40 bg-black text-neon"
                }`}
              >
                {tab.keyHint}
              </span>
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* LOX/RP-1 Propellant Gauge + ARM PROPULSION + Master Caution */}
      <div className="hidden items-center gap-2.5 xl:flex">
        <div className="flex w-[240px] shrink-0 flex-col gap-0.5 font-mono tabular-nums">
          <div className="flex items-center justify-between text-[9.5px]">
            <span className="whitespace-nowrap text-slate-200/85">
              PROP {propPct.toFixed(0)}% • {propKg.toFixed(0)}kg
            </span>
            <span
              className={`w-[64px] text-right font-bold whitespace-nowrap ${
                lowPropWarn ? "text-red-400" : "text-neon-bright"
              }`}
            >
              {thrustKn.toFixed(0)} kN
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full border border-sapphire/45 bg-black">
            <div
              className={`h-full transition-all ${
                lowPropWarn ? "bg-red-500" : "bg-gradient-to-r from-sapphire to-neon"
              }`}
              style={{ width: `${Math.max(0, Math.min(100, propPct))}%` }}
            />
          </div>
        </div>

        {!isReplayOnly && !isReplayScreen && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void setPropulsionArmed(!propulsionArmed).catch(() => undefined)}
              disabled={
                !propulsionArmed &&
                ((liveTelemetry?.safety.fts_active ?? false) ||
                  (liveTelemetry?.safety.propellant_depleted ?? false))
              }
              className={`w-[126px] shrink-0 rounded-md border py-1 text-center text-[9.5px] font-extrabold uppercase tracking-wider transition disabled:opacity-35 ${
                propulsionArmed
                  ? "border-neon bg-neon text-white shadow-[0_0_12px_rgba(31,81,255,0.5)] hover:bg-sapphire"
                  : "border-sapphire/65 bg-black text-neon-bright hover:bg-sapphire/25 hover:text-white"
              }`}
            >
              {propulsionArmed ? "MERLIN ARMED" : "ARM PROPULSION"}
            </button>
            <MasterCautionButton active={lowPropWarn} pct={propPct} compact />
          </div>
        )}
      </div>

      {/* Status Pills & Studio Route */}
      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[9.5px] tabular-nums">
        <span
          className={`min-w-[136px] whitespace-nowrap rounded px-2 py-0.5 text-center font-bold ${
            activeTelemetry?.safety.fts_active
              ? "border border-red-500 bg-red-500/20 text-red-300"
              : "border border-neon/50 bg-sapphire/20 text-white"
          }`}
        >
          {activeTelemetry?.reentry_phase ?? "TESTBENCH"}
        </span>

        {!isReplayOnly && (
          <>
            <span
              className={`rounded border px-1.5 py-0.5 ${
                cmdWsConnected
                  ? "border-sapphire/65 bg-sapphire/20 text-neon-bright"
                  : "border-sapphire/25 bg-black text-slate-500"
              }`}
              title="Low-latency WebSocket command RTT"
            >
              CMD {cmdWsConnected ? (cmdLatencyMs ? `${cmdLatencyMs}ms` : "WS") : "OFF"}
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 ${
                telemWsConnected
                  ? "border-sapphire/65 bg-sapphire/20 text-neon-bright"
                  : "border-sapphire/25 bg-black text-slate-500"
              }`}
              title={
                activeTelemetry?.performance
                  ? `Wire: ${telemetryEncoding.toUpperCase()} | Sim RTF: ${activeTelemetry.performance.sim_rtf.toFixed(2)}x | Physics: ${activeTelemetry.performance.physics_hz.toFixed(0)} Hz`
                  : "Telemetry WebSocket stream"
              }
            >
              {telemetryEncoding === "msgpack" && telemWsConnected ? "BIN" : "TEL"}
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 ${
                camWsConnected
                  ? "border-sapphire/65 bg-sapphire/20 text-neon-bright"
                  : "border-sapphire/25 bg-black text-slate-500"
              }`}
              title={
                activeTelemetry?.performance
                  ? `OSMesa Camera: ${activeTelemetry.performance.camera_fps.toFixed(1)} fps | Adaptive JPEG Q${activeTelemetry.performance.jpeg_quality ?? 80}`
                  : "Dual-camera WebSocket stream"
              }
            >
              CAM
            </span>
          </>
        )}

        {onOpenMissionBuilder && !isReplayOnly && (
          <button
            type="button"
            onClick={onOpenMissionBuilder}
            title="Configure custom Mission Builder scenario (altitude, wind, sea state, faults)"
            className="rounded border border-neon/70 bg-neon/20 px-2 py-1 text-[9.5px] font-bold text-white transition hover:bg-neon/40"
          >
            + Builder
          </button>
        )}

        <Link
          href="/training"
          className="rounded border border-sapphire/50 bg-black px-2 py-1 text-[9.5px] text-slate-200 hover:border-neon hover:bg-sapphire/20 hover:text-white"
        >
          Studio →
        </Link>

        {onToggleTargetFps && (
          <button
            type="button"
            onClick={onToggleTargetFps}
            title={
              targetFps === 30
                ? "Eco thermal mode (30 FPS cap) — click to switch to 60 FPS"
                : "Smooth mode (60 FPS cap) — click to switch to 30 FPS Eco mode"
            }
            className={`w-[58px] shrink-0 whitespace-nowrap rounded border px-2 py-1 text-center text-[9.5px] font-extrabold tracking-wider transition ${
              targetFps === 30
                ? "border-emerald-400/75 bg-emerald-500/20 text-emerald-300 shadow-[0_0_8px_rgba(16,185,129,0.3)] hover:bg-emerald-500/30"
                : "border-neon/65 bg-sapphire/25 text-neon-bright hover:border-neon hover:bg-neon/30 hover:text-white"
            }`}
          >
            {targetFps} FPS
          </button>
        )}

        {onToggleAudio && (
          <button
            type="button"
            onClick={onToggleAudio}
            title={
              audioEnabled
                ? "Procedural aerospace WebAudio active (Merlin roar, sonic boom, RCS & callouts) — click to mute"
                : "Procedural aerospace WebAudio muted — click to enable sound effects"
            }
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded border px-2 py-1 text-[9.5px] font-extrabold tracking-wider transition ${
              audioEnabled
                ? "border-sky-400/80 bg-sky-500/25 text-sky-200 shadow-[0_0_8px_rgba(56,189,248,0.35)] hover:bg-sky-500/35 hover:text-white"
                : "border-sapphire/45 bg-black text-slate-400 hover:border-sapphire hover:text-slate-200"
            }`}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3 w-3 shrink-0"
            >
              <path d="M2.5 6h2.8l3.2-2.8v9.6L5.3 10H2.5z" />
              {audioEnabled ? (
                <>
                  <path d="M11 5.5a3.2 3.2 0 0 1 0 5" />
                  <path d="M12.8 3.6a5.6 5.6 0 0 1 0 8.8" />
                </>
              ) : (
                <>
                  <path d="M11 5.5l3.5 5" />
                  <path d="M14.5 5.5L11 10.5" />
                </>
              )}
            </svg>
            <span>{audioEnabled ? "SFX" : "MUTE"}</span>
          </button>
        )}
      </div>
    </header>
  );
}
