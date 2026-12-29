"use client";

import { THEME_COLORS } from "@/lib/constants";
import type { TelemetryFrame } from "@/lib/contracts";
import { formatDistanceParts, formatSpeedParts } from "@/lib/units";

interface TranslucentTelemetryOverlayProps {
  history: TelemetryFrame[];
  telemetry: TelemetryFrame | null;
  hasBottomBroadcastOverlay?: boolean;
}

interface MiniOverlayChartProps {
  title: string;
  primaryLabel: string;
  primaryValue: string;
  primaryColor: string;
  primarySeries: number[];
  secondaryLabel?: string;
  secondaryValue?: string;
  secondaryColor?: string;
  secondarySeries?: number[];
  minSpan?: number;
}

function buildPolyline(values: number[], minVal: number, maxVal: number): string {
  if (values.length < 2) return "";
  const w = 220;
  const h = 44;
  const denomX = Math.max(1, values.length - 1);
  const spanY = Math.max(1e-6, maxVal - minVal);
  return values
    .map((val, idx) => {
      const x = (idx / denomX) * w;
      const y = h - 3 - ((val - minVal) / spanY) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function MiniOverlayChart({
  title,
  primaryLabel,
  primaryValue,
  primaryColor,
  primarySeries,
  secondaryLabel,
  secondaryValue,
  secondaryColor = "#facc15",
  secondarySeries,
  minSpan = 1.0,
}: MiniOverlayChartProps) {
  const pMin = primarySeries.length > 0 ? Math.min(...primarySeries) : 0;
  let pMax = primarySeries.length > 0 ? Math.max(...primarySeries) : minSpan;
  if (pMax - pMin < minSpan) pMax = pMin + minSpan;

  let sMin = 0;
  let sMax = 1;
  if (secondarySeries && secondarySeries.length > 0) {
    sMin = Math.min(...secondarySeries);
    sMax = Math.max(...secondarySeries);
    if (sMax - sMin < 1.0) sMax = sMin + 1.0;
  }

  return (
    <div className="rounded-lg border border-sapphire/40 bg-[#040916]/65 px-2.5 py-1.5 backdrop-blur-sm">
      <div className="flex items-center justify-between gap-1 font-mono text-[8.5px] font-bold uppercase tracking-wider">
        <span className="text-slate-300/90">{title}</span>
        <span className="tabular-nums text-white" style={{ color: primaryColor }}>
          {primaryLabel} {primaryValue}
        </span>
      </div>
      <svg viewBox="0 0 220 44" className="my-1 h-[42px] w-full overflow-visible">
        <line x1="0" y1="22" x2="220" y2="22" stroke="rgba(59,130,246,0.16)" strokeDasharray="3 3" strokeWidth="1" />
        <line x1="0" y1="42" x2="220" y2="42" stroke="rgba(59,130,246,0.22)" strokeWidth="1" />
        {secondarySeries && secondarySeries.length >= 2 && (
          <polyline
            fill="none"
            stroke={secondaryColor}
            strokeWidth="1.4"
            strokeOpacity="0.88"
            points={buildPolyline(secondarySeries, sMin, sMax)}
          />
        )}
        {primarySeries.length >= 2 && (
          <polyline
            fill="none"
            stroke={primaryColor}
            strokeWidth="1.8"
            points={buildPolyline(primarySeries, pMin, pMax)}
          />
        )}
      </svg>
      {secondaryLabel && secondaryValue && (
        <div className="flex items-center justify-between font-mono text-[8px] tabular-nums">
          <span className="text-slate-400">
            MIN {pMin.toFixed(1)} • MAX {pMax.toFixed(1)}
          </span>
          <span className="font-bold" style={{ color: secondaryColor }}>
            {secondaryLabel} {secondaryValue}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Translucent left-side flight telemetry charts overlay for the 3D Booster Twin viewport.
 * Displays live G-Force & Max-Q, TPS Heatshield Temp & Heat Flux, Speed & Mach, and
 * Merlin Thrust & Propellant with translucent glass opacity so the 3D scene stays visible.
 */
export function TranslucentTelemetryOverlay({
  history,
  telemetry,
  hasBottomBroadcastOverlay = false,
}: TranslucentTelemetryOverlayProps) {
  const frames = history.length > 0 ? history : telemetry ? [telemetry] : [];
  const latest = telemetry ?? frames[frames.length - 1] ?? null;

  const gSeries = frames.map((f) => f.aerothermal.g_load_axial);
  const qSeries = frames.map((f) => f.aerothermal.dynamic_pressure_kpa);
  const tempSeries = frames.map((f) => f.aerothermal.tps_temp_k);
  const heatSeries = frames.map((f) => f.aerothermal.heat_flux_kwpm2);
  const speedSeries = frames.map((f) =>
    Math.hypot(f.velocity.vx, f.velocity.vy, f.velocity.vz)
  );
  const machSeries = frames.map((f) => f.aerothermal.mach);
  const thrustSeries = frames.map((f) => f.propulsion.thrust_kn);
  const propSeries = frames.map((f) => f.propulsion.propellant_pct);

  const curG = latest?.aerothermal.g_load_axial ?? 1.0;
  const curQ = latest?.aerothermal.dynamic_pressure_kpa ?? 0;
  const curTempK = latest?.aerothermal.tps_temp_k ?? 293;
  const curHeat = latest?.aerothermal.heat_flux_kwpm2 ?? 0;
  const curSpd = latest
    ? Math.hypot(latest.velocity.vx, latest.velocity.vy, latest.velocity.vz)
    : 0;
  const curSpdFmt = formatSpeedParts(curSpd);
  const curMach = latest?.aerothermal.mach ?? 0;
  const curThrust = latest?.propulsion.thrust_kn ?? 0;
  const curPropPct = latest?.propulsion.propellant_pct ?? 100;
  const curAglFmt = formatDistanceParts(Math.max(0, latest?.pose.agl_m ?? 0));

  return (
    <aside
      className={`pointer-events-none absolute left-3 top-10 z-20 flex w-[256px] flex-col gap-1.5 overflow-hidden select-none ${
        hasBottomBroadcastOverlay ? "bottom-[124px]" : "bottom-16"
      }`}
    >
      <div className="flex items-center justify-between rounded-md border border-sapphire/45 bg-[#040916]/70 px-2.5 py-1 font-mono text-[8.5px] font-bold uppercase tracking-widest text-neon-bright backdrop-blur-sm">
        <span>Flight Telemetry Charts</span>
        <span className="tabular-nums text-slate-300">AGL {curAglFmt.text}</span>
      </div>

      <MiniOverlayChart
        title="G-Force & Max-Q"
        primaryLabel="G"
        primaryValue={`${curG.toFixed(2)}g`}
        primaryColor="#60a5fa"
        primarySeries={gSeries}
        secondaryLabel="Q"
        secondaryValue={`${curQ.toFixed(1)} kPa`}
        secondaryColor="#facc15"
        secondarySeries={qSeries}
        minSpan={2.0}
      />

      <MiniOverlayChart
        title="TPS Temp & Heat Flux"
        primaryLabel="TPS"
        primaryValue={`${curTempK.toFixed(0)} K`}
        primaryColor="#fb923c"
        primarySeries={tempSeries}
        secondaryLabel="q̇"
        secondaryValue={`${curHeat.toFixed(1)} kW/m²`}
        secondaryColor="#f87171"
        secondarySeries={heatSeries}
        minSpan={60}
      />

      <MiniOverlayChart
        title="Velocity & Mach"
        primaryLabel="|V|"
        primaryValue={curSpdFmt.text}
        primaryColor={THEME_COLORS.neonBlueBright}
        primarySeries={speedSeries}
        secondaryLabel="M"
        secondaryValue={curMach.toFixed(2)}
        secondaryColor="#34d399"
        secondarySeries={machSeries}
        minSpan={25}
      />

      <MiniOverlayChart
        title="Merlin Thrust & Fuel"
        primaryLabel="T"
        primaryValue={`${curThrust.toFixed(0)} kN`}
        primaryColor="#38bdf8"
        primarySeries={thrustSeries}
        secondaryLabel="LOX"
        secondaryValue={`${curPropPct.toFixed(0)}%`}
        secondaryColor="#a78bfa"
        secondarySeries={propSeries}
        minSpan={150}
      />
    </aside>
  );
}
