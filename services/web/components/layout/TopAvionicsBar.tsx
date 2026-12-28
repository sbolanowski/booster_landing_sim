"use client";

import Link from "next/link";

import { MasterCautionButton } from "@/components/controls/MasterCautionButton";
import { setMotorsArmed } from "@/lib/apiClient";
import type { PublicConfig, TelemetryFrame } from "@/lib/contracts";

export type CockpitScreen = "flight" | "arena" | "sensors" | "replay";

interface TopAvionicsBarProps {
  config: PublicConfig | null;
  screen: CockpitScreen;
  onSelectScreen: (screen: CockpitScreen) => void;
  isReplayOnly: boolean;
  activeTelemetry: TelemetryFrame | null;
  liveTelemetry: TelemetryFrame | null;
  teleopWsConnected: boolean;
  teleopLatencyMs: number | null;
  telemWsConnected: boolean;
  camWsConnected: boolean;
}

/** Compact top avionics bar styled with Neon Blue (#1F51FF) & Sapphire Blue (#0F52BA). */
export function TopAvionicsBar({
  config,
  screen,
  onSelectScreen,
  isReplayOnly,
  activeTelemetry,
  liveTelemetry,
  teleopWsConnected,
  teleopLatencyMs,
  telemWsConnected,
  camWsConnected,
}: TopAvionicsBarProps) {
  const isReplayScreen = screen === "replay";
  const motorsArmed = liveTelemetry?.safety.motors_armed ?? false;
  const battery = activeTelemetry?.battery;
  const batPct = battery?.soc_pct ?? 100.0;
  const batVolt = battery?.voltage_v ?? (config?.battery?.full_voltage_v ?? 12.6);
  const batCurr = battery?.current_a ?? 0.0;
  const batRem = battery?.remaining_s ?? (config?.timing.autonomy_budget_s ?? 60.0);

  const navTabs: ReadonlyArray<{
    id: CockpitScreen;
    label: string;
    keyHint: string;
    disabled?: boolean;
  }> = [
    { id: "flight", label: "Flight HUD", keyHint: "1", disabled: isReplayOnly },
    { id: "arena", label: "Digital Twin", keyHint: "2", disabled: isReplayOnly },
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
            {config ? `${config.mission_name} • P${config.phase}` : "Connecting..."}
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

      {/* Reserve Gauge + Fixed-Width ARM Button + Red Master Caution */}
      <div className="hidden items-center gap-2.5 xl:flex">
        <div className="flex min-w-[230px] flex-col gap-0.5">
          <div className="flex items-center justify-between text-[9.5px]">
            <span className="text-slate-200/85">
              BAT {batPct.toFixed(0)}% • {batVolt.toFixed(1)}V • {batCurr.toFixed(1)}A
            </span>
            <span
              className={
                battery?.low_warning
                  ? "font-bold text-red-400"
                  : "font-bold text-neon"
              }
            >
              {batRem.toFixed(1)}s
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full border border-sapphire/45 bg-black">
            <div
              className={`h-full transition-all ${
                battery?.low_warning ? "bg-red-500" : "bg-gradient-to-r from-sapphire to-neon"
              }`}
              style={{ width: `${Math.max(0, Math.min(100, batPct))}%` }}
            />
          </div>
        </div>

        {!isReplayOnly && !isReplayScreen && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void setMotorsArmed(!motorsArmed).catch(() => undefined)}
              disabled={
                !motorsArmed && ((liveTelemetry?.safety.estop_active ?? false) || batRem <= 0)
              }
              className={`w-[116px] shrink-0 rounded-md border py-1 text-center text-[9.5px] font-extrabold uppercase tracking-wider transition disabled:opacity-35 ${
                motorsArmed
                  ? "border-neon bg-neon text-white shadow-[0_0_12px_rgba(31,81,255,0.5)] hover:bg-sapphire"
                  : "border-sapphire/65 bg-black text-neon hover:bg-sapphire/25 hover:text-white"
              }`}
            >
              {motorsArmed ? "ARMED" : "ARM PROPULSION"}
            </button>
            <MasterCautionButton
              active={battery?.low_warning ?? false}
              socPct={batPct}
              compact
            />
          </div>
        )}
      </div>

      {/* Status Pills & Studio Route */}
      <div className="flex items-center gap-1.5 text-[9.5px]">
        <span
          className={`rounded px-2 py-0.5 font-bold ${
            activeTelemetry?.safety.estop_active
              ? "border border-red-500 bg-red-500/20 text-red-300"
              : "border border-neon/50 bg-sapphire/20 text-white"
          }`}
        >
          {activeTelemetry?.mode ?? "DISARMED"}
        </span>

        {!isReplayOnly && (
          <>
            <span
              className={`rounded border px-1.5 py-0.5 ${
                teleopWsConnected
                  ? "border-sapphire/65 bg-sapphire/20 text-neon-bright"
                  : "border-sapphire/25 bg-black text-slate-500"
              }`}
              title="Low-latency WebSocket command RTT"
            >
              CMD {teleopWsConnected ? (teleopLatencyMs ? `${teleopLatencyMs}ms` : "WS") : "OFF"}
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 ${
                telemWsConnected
                  ? "border-sapphire/65 bg-sapphire/20 text-neon-bright"
                  : "border-sapphire/25 bg-black text-slate-500"
              }`}
              title={
                activeTelemetry?.performance
                  ? `Sim RTF: ${activeTelemetry.performance.sim_rtf.toFixed(2)}x | Physics: ${activeTelemetry.performance.physics_hz.toFixed(0)} Hz`
                  : "Telemetry WebSocket stream"
              }
            >
              TEL
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 ${
                camWsConnected
                  ? "border-sapphire/65 bg-sapphire/20 text-neon-bright"
                  : "border-sapphire/25 bg-black text-slate-500"
              }`}
              title={
                activeTelemetry?.performance
                  ? `OSMesa Camera: ${activeTelemetry.performance.camera_fps.toFixed(1)} fps`
                  : "Dual-camera WebSocket stream"
              }
            >
              CAM
            </span>
          </>
        )}

        <Link
          href="/training"
          className="rounded border border-sapphire/50 bg-black px-2 py-1 text-[9.5px] text-slate-200 hover:border-neon hover:bg-sapphire/20 hover:text-white"
        >
          Studio →
        </Link>
      </div>
    </header>
  );
}
